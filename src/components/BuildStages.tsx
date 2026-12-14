"use client";
// The build's named stages, so a live build never reads as a blank wait:
//   Read 9 pages ✓ → Plan ✓ → Fill it in · interview (writing) → What it says · rules → Check quotes
// The tabs come from the model's plan (forwarded by the server as soon as each plan line is
// finished), then from the app's own tabs once its root is written.

import type { PlannedTab } from "@/lib/build-client";

/** The words a reader knows for each tool. */
const TOOL_WORD: Record<string, string> = {
  Interview: "interview",
  FormWizard: "form",
  RuleLookup: "rules",
  StepWizard: "steps",
  TroubleshootTree: "troubleshooter",
  Checklist: "checklist",
  CodeLookup: "codes",
  Calculator: "calculator",
  TurnTracker: "turns",
  BettingTracker: "hand tracker",
  Quiz: "quiz",
  Deadline: "deadline",
  Table: "table",
  Callout: "notes",
  DocReader: "reader",
  DocSearch: "search",
};

export function toolWords(tools: string[]): string {
  const words = [...new Set(tools.map((t) => TOOL_WORD[t]).filter(Boolean))];
  return words.slice(0, 2).join(", ");
}

export type StageState = "done" | "active" | "next";
export interface Stage {
  key: string;
  label: string;
  detail?: string;
  state: StageState;
}

/**
 * The stages, in order. `writing` is the index of the tab being written (null before the root),
 * `tabs` the app's tabs so far (titles from the written root), `plan` the model's plan.
 */
export function buildStages(o: {
  reading: { done: number; total: number; ocr?: { page: number; done: number; total: number } } | null;
  pages: number;
  /** pages read from their image (OCR) */
  ocrPages?: number;
  /** which pages the build reads, when not all ("building from the English pages 1–25") */
  scope?: string;
  plan: PlannedTab[];
  tabs: string[];
  writing: number | null;
  writtenTabs: number;
  checking: boolean;
  done: boolean;
  /** the first tab can be used already (src/lib/first-screen.ts) */
  usable?: boolean;
}): Stage[] {
  const stages: Stage[] = [];
  const read = o.reading;
  stages.push({
    key: "read",
    label: read?.ocr
      ? `Reading scanned page ${read.ocr.page}`
      : read
        ? read.total
          ? `Reading page ${Math.min(read.done + 1, read.total)} of ${read.total}`
          : "Opening the PDF"
        : `Read ${o.pages} ${o.pages === 1 ? "page" : "pages"}${o.ocrPages ? `, ${o.ocrPages} from the scan` : ""}`,
    detail: read?.ocr ? `${read.ocr.done + 1} of ${read.ocr.total} scans, in your browser` : read ? undefined : o.scope,
    state: read ? "active" : "done",
  });
  if (read) return stages;
  const started = o.plan.length > 0 || o.tabs.length > 0;
  stages.push({ key: "plan", label: started ? "Planned" : "Planning the app", state: started ? "done" : "active" });
  // tabs: the written root's titles win (the model may rename a tab), the plan fills in the rest
  const n = Math.max(o.plan.length, o.tabs.length);
  for (let i = 0; i < n; i++) {
    const title = o.tabs[i] || o.plan[i]?.title || `Part ${i + 1}`;
    const tools = o.plan.find((p) => p.title.toLowerCase() === title.toLowerCase())?.tools ?? o.plan[i]?.tools ?? [];
    const state: StageState = o.done || o.checking || i < o.writtenTabs - (o.writing === i ? 1 : 0) ? "done" : o.writing === i ? "active" : "next";
    const words = toolWords(tools);
    const ready = i === 0 && o.usable && state !== "done" ? "ready to use" : "";
    stages.push({ key: `tab-${i}`, label: title, detail: [words, ready].filter(Boolean).join(" · ") || undefined, state });
  }
  stages.push({ key: "check", label: o.done ? "Quotes checked" : "Check the quotes", state: o.done ? "done" : o.checking ? "active" : "next" });
  return stages;
}

export function BuildStages({ stages }: { stages: Stage[] }) {
  return (
    <ol className="mm-stages" aria-label="Build stages">
      {stages.map((s) => (
        <li key={s.key} className={`mm-stages__item is-${s.state}`} aria-current={s.state === "active" ? "step" : undefined}>
          <span className="mm-stages__dot" aria-hidden="true" />
          <span className="mm-stages__label">{s.label}</span>
          {s.detail ? <span className="mm-stages__detail">{s.detail}</span> : null}
        </li>
      ))}
    </ol>
  );
}
