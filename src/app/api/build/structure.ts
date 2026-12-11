// The app's shape, enforced in code once a new app has finished streaming (the prompt asks for all of
// this, and the model doesn't always comply):
// - a tab part that can't work is dropped: it reads a name nothing defines (a DocSearch wired to an
//   undefined `search_results`), or it is a DocSearch in a document short enough to be read whole;
// - a tool shown twice is kept once: the same statement, or the same kind with the same title, in a
//   later tab;
// - tabs with the same title are merged, empty tabs are dropped, and tabs past the fifth are merged
//   into the fifth.
// Changed statements are returned to be sent again (a later statement with a name replaces the earlier).

import { CALL, HEAD, listRefs, splitArgs, stripStrings } from "./tidy";

const MAX_TABS = 5;
/** Short text parts: two with the same title can still say different things. */
const NOTES = new Set(["Callout", "Text", "PageChip"]);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const title = (st: string | undefined) => norm(st?.match(/\(\s*"((?:[^"\\]|\\.)*)"/)?.[1] ?? "");

export function enforceStructure(sent: string[], opts: { excerpt: boolean }): { statements: string[]; notes: string[] } {
  const latest = new Map<string, string>();
  const types = new Map<string, string>();
  for (const st of sent) {
    const m = st.match(HEAD);
    if (!m) continue;
    latest.set(m[1], st);
    if (m[2]) types.set(m[1], m[2]);
  }
  const root = latest.get("root");
  const rm = root?.match(CALL);
  if (!root || !rm || rm[4] !== "ManualApp") return { statements: [], notes: [] };
  const rootArgs = splitArgs(rm[5]);
  const notes: string[] = [];

  /** Names a statement reads outside its strings: list items and bare references (not members, not calls). */
  const undefinedRefs = (name: string, seen = new Set<string>()): string[] => {
    if (seen.has(name)) return [];
    seen.add(name);
    const st = latest.get(name);
    if (!st) return [name];
    const body = stripStrings(st.replace(HEAD, ""));
    const ids = [...body.matchAll(/(?<![.\w$])([A-Za-z_]\w*)(?![\w(])(?!\s*\()/g)].map((m) => m[1]).filter((x) => !["true", "false", "null"].includes(x));
    return ids.filter((x) => !latest.has(x));
  };

  // Tabs in root order, with their children.
  const tabs: { name: string; args: string[]; children: string[] }[] = [];
  for (const name of listRefs(rootArgs[3])) {
    const st = latest.get(name);
    const m = st?.match(CALL);
    if (!m || m[4] !== "Section") {
      notes.push(`not a tab: ${name}`);
      continue;
    }
    const args = splitArgs(m[5]);
    tabs.push({ name, args, children: listRefs(args[1]) });
  }

  const seenTool = new Set<string>();
  const seenKey = new Set<string>();
  for (const tab of tabs) {
    tab.children = tab.children.filter((c) => {
      const type = types.get(c) ?? "";
      if (type === "DocSearch" && !opts.excerpt) return notes.push(`search in a short document: ${c}`), false;
      const missing = undefinedRefs(c);
      if (latest.has(c) && missing.length) return notes.push(`${c} reads undefined ${missing.join(", ")}`), false;
      const key = `${type}|${title(latest.get(c))}`;
      const byTitle = !!title(latest.get(c)) && !NOTES.has(type) && seenKey.has(key);
      if (seenTool.has(c) || byTitle) return notes.push(`shown twice: ${c}`), false;
      seenTool.add(c);
      seenKey.add(key);
      return true;
    });
  }

  // Same-titled tabs merge into the first; empty tabs go; tabs past the fifth merge into the fifth.
  const kept: typeof tabs = [];
  for (const tab of tabs) {
    const same = kept.find((k) => title(latest.get(k.name)) === title(latest.get(tab.name)));
    if (same) {
      same.children.push(...tab.children);
      notes.push(`same tab title: ${tab.name} merged into ${same.name}`);
    } else if (tab.children.length) kept.push(tab);
    else notes.push(`empty tab: ${tab.name}`);
  }
  while (kept.length > MAX_TABS) {
    const extra = kept.pop()!;
    kept[MAX_TABS - 1].children.push(...extra.children);
    notes.push(`over ${MAX_TABS} tabs: ${extra.name} merged into ${kept[MAX_TABS - 1].name}`);
  }
  if (!notes.length || !kept.length) return { statements: [], notes: [] };

  const out: string[] = [];
  for (const tab of kept) {
    const old = latest.get(tab.name)!;
    const args = [...tab.args];
    args[1] = `[${tab.children.join(", ")}]`;
    const m = old.match(CALL)!;
    const next = `${m[1]}${tab.name}${m[3]}Section(${args.join(", ")})`;
    if (next !== old) out.push(next);
  }
  const names = kept.map((t) => t.name);
  if (names.join(",") !== listRefs(rootArgs[3]).join(",")) {
    rootArgs[3] = `[${names.join(", ")}]`;
    out.unshift(`${rm[1]}root${rm[3]}ManualApp(${rootArgs.join(", ")})`);
  }
  return { statements: out, notes };
}
