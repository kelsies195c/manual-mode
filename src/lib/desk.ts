"use client";
// The desk: what each saved app has done and what is left, read from its program and its saved
// state (no model call, nothing sent). An Interview is answered or not, its filled PDF downloaded or
// not, a checklist has n of m ticks, a quiz n of m answered, a Deadline has a due date or needs a
// start date. Each open thing becomes a to-do that links into its part and cites its page.

import { createParser } from "@openuidev/react-lang";
import { library } from "./library";
import { keyOf, keysOf } from "./persist";
import { createMatcher, type QuoteMatch } from "./verify";
import { answerDate, daysUntil, deadlineInfo, fmtDate, icsCalendar, readPart, relDays, type DeadlineState, type IcsEvent } from "./deadline";
import type { SavedApp } from "./store";

const parser = createParser(library.toJSONSchema(), "ManualApp");

interface Node {
  type: "element";
  typeName: string;
  statementId?: string;
  props: Record<string, unknown>;
}
const isNode = (v: unknown): v is Node => !!v && typeof v === "object" && (v as Node).type === "element";
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : null);
const kids = (v: unknown, type?: string) => (Array.isArray(v) ? v.filter(isNode).filter((n) => !type || n.typeName === type) : []);

export type ItemKind = "deadline" | "interview" | "download" | "left" | "form" | "check" | "quiz" | "steps";

export interface DeskItem {
  /** stable: app, part and item */
  id: string;
  appId: string;
  appTitle: string;
  kind: ItemKind;
  text: string;
  detail?: string;
  page?: number | null;
  quote?: string;
  match?: QuoteMatch;
  /** the part to open (statement id) */
  part?: string;
  /** ISO due date */
  due?: string;
  /** how a tick on the desk is stored */
  tick?: { state: Record<string, unknown> } | { desk: true };
}

export interface DeskStep {
  label: string;
  detail?: string;
  done: boolean;
}

export interface DeskSummary {
  steps: DeskStep[];
  items: DeskItem[];
  /** nothing to do in it: a lookup or a tracker you open when you need it */
  reference: boolean;
}

/** What FilledDoc records about the filled PDF (state key "filled:<title>"). */
export interface FilledState {
  fillable?: boolean;
  downloaded?: boolean;
  /** "Add what only you can write in Step 1, then sign and date Step 5." */
  left?: string;
  /** "Form W-4 2026" */
  name?: string;
}

export const checkKey = (label: string) => label.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 80);
const wrap = (v: unknown) => ({ value: JSON.stringify(v), componentType: undefined });

/** Walk the app: each part with the tab it is in. */
function partsOf(program: string): { node: Node; tab: string }[] {
  let root: Node | null = null;
  try {
    root = parser.parse(program).root as Node | null;
  } catch {
    root = null;
  }
  if (!root) return [];
  const out: { node: Node; tab: string }[] = [];
  for (const s of kids(root.props.sections)) {
    if (s.typeName !== "Section") {
      out.push({ node: s, tab: str(s.props.title) });
      continue;
    }
    for (const c of kids(s.props.children)) out.push({ node: c, tab: str(s.props.title) });
  }
  return out;
}

const ORDER: ItemKind[] = ["deadline", "interview", "download", "left", "form", "check", "quiz", "steps"];

