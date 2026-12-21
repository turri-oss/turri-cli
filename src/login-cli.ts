import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface, type Interface } from "node:readline/promises";
import { Writable } from "node:stream";
import {
  bedrockMakerOf,
  bedrockMakers,
  bedrockPlaceOf,
  bedrockRegionOf,
  hasBedrockPreset,
  installedModelRuntime,
  loginDeviceId,
  makerLabel,
  piModelCatalogue,
  showingTurriPage,
  signInOptions,
  signInState,
  vendorOf,
  VENDORS,
  BEDROCK_DEFAULT,
  type BedrockMaker,
  type ModelCatalogue,
  type SignInWay,
  type Vendor,
} from "@turri-dev/core/models";
import {
  askLogin,
  globalModels,
  initConfig,
  loginContext,
  providersOf,
  signInHelp,
  type LoginAnswer,
  type LoginQuestions,
  type ModelPair,
} from "@turri-dev/core/project";
import { brand } from "./brand.ts";

const USAGE = [
  "usage: turri login [--vendor anthropic|openai|google|amazon-bedrock|claude-code|other] [--maker <maker>] [--region <geography>]",
  "                   [--harness-model <model> --coding-model <model> [--judge-model <model>]] [--force] [--global | folder]",
  "",
  "Choose the models a project runs on - the one you talk to and the one that writes the code - write them in its",
  "config.turri.yaml, in the folder named or the current one, and sign in to their providers. /login in the chat does",
  "the same. turri init-config is another name for it.",
  "",
  "In a terminal it asks. A config.turri.yaml that names its models already is offered to keep them, signing in alone.",
  "Otherwise your global config's models are offered first, when it names both - taken, the project names none of its",
  "own and follows them - then each vendor's pair. On amazon-bedrock it asks whose models and where - any maker and",
  "geography pi's catalogue has there (anthropic, openai, xai, meta, ...; global, us, eu, jp, au, apac, in, ca, us-gov,",
  "or in-region) - then which two, turri's own pair or the catalogue's offered first. Then it signs in to each provider",
  "not signed in to yet - your account or an API key, as pi signs in - or says what to set, for AWS.",
  "",
  "What is given is not asked: --vendor, --maker and --region; --harness-model and --coding-model name the two models",
  "instead, as provider/model-id without a thinking level - amazon-bedrock/global.xai.grok-4.7 - any pi's catalogue has;",
  "--judge-model the strong one the judging examples name, the harness model unless given. Not in a terminal, nothing",
  "is asked or signed in to: what is given is written - with nothing given, your global config's models, else other, a",
  "mix of Anthropic and Google - and how to sign in is said.",
  "",
  "A config.turri.yaml already there keeps everything but its two models; --force writes the whole of it again. A new",
  "one takes from a config.yaml beside it - another tool's, say - the keys turri reads too, its testing scripts say, and",
  "leaves config.yaml as it is.",
  "",
  "--global writes your global config instead, ~/.turri/config.turri.yaml: turri reads it under every project's",
  "config.turri.yaml, and a project's own file overrides any key of it. With it, start turri anywhere: in a codebase",
  "of yours with no project, turri sets one up in plain/ inside it, building into the codebase, on your models.",
].join("\n");

/** A terminal's readline, and whether what is typed is shown - a key is not. */
interface Terminal {
  rl: Interface;
  mute(on: boolean): void;
}

function openTerminal(): Terminal {
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!muted) process.stdout.write(chunk, encoding);
      done();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return {
    rl,
    mute(on) {
      muted = on;
    },
  };
}

/** login's questions at a terminal: each numbered with what it means, Enter the first - a number or a choice's name. */
export function terminalQuestions(question: (prompt: string) => Promise<string>): LoginQuestions {
  return {
    async choose(title, choices) {
      console.log(`\n${brand.bold(brand.accent(title))}`);
      const width = Math.max(...choices.map((choice) => choice.label.length)) + 3;
      const digits = String(choices.length).length;
      choices.forEach((choice, index) => console.log(`  ${brand.accent(String(index + 1).padStart(digits))}  ${choice.label.padEnd(width)}${brand.muted(choice.detail ?? "")}`));
      for (;;) {
        const typed = (await question(`\n${brand.muted(`Choose 1-${choices.length}, Enter for 1:`)} `)).trim().toLowerCase();
        if (typed === "") return 0;
        if (/^\d+$/.test(typed) && Number(typed) >= 1 && Number(typed) <= choices.length) return Number(typed) - 1;
        const named = choices.findIndex((choice) => choice.label.toLowerCase() === typed);
        if (named !== -1) return named;
        // A vendor by the other names it goes by: bedrock, aws, claude.
        const vendor = vendorOf(typed);
        const byVendor = vendor !== undefined ? choices.findIndex((choice) => choice.label === VENDORS[vendor].label) : -1;
        if (byVendor !== -1) return byVendor;
        console.log(`Type a number from 1 to ${choices.length}, or Enter for the first.`);
      }
    },
  };
}

