// Reading the shape of a program for the workspace: which sections root lists, which are written
// so far, and which sections an edit touched (to mark them with a revision bar).

import { splitStatements } from "./program-text";

const nameOf = (st: string) => st.match(/^\s*(\$?[A-Za-z_]\w*)\s*=/)?.[1] ?? "";
const norm = (st: string) => st.replace(/\s+/g, "");
const refsOf = (st: string) => new Set((st.replace(/^[^=]*=/, "").replace(/"(?:[^"\\]|\\.)*"/g, '""').match(/\$?[A-Za-z_]\w*/g) ?? []));

/** Names of the sections listed in root, in order (empty until root has streamed in). */
export function rootSections(program: string): string[] {
  const list = program.match(/^\s*root\s*=\s*ManualApp\([\s\S]*?\[([^\]]*)\]\s*\)/m)?.[1];
  return list ? list.split(",").map((x) => x.trim()).filter((x) => /^[A-Za-z_]\w*$/.test(x)) : [];
}

/** Section statements written so far, by name. */
export function writtenSections(program: string): Set<string> {
  return new Set([...program.matchAll(/^\s*([A-Za-z_]\w*)\s*=\s*Section\(/gm)].map((m) => m[1]));
}

/** Titles of the sections listed in root (for the "Your apps" shelf). */
export function sectionTitles(program: string): string[] {
  return rootSections(program)
    .map((n) => program.match(new RegExp(`^\\s*${n}\\s*=\\s*[A-Z]\\w*\\(\\s*"((?:[^"\\\\]|\\\\.)*)"`, "m"))?.[1])
    .filter((t): t is string => !!t);
}

/** Indexes (in root's list) of the sections whose statements, or anything they reference, changed. */
export function revisedSections(before: string, after: string): Set<number> {
  const old = new Map(splitStatements(before).map((st) => [nameOf(st), norm(st)]));
  const stmts = splitStatements(after);
  const changed = new Set(stmts.filter((st) => nameOf(st) !== "root" && old.get(nameOf(st)) !== norm(st)).map(nameOf));
  const refs = new Map(stmts.map((st) => [nameOf(st), refsOf(st)]));
  const out = new Set<number>();
  rootSections(after).forEach((sec, i) => {
    const seen = new Set<string>();
    const stack = [sec];
    while (stack.length) {
      const n = stack.pop() as string;
      if (seen.has(n)) continue;
      seen.add(n);
      if (changed.has(n)) {
        out.add(i);
        return;
      }
      for (const r of refs.get(n) ?? []) if (refs.has(r)) stack.push(r);
    }
  });
  return out;
}

// ── what an edit changed, part by part ──

const stmtMap = (program: string) => new Map(splitStatements(program).map((st) => [nameOf(st), st]));

/** Names a statement can reach (itself included). */
function closure(start: string, refs: Map<string, Set<string>>): Set<string> {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length) {
    const n = stack.pop() as string;
    if (seen.has(n)) continue;
    seen.add(n);
    for (const r of refs.get(n) ?? []) if (refs.has(r)) stack.push(r);
  }
  return seen;
}

/** The names listed in a Section's children array. */
function sectionChildren(st: string): string[] {
  const list = st.match(/^\s*[A-Za-z_]\w*\s*=\s*Section\(\s*"(?:[^"\\]|\\.)*"\s*,\s*\[([^\]]*)\]/)?.[1];
  return list ? list.split(",").map((x) => x.trim()).filter((x) => /^[A-Za-z_]\w*$/.test(x)) : [];
}

export interface Revision {
  /** statement names of the sections whose content changed */
  sections: Set<string>;
  /** statement names of the parts (a section's direct children, or a root-level part) that changed */
  parts: Set<string>;
  /** the first changed part in reading order, and its section */
  first: { section: string; part: string | null } | null;
}

