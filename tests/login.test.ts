import { existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { projectModels } from "@turri-dev/core/models";
import { readProjectConfig } from "@turri-dev/core/project";
import { main, terminalQuestions } from "../src/login-cli.ts";

// pi's catalogue is read from a folder of the test's own: never the real ~/.pi/agent, which reading it writes to.
let agentDir: string;
let previousAgentDir: string | undefined;
beforeAll(() => {
  agentDir = mkdtempSync(join(tmpdir(), "turri-login-pi-"));
  previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
});
afterAll(() => {
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  rmSync(agentDir, { recursive: true, force: true });
});

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "turri-login-")));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("turri login", () => {
  it("takes Amazon Bedrock's maker and region from --maker and --region without asking, and refuses a region the maker's models are not in", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await main([dir, "--vendor", "bedrock", "--maker", "openai", "--region=us"])).toBe(0);
      expect(projectModels(readProjectConfig(dir)).coding?.model).toBe("amazon-bedrock/us.openai.gpt-6-luna");
      expect(await main([dir, "--vendor", "amazon-bedrock", "--maker", "openai", "--region", "eu"])).toBe(1);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("takes the vendor from --vendor without asking - in the current folder, or the one named, either way round", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const cwd = process.cwd();
    try {
      process.chdir(dir);
      expect(await main(["--vendor", "anthropic"])).toBe(0);
      expect(projectModels(readProjectConfig(dir)).coding?.model).toBe("anthropic/claude-haiku-5-5");
      mkdirSync(join(dir, "a"));
      mkdirSync(join(dir, "b"));
      expect(await main(["a", "--vendor=google"])).toBe(0);
      expect(projectModels(readProjectConfig(join(dir, "a"))).harness?.model).toBe("google/gemini-3.1-pro-preview");
      expect(await main(["--vendor", "openai", "b"])).toBe(0);
      expect(projectModels(readProjectConfig(join(dir, "b"))).harness?.model).toBe("openai/gpt-6-astra");
      expect(await main(["--vendor", "mistral", "b"])).toBe(1);
    } finally {
      process.chdir(cwd);
      vi.restoreAllMocks();
    }
  });
});

describe("turri login --existing-codebase", () => {
  it("is refused, writing nothing: turri sets a codebase's project up itself, started there", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      mkdirSync(join(dir, "app"));
      writeFileSync(join(dir, "app", "main.py"), "print('hello')\n");
      expect(await main(["--existing-codebase", join(dir, "app"), "--vendor", "anthropic"])).toBe(1);
      expect(String(error.mock.calls[0]?.[0])).toContain("run turri in the codebase");
      expect(existsSync(join(dir, "app", "plain"))).toBe(false);
      expect(existsSync(join(dir, "app", "config.turri.yaml"))).toBe(false);
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe("turri login with a global config", () => {
  it("takes the models from it with nobody to ask, naming none in the project, unless a vendor is given", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const home = process.env.TURRI_HOME;
    process.env.TURRI_HOME = join(dir, "home");
    try {
      mkdirSync(join(dir, "home"));
      writeFileSync(join(dir, "home", "config.turri.yaml"), "harness-model: amazon-bedrock/global.anthropic.claude-opus-5-5:medium\ncoding-model: amazon-bedrock/global.anthropic.claude-haiku-5-5:low\n");
      mkdirSync(join(dir, "app"));
      expect(await main([join(dir, "app")])).toBe(0);
      const project = join(dir, "app");
      expect(readFileSync(join(project, "config.turri.yaml"), "utf8")).not.toMatch(/^coding-model:/m);
      expect(projectModels(readProjectConfig(project)).coding?.model).toBe("amazon-bedrock/global.anthropic.claude-haiku-5-5");
      // A vendor said: its models, written in the project.
      mkdirSync(join(dir, "other"));
      expect(await main([join(dir, "other"), "--vendor", "openai"])).toBe(0);
      expect(projectModels(readProjectConfig(join(dir, "other"))).coding?.model).toBe("openai/gpt-6-luna");
    } finally {
      if (home === undefined) delete process.env.TURRI_HOME;
      else process.env.TURRI_HOME = home;
      vi.restoreAllMocks();
    }
  });
});

describe("turri login --global", () => {
  it("writes the global config in ~/.turri, read under a project with none of its own, and refuses a folder beside it", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await main(["--global", "--vendor", "anthropic"])).toBe(0);
      const global = join(process.env.TURRI_HOME!, "config.turri.yaml");
      expect(readFileSync(global, "utf8")).toContain("command-timeout: 120");
      expect(existsSync(join(dir, "config.turri.yaml"))).toBe(false);
      expect(projectModels(readProjectConfig(dir)).coding?.model).toBe("anthropic/claude-haiku-5-5");
      expect(await main(["--global", dir, "--vendor", "anthropic"])).toBe(1);
      rmSync(global);
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe("turri login with the two models given", () => {
  it("takes the two models from --harness-model and --coding-model without asking", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await main([dir, "--harness-model", "amazon-bedrock/global.xai.grok-4.7", "--coding-model=amazon-bedrock/global.xai.grok-4.6"])).toBe(0);
      expect(projectModels(readProjectConfig(dir)).coding?.model).toBe("amazon-bedrock/global.xai.grok-4.6");
      expect(await main([dir, "--harness-model", "amazon-bedrock/global.xai.grok-4.7"])).toBe(1);
      expect(await main([dir, "--vendor", "bedrock", "--maker", "xai", "--region", "us"])).toBe(0);
      expect(projectModels(readProjectConfig(dir)).harness?.model).toMatch(/^amazon-bedrock\/us\.xai\./);
      expect(await main([dir, "--harness-model", "openai/gpt-0", "--coding-model", "openai/gpt-6-luna"])).toBe(1);
      expect(error.mock.calls.flat().join("\n")).toContain("openai/gpt-0 is not in pi's model catalogue");
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe("turri login's questions at a terminal", () => {
  it("takes a choice's number, its name or a vendor's other name, and the first on Enter - asking again for anything else", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const typed = ["", "2", "Google", "bedrock", "nine", "1"];
      const ask = terminalQuestions(async () => typed.shift()!);
      const choices = [{ label: "Anthropic" }, { label: "OpenAI" }, { label: "Google" }, { label: "Amazon Bedrock" }];
      expect(await ask.choose("Which models do you use?", choices)).toBe(0);
      expect(await ask.choose("Which models do you use?", choices)).toBe(1);
      expect(await ask.choose("Which models do you use?", choices)).toBe(2);
      expect(await ask.choose("Which models do you use?", choices)).toBe(3);
      expect(await ask.choose("Which models do you use?", choices)).toBe(0);
      expect(log.mock.calls.flat().join("\n")).toContain("Type a number from 1 to 4");
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("is turri init-config too", async () => {
    const cli = readFileSync(join(import.meta.dirname, "..", "src", "cli.ts"), "utf8");
    expect(cli).toContain('command === "login" || command === "init-config"');
  });
});