/** Open a link in the browser, as the OS does: best effort, nothing said when it cannot - the link is printed. */
function openInBrowser(url: string): void {
  const [command, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    /* no browser to open */
  }
}

type Runtime = Awaited<ReturnType<typeof installedModelRuntime>>;

/**
 * Sign in to each provider, at the terminal: one signed in to already says how - the account, a key pi keeps, the key
 * in the shell - and may switch to another way; one that is not is signed in to with the account or an API key, as
 * it offers - pi's own sign-in, kept where pi keeps it. The providers left with no sign-in come back.
 */
async function signInAt(terminal: Terminal, runtime: Runtime, providers: string[], deviceId: () => string): Promise<string[]> {
  const ask = terminalQuestions((prompt) => terminal.rl.question(prompt));
  const left: string[] = [];
  for (const id of providers) {
    const state = signInState(runtime, id, runtime.isUsingOAuth(id));
    let way: SignInWay | undefined;
    if (state.how !== undefined) {
      console.log(`\n${brand.success("✓")} ${state.name}: signed in with ${state.how}`);
      if (state.others.length === 0) continue;
      const chosen = await ask.choose(`Keep it, or sign in to ${state.name} another way?`, [{ label: "Keep it", detail: state.how }, ...state.others]);
      if (chosen === undefined || chosen === 0) continue;
      way = state.others[chosen - 1]!;
    } else {
      // AWS and the like - no sign-in of pi's own: what to set is said with the rest.
      if (state.others.length === 0) {
        left.push(id);
        continue;
      }
      const chosen = await ask.choose(`Sign in to ${state.name}`, [...state.others, { label: "Not now", detail: "say what to set instead" }]);
      if (chosen === undefined || chosen === state.others.length) {
        left.push(id);
        continue;
      }
      way = state.others[chosen]!;
    }
    try {
      if (way.type === "environment") {
        // The sign-in pi keeps goes: the shell's key is what pi reads then.
        await runtime.logout(id);
        console.log(`${brand.success("✓")} ${state.name}: ${way.label.replace(/^Use /, "")} from your shell is used now`);
        continue;
      }
      const type = way.type;
      await showingTurriPage(() => runtime.login(
        id,
        type,
        {
          async prompt(prompt) {
            if (prompt.type === "select") {
              const at = await ask.choose(prompt.message, prompt.options.map((option) => ({ label: option.label, ...(option.description !== undefined ? { detail: option.description } : {}) })));
              if (at === undefined) throw new Error("Login cancelled");
              return prompt.options[at]!.id;
            }
            const secret = prompt.type === "secret";
            process.stdout.write(`${prompt.message}${prompt.placeholder !== undefined ? brand.muted(` (${prompt.placeholder})`) : ""}: `);
            terminal.mute(secret);
            try {
              return (await terminal.rl.question("")).trim();
            } finally {
              terminal.mute(false);
              if (secret) process.stdout.write("\n");
            }
          },
          notify(event) {
            if (event.type === "auth_url") {
              console.log(`\n${event.instructions ?? "Open this link to sign in:"}\n  ${brand.accent(event.url)}`);
              openInBrowser(event.url);
            } else if (event.type === "device_code") {
              console.log(`\nEnter ${brand.bold(event.userCode)} at ${brand.accent(event.verificationUri)}`);
              if (event.openBrowserOnConfirm !== false) openInBrowser(event.verificationUri);
            } else if (event.type === "info") {
              console.log(event.message);
              for (const link of event.links ?? []) console.log(`  ${link.label !== undefined ? `${link.label}: ` : ""}${brand.accent(link.url)}`);
            } else console.log(brand.muted(event.message));
          },
        },
        signInOptions(id, deviceId),
      ));
      console.log(`${brand.success("✓")} Signed in to ${state.name} with ${way.type === "oauth" ? "your account" : "your API key"}`);
    } catch (error) {
      console.log(`${brand.error(`Not signed in to ${state.name}:`)} ${error instanceof Error ? error.message : String(error)}`);
      if (state.how === undefined) left.push(id);
    }
  }
  await runtime.settleCredentialWrites();
  return left;
}