export function revisionOf(before: string, after: string): Revision {
  const old = new Map(splitStatements(before).map((st) => [nameOf(st), norm(st)]));
  const stmts = splitStatements(after);
  const changed = new Set(stmts.filter((st) => nameOf(st) !== "root" && old.get(nameOf(st)) !== norm(st)).map(nameOf));
  const refs = new Map(stmts.map((st) => [nameOf(st), refsOf(st)]));
  const byName = new Map(stmts.map((st) => [nameOf(st), st]));
  const touched = (n: string) => [...closure(n, refs)].some((x) => changed.has(x));
  const out: Revision = { sections: new Set(), parts: new Set(), first: null };
  for (const sec of rootSections(after)) {
    const st = byName.get(sec) ?? "";
    const isSection = /^\s*[A-Za-z_]\w*\s*=\s*Section\(/.test(st);
    const kids = isSection ? sectionChildren(st) : [sec];
    const hit = kids.filter(touched);
    // A changed title or intro with no changed part still marks the section.
    if (!hit.length && !(changed.has(sec) && isSection)) continue;
    out.sections.add(sec);
    hit.forEach((k) => out.parts.add(k));
    out.first ??= { section: sec, part: hit[0] ?? null };
  }
  return out;
}

// ── which of the reader's ticks and inputs survive an edit ──

const STATEFUL: Record<string, { key: string; what: (v: unknown) => string | null }> = {
  Checklist: { key: "check", what: (v) => (Array.isArray(v) && v.length ? `${v.length} tick${v.length === 1 ? "" : "s"}` : null) },
  StepWizard: { key: "wizard", what: (v) => (typeof v === "number" && v > 0 ? `step ${v + 1}` : null) },
  Calculator: { key: "calc", what: (v) => (v && typeof v === "object" && Object.values(v).some((x) => x !== "" && x != null) ? "inputs" : null) },
  FormWizard: { key: "form", what: (v) => (v && typeof v === "object" && Object.values((v as { values?: object }).values ?? {}).some(Boolean) ? "entries" : null) },
  TurnTracker: { key: "turns", what: (v) => ((v as { players?: unknown[] } | null)?.players?.length ? "players and round" : null) },
  TroubleshootTree: { key: "tree", what: (v) => ((v as { problem?: unknown } | null)?.problem != null ? "progress" : null) },
};

const titleKey = (kind: string, title: string) => `${kind}:${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`;

function readState(state: Record<string, unknown>, key: string): unknown {
  let raw = state[key];
  if (raw && typeof raw === "object" && "value" in (raw as object)) raw = (raw as { value: unknown }).value;
  if (raw === "" || raw == null) return null;
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

interface Holder {
  name: string;
  type: string;
  title: string;
  keys: string[];
  binding: string | null;
}

function holders(program: string): Holder[] {
  const refs = new Map(splitStatements(program).map((st) => [nameOf(st), refsOf(st)]));
  const live = closure("root", refs);
  const out: Holder[] = [];
  for (const st of stmtMap(program).values()) {
    const m = st.match(/^\s*([A-Za-z_]\w*)\s*=\s*([A-Z]\w*)\(\s*"((?:[^"\\]|\\.)*)"/);
    if (!m || !STATEFUL[m[2]] || !live.has(m[1])) continue;
    const k = STATEFUL[m[2]].key;
    out.push({ name: m[1], type: m[2], title: m[3], keys: [`${k}#${m[1]}`, titleKey(k, m[3])], binding: st.match(/\$[A-Za-z_]\w*/)?.[0] ?? null });
  }
  return out;
}

export interface Survival {
  /** parts that held the reader's ticks or inputs before the edit and no longer do: "Cleaning schedule (2 ticks)" */
  lost: string[];
  /** how many parts with ticks or inputs kept them */
  kept: number;
}

export function stateSurvival(before: string, after: string, state: Record<string, unknown>): Survival {
  const next = holders(after);
  const res: Survival = { lost: [], kept: 0 };
  for (const h of holders(before)) {
    const describe = STATEFUL[h.type].what;
    const value = (h.binding ? readState(state, h.binding) : null) ?? readState(state, h.keys[0]) ?? readState(state, h.keys[1]);
    const what = describe(value);
    if (!what) continue;
    const heir = next.find((n) => n.type === h.type && (n.keys.some((k) => h.keys.includes(k)) || (!!h.binding && n.binding === h.binding)));
    if (heir) res.kept++;
    else res.lost.push(`${h.title} (${what})`);
  }
  return res;
}
