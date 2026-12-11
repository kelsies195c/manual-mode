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