export function summarize(app: SavedApp, deskTicks: Set<string>): DeskSummary {
  const state = app.state ?? {};
  const steps: DeskStep[] = [];
  const items: DeskItem[] = [];
  const matcher = createMatcher(app.doc?.pages ?? []);
  const cite = (page: unknown, quote: unknown) => {
    const p = num(page);
    const q = str(quote);
    return { page: p, quote: q || undefined, match: p != null || q ? matcher.match(p, q) : undefined };
  };
  const base = (part: string, kind: ItemKind, rest: Omit<DeskItem, "id" | "appId" | "appTitle" | "kind">): DeskItem => ({ id: `${app.id}|${kind}|${part}`, appId: app.id, appTitle: app.title, kind, ...rest });
  let todoParts = 0;

  for (const { node } of partsOf(app.program)) {
    const sid = node.statementId;
    const title = str(node.props.title);
    const part = sid ?? title;
    switch (node.typeName) {
      case "Interview": {
        todoParts++;
        const asks = kids(node.props.questions, "Ask").filter((a) => str(a.props.name) && str(a.props.question));
        const st = readPart<{ values?: Record<string, string>; done?: boolean }>(state, keysOf("interview", title, sid));
        const vals = st?.values ?? {};
        const answered = asks.filter((a) => (vals[str(a.props.name).replace(/[^\w]/g, "_")] ?? "") !== "").length;
        const done = !!st?.done;
        steps.push({ label: "Questions", detail: done ? `${answered} answered` : `${answered} of ${asks.length}`, done });
        if (!done) {
          const next = asks.find((a) => (vals[str(a.props.name).replace(/[^\w]/g, "_")] ?? "") === "" && str(a.props.quote)) ?? asks.find((a) => str(a.props.quote));
          items.push(base(part, "interview", { text: answered ? `Finish the questions: ${title}` : `Answer the questions: ${title}`, detail: answered ? `${answered} answered so far` : `${asks.length} questions, one at a time`, part: sid, ...cite(next?.props.page, next?.props.quote) }));
        }
        const filled = readPart<FilledState>(state, [keyOf("filled", title)]);
        if (done && filled?.fillable) {
          steps.push({ label: "Form downloaded", done: !!filled.downloaded });
          if (!filled.downloaded) items.push(base(part, "download", { text: `Download your filled ${filled.name || "form"}`, detail: "Filled in your browser, ready to print or send", part: sid }));
          else if (filled.left && !deskTicks.has(`${app.id}|left|${part}`)) items.push(base(part, "left", { text: filled.left, detail: `On your filled ${filled.name || "form"}`, part: sid, tick: { desk: true } }));
        }
        break;
      }
      case "FormWizard": {
        todoParts++;
        const fields = kids(node.props.fields, "Field");
        const st = readPart<{ values?: Record<string, string>; review?: boolean }>(state, keysOf("form", title, sid));
        const n = fields.filter((f) => (st?.values?.[str(f.props.name).replace(/[^\w]/g, "_")] ?? "") !== "").length;
        steps.push({ label: title || "Form", detail: st?.review ? "done" : `${n} of ${fields.length}`, done: !!st?.review });
        if (!st?.review) items.push(base(part, "form", { text: `Fill in: ${title}`, detail: n ? `${n} of ${fields.length} filled` : `${fields.length} fields`, part: sid }));
        const filled = readPart<FilledState>(state, [keyOf("filled", title)]);
        if (st?.review && filled?.fillable) {
          steps.push({ label: "Form downloaded", done: !!filled.downloaded });
          if (!filled.downloaded) items.push(base(part, "download", { text: `Download your filled ${filled.name || "form"}`, part: sid }));
          else if (filled.left && !deskTicks.has(`${app.id}|left|${part}`)) items.push(base(part, "left", { text: filled.left, detail: `On your filled ${filled.name || "form"}`, part: sid, tick: { desk: true } }));
        }
        break;
      }
      case "Checklist": {
        const list = kids(node.props.items, "CheckItem").filter((c) => str(c.props.label));
        if (!list.length) break;
        const keys = keysOf("check", title, sid);
        const ticked = readPart<string[]>(state, keys) ?? [];
        const on = new Set(Array.isArray(ticked) ? ticked : []);
        const n = list.filter((c) => on.has(checkKey(str(c.props.label)))).length;
        steps.push({ label: title || "Checklist", detail: `${n} of ${list.length}`, done: n === list.length });
        // A checklist is a to-do once it is started, or when the document is one you act on.
        const act = n > 0 || /^(form|procedure|other)$/.test(app.docKind);
        if (act) todoParts++;
        if (!act || n === list.length) break;
        // Values stored under a $binding as well (Checklist done = $x) take the same list.
        const old = JSON.stringify([...on]);
        const bound = Object.keys(state).filter((k) => k.startsWith("$") && JSON.stringify(readPart<string[]>(state, [k]) ?? null) === old && on.size > 0);
        for (const c of list) {
          const label = str(c.props.label);
          if (on.has(checkKey(label))) continue;
          const next = [...on, checkKey(label)];
          items.push(
            base(`${part}|${checkKey(label)}`, "check", {
              text: label,
              detail: `${title} · ${n} of ${list.length} done`,
              part: sid,
              ...cite(c.props.page, c.props.quote),
              tick: { state: Object.fromEntries([...keys, ...bound].map((k) => [k, wrap(next)])) },
            }),
          );
        }
        break;
      }
      case "Quiz": {
        todoParts++;
        const total = kids(node.props.questions, "Question").length;
        const st = readPart<{ round?: string[]; at?: number; picks?: Record<string, number>; revise?: string[] }>(state, keysOf("quiz", title, sid));
        const round = st?.round?.length ? st.round.length : total;
        const at = Math.min(st?.at ?? 0, round);
        const revise = st?.revise?.length ?? 0;
        const finished = round > 0 && at >= round;
        steps.push({ label: "Quiz", detail: finished ? `done${revise ? `, ${revise} to revise` : ""}` : `${at} of ${round}`, done: finished && !revise });
        if (!finished) items.push(base(part, "quiz", { text: at ? `Finish the practice quiz` : `Take the practice quiz`, detail: at ? `${at} of ${round} answered` : `${round} questions from the document`, part: sid }));
        else if (revise) items.push(base(part, "quiz", { text: `Revise ${revise} ${revise === 1 ? "question" : "questions"} you missed`, detail: title, part: sid }));
        break;
      }
      case "StepWizard": {
        const list = kids(node.props.steps, "Step");
        const at = readPart<number>(state, keysOf("wizard", title, sid)) ?? 0;
        if (typeof at !== "number" || at <= 0 || !list.length) break;
        todoParts++;
        const done = at >= list.length;
        steps.push({ label: title || "Steps", detail: done ? "done" : `step ${at + 1} of ${list.length}`, done });
        if (!done) items.push(base(part, "steps", { text: `Carry on: ${title}`, detail: `Step ${at + 1} of ${list.length}: ${str(list[at]?.props.title)}`, part: sid, ...cite(list[at]?.props.page, list[at]?.props.quote) }));
        break;
      }
      case "Deadline": {
        todoParts++;
        const label = str(node.props.label);
        const keys = keysOf("deadline", label, sid);
        const own = readPart<DeadlineState>(state, keys) ?? {};
        const from = str(node.props.from);
        const info = deadlineInfo(num(node.props.days), from ? answerDate(state, from) : "", own);
        steps.push({ label: info.due ? `Due ${fmtDate(info.due, { weekday: false })}` : "Due date", detail: own.done ? "done" : info.due ? relDays(daysUntil(info.due)) : "not set", done: !!own.done });
        if (own.done) break;
        items.push(
          base(part, "deadline", {
            text: label,
            detail: info.due ? `Due ${fmtDate(info.due)} · ${relDays(daysUntil(info.due))}` : `${(str(node.props.rule) || "A time limit").replace(/[\s.]*$/, "")}. ${num(node.props.days) != null ? "Set the start date" : "Set the date"} to see the due date.`,
            due: info.due || undefined,
            part: sid,
            ...cite(node.props.page, node.props.quote),
            tick: info.due ? { state: Object.fromEntries(keys.map((k) => [k, wrap({ ...own, done: true })])) } : undefined,
          }),
        );
        break;
      }
    }
  }
  items.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.due && b.due ? a.due.localeCompare(b.due) : a.due ? -1 : b.due ? 1 : 0));
  return { steps, items, reference: todoParts === 0 };
}

