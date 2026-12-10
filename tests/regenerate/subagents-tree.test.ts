import { describe, expect, it } from "vitest";
import type { SubagentRun } from "@turri-dev/core";
import { createSidePanel } from "../../src/regenerate/side-panel.ts";
import { notificationView } from "../../src/terminal-notifications.ts";
import {
  createSubagentsTreeState,
  selectSubagent,
  subagentsTreeKey,
  subagentsTreeLines,
  subagentsTreeRows,
} from "../../src/regenerate/subagents-tree.ts";

const PLAIN = {
  heading: (t: string) => t,
  muted: (t: string) => t,
  accent: (t: string) => t,
  error: (t: string) => t,
  added: (t: string) => t,
  removed: (t: string) => t,
};

let sequence = 0;
function subagent(id: string, status: SubagentRun["status"], extra: Partial<SubagentRun> = {}): SubagentRun {
  sequence += 1;
  return {
    id,
    name: `slice-${id}`,
    model: "anthropic/claude-sonnet-4-6:high",
    status,
    sequence,
    queuedAt: 0,
    startedAt: 0,
    folders: ["src"],
    shell: false,
    task: "Capture this slice.",
    activity: [],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
    agents: [],
    transcript: [],
    ...extra,
  };
}

const rowsOf = (runs: SubagentRun[], state = createSubagentsTreeState()) =>
  subagentsTreeRows(runs, state).map((row) => (row.kind === "section" ? `[${row.section} ${row.count}]` : row.subagent.id));

describe("the sub-agents panel and tree", () => {
  it("lists running, queued and finished sections like pulses, showing model, time and price on each row and the full trace when opened", () => {
    const running = subagent("1", "running", {
      startedAt: Date.now() - 75_000,
      writes: ".turri/capture/slice-1",
      activity: ["📖 read src/engine/game.ts", "✎ write slice-1/engine.plain"],
      now: { label: "thinking", since: Date.now() - 8_000 },
      usage: { input: 20_000, output: 4_200, cacheRead: 10_000, cacheWrite: 0, cost: 0.12 },
    });
    const queued = subagent("2", "queued", { queuedAt: 10 });
    const finished = subagent("0", "succeeded", {
      startedAt: 0,
      finishedAt: 54_000,
      activity: ["📖 read src/config.ts", "✓ submit_subagent_result"],
      usage: { input: 15_000, output: 3_000, cacheRead: 0, cacheWrite: 0, cost: 0.07 },
      agents: [{ label: "subagent slice-0", model: "anthropic/claude-sonnet-4-6:high", turns: 2, compactions: 0, usage: { input: 15_000, output: 3_000, cacheRead: 0, cacheWrite: 0, cost: 0.07 } }],
    });

    const runs = [finished, running, queued];
    expect(rowsOf(runs)).toEqual(["[running 1]", "1", "[queued 1]", "2", "[finished 1]"]);

    const state = createSubagentsTreeState();
    // Closed running row already shows name, model, time, tokens and price.
    const closedLines = subagentsTreeLines(runs, state, 120, PLAIN).lines.join("\n");
    expect(closedLines).toContain("slice-1 · anthropic/claude-sonnet-4-6:high · 1m 1");
    expect(closedLines).toContain("34.2k tok · $0.12");
    // Queued row shows name and model, and no elapsed time yet.
    const queuedLine = closedLines.split("\n").find((line) => line.includes("slice-2"))!;
    expect(queuedLine).toContain("slice-2 · anthropic/claude-sonnet-4-6:high");
    expect(queuedLine).not.toMatch(/\d+s/);

    // Open the running sub-agent: shows scope, trace and current step.
    state.cursor = 1;
    subagentsTreeKey(state, subagentsTreeRows(runs, state), "open");
    const openRunning = subagentsTreeLines(runs, state, 120, PLAIN).lines.join("\n");
    expect(openRunning).toContain("reads src · writes .turri/capture/slice-1");
    expect(openRunning).toContain("📖 read src/engine/game.ts");
    expect(openRunning).toContain("✎ write slice-1/engine.plain");
    expect(openRunning).toMatch(/… thinking · [89]s/);

    // Select the finished sub-agent: opens finished section and shows its preserved trace, turns, model, time and price.
    expect(selectSubagent(runs, state, "0")).toBe(true);
    const openFinished = subagentsTreeLines(runs, state, 120, PLAIN).lines.join("\n");
    expect(openFinished).toContain("✓ slice-0 · anthropic/claude-sonnet-4-6:high · 54s · 18.0k tok · $0.07");
    expect(openFinished).toContain("2 turns · 18.0k tok · $0.07 · anthropic/claude-sonnet-4-6:high");
    expect(openFinished).toContain("📖 read src/config.ts");
    expect(openFinished).toContain("✓ submit_subagent_result");
  });

  it("places sub-agents between pulses and notifications in the side panel tab bar, switching by click or keyboard", () => {
    const run = subagent("1", "running", {
      startedAt: Date.now() - 12_000,
      activity: ["📖 read src/main.ts"],
      usage: { input: 5_000, output: 1_000, cacheRead: 0, cacheWrite: 0, cost: 0.03 },
    });
    const notifications = notificationView(
      { inbox: { entries: () => [], unreadCount: () => 0, markAllRead() {}, markRead() {} }, answer() {} } as never,
      { accent: (t) => t, muted: (t) => t, bold: (t) => t, warning: (t) => t, button: (t) => t },
      () => {},
    );
    const panel = createSidePanel({
      jobs: () => [],
      map: () => [],
      subagents: () => [run],
      notifications,
      rows: () => 25,
      style: PLAIN,
      key: "ctrl+h",
      back() {},
      close() {},
    });

    const [tabs] = panel.render(90);
    expect(tabs).toMatch(/^ \*\*\*plain +pulses +sub-agents 1 +notifications +× close $/);

    // Switch with `a` key and open the running sub-agent with `o`.
    panel.handleInput("a");
    expect(panel.render(90)[2]).toBe("sub-agents");
    panel.handleInput("o");
    const rendered = panel.render(90).join("\n");
    expect(rendered).toContain("slice-1 · anthropic/claude-sonnet-4-6:high");
    expect(rendered).toContain("6.0k tok · $0.03");
    expect(rendered).toContain("📖 read src/main.ts");

    // `p` switches to pulses, and clicking `sub-agents 1` switches back.
    panel.handleInput("p");
    expect(panel.render(90)[2]).toBe("pulses");
    const x = tabs!.indexOf("sub-agents 1");
    for (const type of ["press", "click"] as const) {
      panel.handleMouse({ type, button: "left", x, y: 0, screenX: x, screenY: 0, width: 90, height: 25, shift: false, alt: false, ctrl: false });
    }
    expect(panel.render(90)[2]).toBe("sub-agents");
  });
});
