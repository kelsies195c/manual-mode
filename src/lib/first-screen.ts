// "The first usable screen" of a streaming build, read from the program text so far: the first tab is
// written and its first tool can be used, i.e. a tool with at least 3 of its listed items written (all
// of them when it lists fewer), or a piece of content (a table, a note, the reader). The build screen
// says "ready to use" from then on, and scripts/real-pdfs.mts times it with this same function.

import { splitStatements, statementNames } from "./program-text";

const TOOLS = new Set(["TroubleshootTree", "StepWizard", "Checklist", "CodeLookup", "RuleLookup", "Calculator", "FormWizard", "TurnTracker", "Interview", "Quiz", "BettingTracker"]);
const CONTENT = new Set(["Table", "Callout", "Text", "DocReader", "DocSearch", "Deadline"]);

const noStrings = (s: string) => s.replace(/"(?:[^"\\]|\\.)*"/g, '""');
const typeOf = (st: string) => st.match(/^\s*[A-Za-z_]\w*\s*=\s*([A-Za-z_]\w*)\s*\(/)?.[1] ?? "";
/** the names in a statement's first (or, for root, last) [ ] list */
function listed(st: string, last = false): string[] {
  const lists = [...noStrings(st).matchAll(/\[([^\]]*)\]/g)].map((m) => m[1]);
  const list = (last ? lists[lists.length - 1] : lists[0]) ?? "";
  return list
    .split(",")
    .map((x) => x.trim())
    .filter((x) => /^[A-Za-z_]\w*$/.test(x));
}

/** The type of the first usable tool of the first tab, or null while there is none yet. */
export function firstScreen(program: string): string | null {
  const stmts = new Map<string, string>();
  for (const st of splitStatements(program)) {
    const name = statementNames(st)[0];
    if (name) stmts.set(name, st); // a statement sent again (a tab given its tool) replaces the first
  }
  const root = stmts.get("root");
  if (!root) return null;
  const tab = stmts.get(listed(root, true)[0] ?? "");
  if (!tab) return null;
  const parts = typeOf(tab) === "Section" ? listed(tab) : [listed(root, true)[0]];
  for (const name of parts) {
    const st = stmts.get(name);
    if (!st) continue;
    const type = typeOf(st);
    if (CONTENT.has(type)) return type;
    if (!TOOLS.has(type)) continue;
    const items = listed(st);
    if (items.filter((n) => stmts.has(n)).length >= Math.min(3, items.length)) return type;
  }
  return null;
}