export interface NextUp {
  /** dated items first (soonest first), then each app's next things, newest app first */
  items: DeskItem[];
  /** items not listed, per app */
  more: Map<string, number>;
}

/** The merged to-do list across apps. */
export function nextUp(apps: { app: SavedApp; sum: DeskSummary }[], perApp = 3): NextUp {
  const dated = apps.flatMap(({ sum }) => sum.items.filter((i) => i.due)).sort((a, b) => (a.due as string).localeCompare(b.due as string));
  const rest: DeskItem[] = [];
  const more = new Map<string, number>();
  for (const { app, sum } of apps) {
    const open = sum.items.filter((i) => !i.due);
    rest.push(...open.slice(0, perApp));
    if (open.length > perApp) more.set(app.id, open.length - perApp);
  }
  return { items: [...dated, ...rest], more };
}

// ── ticks kept by the desk itself (things only the person can do: sign, post) ──

const TICKS = "mm-desk-ticks";
export function loadDeskTicks(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(TICKS) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}
export function saveDeskTick(id: string, on: boolean) {
  const s = loadDeskTicks();
  if (on) s.add(id);
  else s.delete(id);
  try {
    localStorage.setItem(TICKS, JSON.stringify([...s]));
  } catch {
    /* not kept */
  }
}

/**
 * Every dated deadline on the desk as one calendar file. Each event's UID is its app and part (not its
 * date), so importing the file again after a date moves updates the event instead of adding a copy.
 */
export function deskCalendar(apps: { app: SavedApp; sum: DeskSummary }[]): { ics: string; count: number } {
  const events: IcsEvent[] = apps.flatMap(({ app, sum }) =>
    sum.items
      .filter((i) => i.kind === "deadline" && i.due)
      .map((i) => ({
        title: `${i.text} (${app.title})`,
        due: i.due as string,
        description: `${i.quote ? `The document says: “${i.quote.trim()}”. ` : ""}Source: ${app.doc.name}${i.page != null ? `, page ${i.page}` : ""}. Made by Manual Mode.`,
        uid: `${app.id}-${(i.part ?? i.text).replace(/\W+/g, "-")}`,
      })),
  );
  return { ics: icsCalendar(events, "Manual Mode deadlines"), count: events.length };
}
