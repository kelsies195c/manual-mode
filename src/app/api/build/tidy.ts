// Small deterministic fixes to the model's statements, applied on the server before they are sent.
// 1. tidyStatement: a page citation on a plain input field (a name, a date, a free-text box) is
//    dropped. Those fields carry no rule from the document, so the chip would cite nothing the user
//    acts on. The prompt asks for this too; the model doesn't always follow it.
// 2. adoptNewItems: an edit's new item that no list references is appended to the one list that
//    holds items of its kind.
// Both are logged by the route so the eval can report how often the model needed them.

/** Split a call's argument list at top-level commas (strings and brackets respected). */
function splitArgs(src: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let inStr = false;
  let from = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) {
      out.push(src.slice(from, i).trim());
      from = i + 1;
    }
  }
  const last = src.slice(from).trim();
  if (last) out.push(last);
  return out;
}

const isNull = (a: string | undefined) => a == null || a === "null" || a === '""';

/** Field(name, label, kind, options?, max?, unit?, page?, quote?, help?) */
const FIELD = /^(\s*[A-Za-z_]\w*\s*=\s*Field\()([\s\S]*)\)\s*$/;

export function tidyStatement(st: string): { statement: string; uncited: boolean } {
  const m = st.match(FIELD);
  if (!m) return { statement: st, uncited: false };
  const args = splitArgs(m[2]);
  const kind = args[2]?.replace(/"/g, "");
  const cited = !isNull(args[6]) || !isNull(args[7]);
  const plain = kind === "text" || kind === "date" || (kind === "number" && isNull(args[4]));
  if (!cited || !plain) return { statement: st, uncited: false };
  args[6] = "null";
  args[7] = "null";
  while (args.length > 3 && isNull(args[args.length - 1])) args.pop();
  return { statement: `${m[1]}${args.join(", ")})`, uncited: true };
}

// ── Edits: new items the model wrote but forgot to list in their parent ──

const HEAD = /^\s*(\$?[A-Za-z_]\w*)\s*=\s*([A-Z]\w*)?/;
const stripStrings = (st: string) => st.replace(/"(?:[^"\\]|\\.)*"/g, '""');
const REF_LIST = /\[\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*\]/g;

/**
 * An edit patch sometimes defines a new item (a Rule, a Problem, a FormRule) without adding it to
 * any list, so it would never show. If exactly one list holds items of the same kind (or the patch
 * itself rewrote that list's owner), append the item there. Returns the rewritten parents.
 */
export function adoptNewItems(current: string[], patch: string[]): { parents: string[]; adopted: string[] } {
  const stmts = new Map<string, string>();
  const typeOf = new Map<string, string>();
  const put = (st: string) => {
    const m = st.match(HEAD);
    if (!m) return null;
    stmts.set(m[1], st);
    if (m[2]) typeOf.set(m[1], m[2]);
    return m[1];
  };
  current.forEach(put);
  const had = new Set(stmts.keys());
  const patched = new Set(patch.map(put).filter((x): x is string => !!x));
  const changed = new Set<string>();
  const adopted: string[] = [];
  const referenced = () => {
    const refs = new Set<string>();
    for (const [name, st] of stmts) for (const id of stripStrings(st.replace(HEAD, "")).match(/\$?[A-Za-z_]\w*/g) ?? []) if (id !== name) refs.add(id);
    return refs;
  };
  for (const name of patched) {
    const type = typeOf.get(name);
    if (had.has(name) || name === "root" || name.startsWith("$") || !type || referenced().has(name)) continue;
    const owners = [...stmts].filter(([owner, st]) => owner !== name && [...stripStrings(st).matchAll(REF_LIST)].some((l) => l[1].split(/\s*,\s*/).some((x) => x !== name && typeOf.get(x) === type)));
    const pick = owners.length === 1 ? owners[0] : owners.filter(([o]) => patched.has(o) || changed.has(o)).length === 1 ? owners.find(([o]) => patched.has(o) || changed.has(o)) : undefined;
    if (!pick) continue;
    const [owner, st] = pick;
    let done = false;
    const next = st.replace(REF_LIST, (whole, list: string) => {
      if (done || !list.split(/\s*,\s*/).some((x) => typeOf.get(x) === type)) return whole;
      done = true;
      return `[${list}, ${name}]`;
    });
    if (!done) continue;
    stmts.set(owner, next);
    changed.add(owner);
    adopted.push(name);
  }
  return { parents: [...changed].map((o) => stmts.get(o)!), adopted };
}
