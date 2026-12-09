import { InteractiveMode } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { namingTurri, signInWithPi, takeOverLogin } from "../src/pi-login.ts";

/** A stand-in of pi's screen: the session it prompts, and its extension commands. */
function screen(withTurri = true) {
  const prompted: string[] = [];
  const commands = withTurri ? [{ name: "login", invocationName: "login", description: "turri's", sourceInfo: { path: "turri" } }] : [];
  return {
    prompted,
    self: {
      showLoginAuthTypeSelector: vi.fn(),
      showLoginProviderSelector: vi.fn(),
      getLoginProviderOptions: () => [],
      session: {
        prompt: async (text: string) => void prompted.push(text),
        extensionRunner: {
          getCommand: (name: string) => commands.find((command) => command.name === name),
          getRegisteredCommands: () => commands,
        },
      },
    },
  };
}

describe("turri's /login over pi's own", () => {
  // Against the pi installed: a pi update that renames what is patched fails here first.
  const prototype = InteractiveMode.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;

  it("finds what it patches on pi's interactive mode", () => {
    for (const method of ["handleLoginCommand", "getBuiltInCommandConflictDiagnostics", "createBaseAutocompleteProvider"]) expect(typeof prototype[method]).toBe("function");
  });

  it("runs turri's /login for /login and /login <provider>, without pi's warning of a clash - and pi's own sign-in from it", async () => {
    takeOverLogin();
    const { self, prompted } = screen();
    await prototype.handleLoginCommand!.call(self);
    await prototype.handleLoginCommand!.call(self, "openai");
    expect(prompted).toEqual(["/login", "/login openai"]);
    expect(self.showLoginAuthTypeSelector).not.toHaveBeenCalled();
    expect(prototype.getBuiltInCommandConflictDiagnostics!.call(self, self.session.extensionRunner)).toEqual([]);
    // pi's own, for the provider: no provider pi knows here, so its picker of providers, the name typed in it.
    expect(await signInWithPi("nobody")).toBe(true);
    expect(self.showLoginProviderSelector).toHaveBeenCalledWith(undefined, "nobody");
  });

  it("leaves pi's /login as it was where turri has none", async () => {
    takeOverLogin();
    const { self, prompted } = screen(false);
    await prototype.handleLoginCommand!.call(self);
    expect(prompted).toEqual([]);
    expect(self.showLoginAuthTypeSelector).toHaveBeenCalledTimes(1);
  });

  it("names turri in OpenAI's ChatGPT sign-in, where pi's dialog names none, and leaves every other provider's as pi has it", async () => {
    const seen: Array<[string, string | undefined]> = [];
    const login = namingTurri((async (provider: string, _type: unknown, _interaction: unknown, options?: { agentName?: string }) => {
      seen.push([provider, options?.agentName]);
    }) as never);
    const interaction = { prompt: async () => "", notify: () => undefined };
    for (const provider of ["openai", "openai-codex", "anthropic"]) await login.call({} as never, provider, "oauth", interaction, { getDeviceId: () => "id" });
    await login.call({} as never, "openai", "oauth", interaction, { agentName: "someone" });
    expect(seen).toEqual([
      ["openai", "turri"],
      ["openai-codex", undefined],
      ["anthropic", undefined],
      ["openai", "someone"],
    ]);
  });
});
