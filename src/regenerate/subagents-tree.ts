import { wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { describeAgents, describeUsage, formatDuration, type SubagentRun } from "@turri-dev/core";
import { spinner } from "../terminal-marks.ts";
import type { TreeAction } from "./jobs-tree.ts";
import type { TranscriptStyle } from "./transcript-view.ts";

/**
 * The side panel's Sub-agents view: the same tree design as Pulses (jobs-tree.ts), for the session's sub-agents.
 *
 * Three sections - running, queued, finished - each opened and closed on its own, newest first in every section, and
 * under them one line per sub-agent: its name, model, time and price. Opened, a sub-agent shows its turns/tokens/cost,
 * the folders it reads and writes, and its full tool-call trace (both while running and once finished).
 */

export type SubagentSection = "running" | "queued" | "finished";

export const SUBAGENT_SECTIONS: SubagentSection[] = ["running", "queued", "finished"];

const SECTION_NAMES: Record<SubagentSection, string> = {
  running: "running",
  queued: "queued",
  finished: "finished",
};

export interface SubagentsTreeState {
  /** Which sections are open. */
  open: Record<SubagentSection, boolean>;
  /** The sub-agents opened, by id, and the section each was opened in. */
  openRuns: Map<string, SubagentSection>;
  /** The row the cursor is on. */
  cursor: number;
  /** The first line shown. */
  top: number;
}

export function createSubagentsTreeState(): SubagentsTreeState {
  return { open: { running: true, queued: true, finished: false }, openRuns: new Map(), cursor: 0, top: 0 };
}

export function subagentSectionOf(run: SubagentRun): SubagentSection {
  return run.status === "running" ? "running" : run.status === "queued" ? "queued" : "finished";
}

export type SubagentTreeRow =
  | { kind: "section"; section: SubagentSection; count: number }
  | { kind: "subagent"; section: SubagentSection; subagent: SubagentRun };

function isOpen(state: SubagentsTreeState, run: SubagentRun): boolean {
  const opened = state.openRuns.get(run.id);
  if (opened === undefined) return false;
  if (opened === subagentSectionOf(run)) return true;
  state.openRuns.delete(run.id);
  return false;
}

/** Put the sub-agents list on one sub-agent: its section open, the sub-agent opened, and the cursor on it. */
export function selectSubagent(runs: SubagentRun[], state: SubagentsTreeState, id: string): boolean {
  const found = runs.find((entry) => entry.id === id);
  if (found === undefined) return false;
  const section = subagentSectionOf(found);
  state.open[section] = true;
  state.openRuns.set(id, section);
  const at = subagentsTreeRows(runs, state).findIndex((row) => row.kind === "subagent" && row.subagent.id === id);
  if (at !== -1) state.cursor = at;
  return at !== -1;
}

/** The rows, top to bottom: each section's header, and its sub-agents when it is open - newest first in every section. */
export function subagentsTreeRows(runs: SubagentRun[], state: SubagentsTreeState): SubagentTreeRow[] {
  const when = (run: SubagentRun, section: SubagentSection) =>
    section === "running" ? run.startedAt : section === "queued" ? run.queuedAt : (run.finishedAt ?? run.queuedAt);
  const of = (section: SubagentSection) =>
    runs.filter((run) => subagentSectionOf(run) === section).sort((a, b) => when(b, section) - when(a, section) || b.sequence - a.sequence);
  for (const run of runs) isOpen(state, run);
  return SUBAGENT_SECTIONS.flatMap((section) => {
    const inSection = of(section);
    return [
      { kind: "section" as const, section, count: inSection.length },
      ...(state.open[section] ? inSection.map((subagent): SubagentTreeRow => ({ kind: "subagent", section, subagent })) : []),
    ];
  });
}

function markOf(run: SubagentRun, style: TranscriptStyle): string {
  if (run.status === "running") return spinner(Date.now());
  if (run.status === "queued") return "·";
  const success = style.success ?? style.added;
  const warning = style.warning ?? style.accent;
  if (run.status === "failed") return style.error("✗");
  if (run.status === "stopped") return warning("■");
  return success("✓");
}

function subagentSpent(run: SubagentRun): string {
  const tokens = run.usage.input + run.usage.output + run.usage.cacheRead + run.usage.cacheWrite;
  if (tokens === 0 && run.usage.cost === 0) return "";
  if (tokens === 0) return ` · $${run.usage.cost.toFixed(2)}`;
  const usage = describeUsage(run.usage);
  return run.usage.cost > 0 ? ` · ${usage}` : ` · ${usage} · $0.00`;
}

function wrap(text: string, width: number, indent: string, colour: (text: string) => string = (t) => t): string[] {
  return text
    .trimEnd()
    .split("\n")
    .flatMap((line) => (line === "" ? [""] : wrapTextWithAnsi(line, Math.max(10, width - indent.length))))
    .map((line) => colour(`${indent}${line}`));
}

function detailLines(run: SubagentRun, width: number, style: TranscriptStyle): string[] {
  const indent = "        ";
  const lines: string[] = [];

  const scopeParts = [
    ...(run.folders.length > 0 ? [`reads ${run.folders.join(", ")}`] : []),
    ...(run.writes !== undefined ? [`writes ${run.writes}`] : []),
    ...(run.shell ? ["shell (isolated copy)"] : []),
    ...(run.resultFile !== undefined ? [`result ${run.resultFile}`] : []),
  ];
  if (scopeParts.length > 0) lines.push(...wrap(scopeParts.join(" · "), width, indent, style.accent));

  for (const agent of describeAgents(run.agents.map((tally) => ({ ...tally, label: "" })))) {
    lines.push(...wrap(agent.replace(/^ · /, ""), width, indent, style.muted));
  }

  for (const line of run.activity) lines.push(...wrap(line, width, indent, style.muted));
  if (run.status === "running" && run.now !== undefined) {
    lines.push(style.muted(`${indent}… ${run.now.label} · ${Math.max(0, Math.round((Date.now() - run.now.since) / 1000))}s`));
  }
  if ((run.status === "failed" || run.status === "stopped") && run.error !== undefined) {
    lines.push(...wrap(run.error.split("\n").slice(0, 6).join("\n"), width, indent, style.error));
  }
  return lines;
}

export function subagentsTreeLines(
  runs: SubagentRun[],
  state: SubagentsTreeState,
  width: number,
  style: TranscriptStyle,
): { lines: string[]; rowStarts: number[]; labelHeights: number[]; rows: SubagentTreeRow[] } {
  const rows = subagentsTreeRows(runs, state);
  state.cursor = Math.max(0, Math.min(state.cursor, rows.length - 1));
  const lines: string[] = [];
  const rowStarts: number[] = [];
  const labelHeights: number[] = [];

  rows.forEach((row, index) => {
    rowStarts.push(lines.length);
    const here = index === state.cursor;
    const pointer = here ? "›" : " ";
    if (row.kind === "section") {
      if (index > 0) {
        lines.push("");
        rowStarts[index] = lines.length;
      }
      const header = `${pointer} ${state.open[row.section] ? "▾" : "▸"} ${SECTION_NAMES[row.section]} (${row.count})`;
      lines.push(here ? style.heading(header) : style.muted(header));
      labelHeights.push(1);
      return;
    }
    const { subagent: run } = row;
    const open = isOpen(state, run);
    const model = run.model !== undefined ? ` · ${run.model}` : "";
    const time = run.status === "queued" ? "" : ` · ${formatDuration(run)}`;
    const head = `${pointer}   ${open ? "▾" : "▸"} ${markOf(run, style)} ${run.name}${model}${time}${subagentSpent(run)}`;
    const [first = "", ...rest] = wrapTextWithAnsi(head, Math.max(10, width));
    lines.push(here ? style.heading(first) : first, ...rest.map((line) => `        ${line}`));
    labelHeights.push(1 + rest.length);
    if (open) lines.push(...detailLines(run, width, style));
  });

  return { lines, rowStarts, labelHeights, rows };
}

/** A key in the Sub-agents view, and what it does to the tree. */
export function subagentsTreeKey(
  state: SubagentsTreeState,
  rows: SubagentTreeRow[],
  key: "up" | "down" | "toggle" | "open" | "close" | "openAll" | "closeAll",
): TreeAction {
  const row = rows[state.cursor];
  switch (key) {
    case "up":
      state.cursor = Math.max(0, state.cursor - 1);
      return { kind: "handled" };
    case "down":
      state.cursor = Math.min(rows.length - 1, state.cursor + 1);
      return { kind: "handled" };
    case "toggle":
      if (row === undefined) return { kind: "none" };
      if (row.kind === "section") state.open[row.section] = !state.open[row.section];
      else if (state.openRuns.has(row.subagent.id)) state.openRuns.delete(row.subagent.id);
      else state.openRuns.set(row.subagent.id, row.section);
      return { kind: "handled" };
    case "open":
      if (row === undefined) return { kind: "none" };
      if (row.kind === "section") state.open[row.section] = true;
      else state.openRuns.set(row.subagent.id, row.section);
      return { kind: "handled" };
    case "close":
      if (row === undefined) return { kind: "none" };
      if (row.kind === "section") state.open[row.section] = false;
      else if (state.openRuns.has(row.subagent.id)) state.openRuns.delete(row.subagent.id);
      else state.cursor = rows.findLastIndex((other, index) => index < state.cursor && other.kind === "section");
      return { kind: "handled" };
    case "openAll":
    case "closeAll": {
      if (row === undefined) return { kind: "none" };
      const section = row.section;
      state.open[section] = true;
      for (const other of rows) {
        if (other.kind !== "subagent" || other.section !== section) continue;
        if (key === "openAll") state.openRuns.set(other.subagent.id, section);
        else state.openRuns.delete(other.subagent.id);
      }
      return { kind: "handled" };
    }
  }
}
