// Helpers for the OpenUI Lang text the model returns (adapted from the Spotter app).

/** Take the code out of a model reply: strip ``` fences and any prose around them. */
export function extractProgram(raw: string): string {
  const fence = raw.match(/```[a-zA-Z-]*\n([\s\S]*?)(```|$)/);
  const body = fence ? fence[1] : raw;
  return body
    .split("\n")
    .filter((l) => !/^\s*```/.test(l))
    .join("\n")
    .trim();
}

/**
 * The prefix of a streaming program that ends on a finished statement: cut at the last newline
 * outside any string or bracket. Rendering only finished statements lets their Queries run
 * while the rest is still streaming.
 */
export function completeStatements(text: string): string {
  let depth = 0;
  let inStr = false;
  let cut = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);
    else if (c === "\n" && depth === 0) cut = i;
  }
  return text.slice(0, cut);
}

/** Split a program into statements (a statement may span several lines inside brackets). */
export function splitStatements(program: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let inStr = false;
  let from = 0;
  for (let i = 0; i <= program.length; i++) {
    const c = program[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);
    else if ((c === "\n" && depth === 0) || i === program.length) {
      out.push(program.slice(from, i));
      from = i + 1;
    }
  }
  return out.map((x) => x.trim()).filter(Boolean);
}

/** Statements of `patch` that differ from the same-named statement in `current`. */
export function changedStatements(current: string, patch: string[]): string[] {
  const norm = (x: string) => x.replace(/\s+/g, "");
  const before = new Map(splitStatements(current).map((st) => [statementNames(st)[0], norm(st)]));
  return patch.filter((st) => before.get(statementNames(st)[0]) !== norm(st));
}

/** Statement names in a program, in order (for logging what an edit patch touched). */
export function statementNames(program: string): string[] {
  return [...program.matchAll(/^\s*(\$?[A-Za-z_][\w]*)\s*=/gm)].map((m) => m[1]);
}

/** Line the server sends when the model fails mid-reply (provider error or timeout). */
export const STREAM_ERROR = "#manual-mode-error ";

/** Sections the model wrote but forgot to list in root get appended to root's sections. */
export function adoptSections(program: string): string {
  const stmts = splitStatements(program);
  const root = stmts.find((st) => /^root\s*=\s*ManualApp\(/.test(st));
  if (!root || !/\]\s*\)\s*$/.test(root)) return program;
  const body = stmts.map((st) => st.replace(/^[^=]*=/, "").replace(/"(?:[^"\\]|\\.)*"/g, '""')).join("\n");
  const orphans = stmts
    // a Section with nothing in it (a tab the server emptied) stays out
    .map((st) => (/,\s*\[\s*\]\s*(,|\))/.test(st) ? undefined : st.match(/^([A-Za-z_]\w*)\s*=\s*Section\(/)?.[1]))
    .filter((n): n is string => !!n && !new RegExp(`\\b${n}\\b`).test(body));
  if (!orphans.length) return program;
  const fixed = root.replace(/\s*\]\s*\)\s*$/, (m) => `${/\[\s*\]\s*\)\s*$/.test(root) ? "" : ", "}${orphans.join(", ")}])`);
  return program.replace(root, fixed);
}

/** Title of the n-th Section listed in root (the tab the user is looking at). */
export function sectionTitleAt(program: string, index: number): string | null {
  const list = program.match(/^\s*root\s*=\s*ManualApp\(.*\[([^\]]*)\]\s*\)\s*$/m)?.[1];
  const name = list?.split(",").map((x) => x.trim())[index];
  if (!name) return null;
  return program.match(new RegExp(`^\\s*${name}\\s*=\\s*Section\\(\\s*"((?:[^"\\\\]|\\\\.)*)"`, "m"))?.[1] ?? null;
}
