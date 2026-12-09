import { InteractiveMode, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { showingTurriPage, signInOptions } from "@turri-dev/core/models";

/**
 * turri's /login over pi's own. pi's interactive mode reads `/login` itself, before any extension command, and opens its
 * provider picker; it warns that an extension's /login conflicts with it and leaves that one out of the completions.
 * Here `/login` - and `/login <provider>` - runs turri's instead (the core's login-command.ts): the models chosen as
 * `turri login` chooses them, then the sign-in, which is pi's own dialog for the provider (`signInWithPi`). A sign-in
 * started there names turri, not pi, where the provider shows the name - OpenAI's "Use ChatGPT to sign in to turri" -
 * as `turri login`'s does (`signInOptions`) - and the page the browser lands on once signed in shows turri's mark.
 *
 * pi has no hook for this: its class is patched, as pi-settings.ts patches /settings. A pi update that changes it shows
 * in tests/pi-login.test.ts, which runs against the pi installed.
 */

/** What of pi's interactive mode this reaches, in plain JavaScript. */
interface LoginScreen {
  handleLoginCommand(providerRef?: string): Promise<void>;
  getBuiltInCommandConflictDiagnostics(runner: unknown): Array<{ message: string }>;
  createBaseAutocompleteProvider(): { commands: Array<{ name: string; description?: string }> };
  session: { prompt(text: string): Promise<void>; extensionRunner: { getCommand(name: string): unknown } };
}

/** The screen /login was last typed on, and pi's own sign-in - set once turri takes /login over. */
interface PiLogin {
  open: (screen: LoginScreen, provider: string) => Promise<void>;
  screen?: LoginScreen;
}
let piLogin: PiLogin | undefined;

/**
 * pi's login, giving turri's name where the provider shows one and pi's caller gave none (`signInOptions`), and ending
 * on a page with turri's mark, not pi's logo (`showingTurriPage`).
 */
export function namingTurri(login: ModelRuntime["login"]): ModelRuntime["login"] {
  return function (this: ModelRuntime, providerId, type, interaction, options) {
    const { agentName } = signInOptions(providerId, () => options?.getDeviceId?.() ?? "");
    const given = options?.agentName === undefined && agentName !== undefined ? { ...options, agentName } : options;
    return showingTurriPage(() => login.call(this, providerId, type, interaction, given));
  };
}

/** Take pi's /login over: once a process, every chat's screen. */
export function takeOverLogin(): void {
  if (piLogin !== undefined) return;
  const prototype = InteractiveMode.prototype as unknown as LoginScreen;
  const own = prototype.handleLoginCommand;
  const conflicts = prototype.getBuiltInCommandConflictDiagnostics;
  const completions = prototype.createBaseAutocompleteProvider;
  const login: PiLogin = { open: (screen, provider) => own.call(screen, provider) };
  piLogin = login;
  // Every sign-in in this process is turri's: named so where pi's dialog names none.
  ModelRuntime.prototype.login = namingTurri(ModelRuntime.prototype.login);
  // /login: turri's, when the extension has one - pi's picker otherwise, as it was.
  prototype.handleLoginCommand = async function (this: LoginScreen, providerRef?: string) {
    if (this.session.extensionRunner.getCommand("login") === undefined) return own.call(this, providerRef);
    login.screen = this;
    await this.session.prompt(providerRef !== undefined && providerRef !== "" ? `/login ${providerRef}` : "/login");
  };
  prototype.getBuiltInCommandConflictDiagnostics = function (this: LoginScreen, runner: unknown) {
    return conflicts.call(this, runner).filter((diagnostic) => !diagnostic.message.includes("'/login'"));
  };
  // The completions: pi's /login line, with its providers to complete, says what turri's does.
  prototype.createBaseAutocompleteProvider = function (this: LoginScreen) {
    const provider = completions.call(this);
    const turri = this.session.extensionRunner.getCommand("login") as { description?: string } | undefined;
    if (turri === undefined) return provider;
    for (const command of provider.commands) if (command.name === "login" && turri.description !== undefined) command.description = turri.description;
    return provider;
  };
}

/** Open pi's own sign-in for a provider on the screen /login was typed on. False where there is none - a host, print mode. */
export async function signInWithPi(provider: string): Promise<boolean> {
  if (piLogin?.screen === undefined) return false;
  await piLogin.open(piLogin.screen, provider);
  return true;
}
