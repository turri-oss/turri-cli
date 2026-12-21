import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { versionLine } from "../src/cli-root.ts";

// link:core links the clone's pi too. A regular install must still match the CLI's exact pin.
function piVersion(): string {
  const core = join("node_modules", "@turri-dev", "core");
  const peer = "@earendil-works/pi-coding-agent";
  const installed = JSON.parse(readFileSync(join("node_modules", "@earendil-works", "pi-coding-agent", "package.json"), "utf8"));
  const required = JSON.parse(readFileSync(join(core, "package.json"), "utf8")).peerDependencies[peer];
  expect(installed.version).toBe(required);
  if (!lstatSync(core).isSymbolicLink()) expect(required).toBe(JSON.parse(readFileSync("package.json", "utf8")).dependencies[peer]);
  return required;
}
describe("turri --version", () => {
  it("says turri's version with the core's and pi's beside it - from a clone, its commit too, as the banner does", () => {
    const core = { version: "0.2.0", commit: null, changed: null, pi: "1.6.0" };
    expect(versionLine(core, { version: "0.1.6", git_commit: null, git_dirty: null })).toBe("turri 0.1.6 (core 0.2.0; pi 1.6.0)");
    expect(versionLine({ ...core, commit: "7aceaa0b1c2d", changed: false }, { version: "0.1.1", git_commit: "336dd6e0f1a2b3c4", git_dirty: true })).toBe(
      "turri 0.1.1, from a clone, 336dd6e with changes (core 0.2.0, from a clone, 7aceaa0; pi 1.6.0)",
    );
    expect(versionLine({ version: null, commit: null, changed: null, pi: null }, { version: "0.1.1", git_commit: null, git_dirty: null })).toBe("turri 0.1.1");
  });

  it("is answered by turri, not passed to pi - with -v too - its version line first, then where this turri is and every turri on the PATH", () => {
    const pi = piVersion();
    expect(pi).toMatch(/^\d+\.\d+\.\d+/);
    for (const flag of ["--version", "-v"]) {
      const lines = execFileSync(process.execPath, ["bin/turri.mjs", flag], { encoding: "utf8" }).trim().split("\n");
      // pi's version compared as it is written, not read as a pattern.
      expect(lines[0]).toMatch(/^turri \S+.*\(core \S+/);
      expect(lines[0]!.endsWith(`; pi ${pi})`)).toBe(true);
      expect(lines[1]).toContain(resolve("."));
      expect(lines.some((line) => line.startsWith("  turri on PATH"))).toBe(true);
    }
  });
});