/** A flag's value: `--name value` or `--name=value`, and where the value was, to leave it out of the folder. */
function flagOf(args: string[], name: string): { value?: string; at: number[] } {
  const index = args.findIndex((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`));
  if (index === -1) return { at: [] };
  return args[index]!.includes("=") ? { value: args[index]!.slice(args[index]!.indexOf("=") + 1), at: [index] } : { value: args[index + 1], at: [index, index + 1] };
}

/** `turri login [--vendor <vendor>] [--maker <maker>] [--region <geography>] [--harness-model <model> --coding-model <model>] [--force] [--global | folder]` - and turri init-config. */
export async function main(args: string[]): Promise<number> {
  if (args.includes("-h") || args.includes("--help")) {
    console.log(USAGE);
    return 0;
  }
  const flags = {
    vendor: flagOf(args, "vendor"),
    maker: flagOf(args, "maker"),
    region: flagOf(args, "region"),
    harness: flagOf(args, "harness-model"),
    coding: flagOf(args, "coding-model"),
    judge: flagOf(args, "judge-model"),
  };
  const taken = new Set(Object.values(flags).flatMap((flag) => flag.at));
  const rest = args.filter((arg, index) => !arg.startsWith("-") && !taken.has(index));
  const global = args.includes("--global");
  if (args.includes("--existing-codebase")) {
    console.error("--existing-codebase is gone: run turri in the codebase - it sets the project up in plain/ itself, building into the codebase, and runs there.");
    return 1;
  }
  if (global && rest[0] !== undefined) {
    console.error(`--global writes ~/.turri/config.turri.yaml: name no folder with it.\n\n${USAGE}`);
    return 1;
  }
  const folder = rest[0] ?? process.cwd();
  if (!existsSync(folder)) {
    console.error(`${folder} does not exist.`);
    return 1;
  }
  let vendor: Vendor | undefined;
  if (flags.vendor.value !== undefined) {
    vendor = vendorOf(flags.vendor.value);
    if (vendor === undefined) {
      console.error(`Not a vendor: ${flags.vendor.value}. One of ${Object.keys(VENDORS).join(", ")}.\n\n${USAGE}`);
      return 1;
    }
  }
  // pi's catalogue, read once and only when it is needed: models named, or a maker or region beyond turri's own pair.
  let read: ModelCatalogue | undefined;
  const catalogue = async () => (read ??= await piModelCatalogue());
  const [harness, coding, judge] = [flags.harness.value, flags.coding.value, flags.judge.value];
  if ((harness === undefined) !== (coding === undefined) || (judge !== undefined && harness === undefined)) {
    console.error(`Name both models - --harness-model and --coding-model - or neither.\n\n${USAGE}`);
    return 1;
  }
  const named: ModelPair | undefined = harness !== undefined && coding !== undefined ? { harness, coding, ...(judge !== undefined ? { strong: judge } : {}) } : undefined;
  let maker: BedrockMaker | undefined;
  if (flags.maker.value !== undefined) {
    const typed = flags.maker.value.trim().toLowerCase();
    maker = bedrockMakerOf(typed, ["anthropic", "openai"].includes(typed) ? undefined : await catalogue());
    if (maker === undefined) {
      console.error(`Not a maker pi's catalogue has on Amazon Bedrock: ${flags.maker.value}. One of ${bedrockMakers(await catalogue()).map((offer) => offer.maker).join(", ")}.\n\n${USAGE}`);
      return 1;
    }
  }
  const region = flags.region.value?.trim().toLowerCase();
  if (region !== undefined && named === undefined) {
    const of = maker ?? BEDROCK_DEFAULT.maker;
    if (!hasBedrockPreset({ maker: of, region }) && bedrockRegionOf(of, region, await catalogue()) === undefined) {
      const regions = bedrockMakers(await catalogue()).find((offer) => offer.maker === of)?.regions ?? [];
      console.error(`Not a region ${makerLabel(of)}'s models run in on Bedrock: ${region}. One of ${regions.join(", ")}.`);
      return 1;
    }
  }
  const force = args.includes("--force");
  const terminal = process.stdin.isTTY === true && process.stdout.isTTY === true ? openTerminal() : undefined;
  try {
    let answer: LoginAnswer;
    if (named !== undefined) {
      answer = {
        vendor: vendor ?? "other",
        ...(maker !== undefined || region !== undefined ? { bedrock: { ...(maker !== undefined ? { maker } : {}), region: region ?? bedrockPlaceOf(named.harness).geography } } : {}),
        models: named,
      };
    } else if (terminal !== undefined) {
      const asked = await askLogin(
        terminalQuestions((prompt) => terminal.rl.question(prompt)),
        { ...(vendor !== undefined ? { vendor } : {}), ...(maker !== undefined ? { maker } : {}), ...(region !== undefined ? { region } : {}) },
        loginContext(folder, { ...(global ? { global } : {}), catalogue }),
      );
      if (asked === undefined) {
        console.log(`\n${brand.muted("Stopped - nothing written.")}`);
        return 1;
      }
      answer = asked;
    } else {
      // Nobody to ask: what is given - with nothing given, the global config's models, else the mix.
      const fromGlobal = !global && vendor === undefined && maker === undefined && region === undefined ? globalModels() : undefined;
      answer =
        fromGlobal !== undefined
          ? { fromGlobal: true, models: fromGlobal }
          : {
              vendor: vendor ?? "other",
              ...(vendor === "amazon-bedrock" ? { bedrock: { maker: maker ?? BEDROCK_DEFAULT.maker, region: region ?? BEDROCK_DEFAULT.region } } : {}),
            };
    }
    let models: ModelPair;
    let next = "";
    let signInText = "";
    if ("keep" in answer) {
      models = answer.models;
      console.log(`\n${brand.success("✓")} The config keeps its models: ${models.harness} to talk to, ${models.coding} to code`);
      signInText = signInHelp(models, brand);
    } else {
      const result = await initConfig(folder, {
        paint: brand,
        force,
        ...(global ? { global } : {}),
        ...("fromGlobal" in answer ? { models: answer.models, modelsFromGlobal: true } : {}),
        // Two models named with no vendor: the vendor is read from them.
        ...("vendor" in answer && (named === undefined || vendor !== undefined) ? { vendor: answer.vendor } : {}),
        ...("bedrock" in answer && answer.bedrock !== undefined ? { bedrock: answer.bedrock } : {}),
        ...("vendor" in answer && answer.models !== undefined ? { models: answer.models } : {}),
        ...(read !== undefined ? { catalogue: read } : {}),
      });
      if (!result.written) {
        console.error(result.message);
        return 1;
      }
      if (terminal === undefined || result.parts === undefined) {
        console.log(result.message);
        return 0;
      }
      console.log(result.parts.written.trimEnd());
      next = result.parts.next;
      signInText = result.parts.signIn;
      // The models as the file names them now - or, following the global config, its.
      const now = loginContext(folder, { ...(global ? { global } : {}), catalogue }).current;
      const chosen = "models" in answer ? answer.models : undefined;
      const pair = now ?? chosen ?? globalModels();
      if (pair === undefined) {
        console.log(next);
        return 0;
      }
      models = pair;
    }
    if (terminal !== undefined) {
      const runtime = await installedModelRuntime(global ? process.cwd() : folder);
      const left = await signInAt(terminal, runtime, providersOf(models), () => loginDeviceId(folder));
      if (left.length > 0) console.log(`\n${(signInText.trim() !== "" ? signInText : signInHelp(models, brand)).trimEnd()}`);
    }
    if (next !== "") console.log(`\n${next.trimEnd()}`);
    return 0;
  } catch (error) {
    // Ctrl+C or Ctrl+D at a question: stopped - not a crash.
    if ((error as { code?: string }).code === "ABORT_ERR") {
      console.log(`\n${brand.muted("Stopped.")}`);
      return 1;
    }
    throw error;
  } finally {
    terminal?.rl.close();
  }
}
