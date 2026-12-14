// Small deterministic fixes to the model's statements, applied on the server before they are sent.
// 1. tidyStatement: a page citation on a plain input field (a name, a date, a free-text box) is
//    dropped. Those fields carry no rule from the document, so the chip would cite nothing the user
//    acts on. The prompt asks for this too; the model doesn't always follow it.
// 2. adoptNewItems: an edit's new item that no list references is appended to the list that holds
//    items of its kind (when several do, the one whose items read most like the new one). In a new
//    app the same is done for a few kinds (FormRules, Rules, Codes, CheckItems, Problems) at the end.
// 3. splitPlan: the # plan lines a new app starts with are taken out before statements are sent.
// 4. NameGuard: in a new app, a list that names an existing statement of the wrong kind (a Checklist
//    listing c1 while c1 is a Cause) is about to reuse that name for a new item; the reference and the
//    later definition get a fresh name, so the new item doesn't overwrite the old one.
//    It also wires Calculators: when a formula is one bare name and its only input arrives under
//    another name, or a formula reads an input by its statement name (i5 instead of "coins"), the
//    input's name becomes what the formula reads (an identifier, not document content).
// 5. tidyStatement also drops a Field max that carries no citation: the app can't check that cap,
//    and maps an invented Callout kind ("caution") to one the component has ("warning").
// All are logged by the route so the eval can report how often the model needed them.

import librarySpec from "@/generated/spec.json";
import { formulaVars } from "@/lib/expr";

/** Split a call's argument list at top-level commas (strings and brackets respected). */
export function splitArgs(src: string): string[] {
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

const CHECK_ITEM = /^(\s*[A-Za-z_]\w*\s*=\s*CheckItem\()([\s\S]*)\)\s*$/;

/** Callout kinds the model invents, mapped to the three the component has (an unknown kind drops the Callout). */
const CALLOUT_KIND: Record<string, string> = { caution: "warning", danger: "warning", important: "warning", alert: "warning", info: "note", notice: "note", hint: "tip" };
const CALLOUT = /^(\s*[A-Za-z_]\w*\s*=\s*Callout\(\s*)"(\w+)"/;

export function tidyStatement(st: string): { statement: string; uncited: boolean; uncitedMax: boolean } {
  const k = st.match(CALLOUT);
  if (k && CALLOUT_KIND[k[2].toLowerCase()]) st = st.replace(CALLOUT, `$1"${CALLOUT_KIND[k[2].toLowerCase()]}"`);
  // More arguments than the component has (a page and quote written twice): the parser would drop
  // the extra ones with an error; they are cut here instead.
  const call = st.match(CALL);
  const arity = call ? LIST_TYPES.get(call[4])?.length : undefined;
  if (call && arity) {
    const a = splitArgs(call[5]);
    if (a.length > arity && !(call[4] === "CheckItem" && a.length === 5)) st = `${call[1]}${call[2]}${call[3]}${call[4]}(${a.slice(0, arity).join(", ")})`;
  }
  // CheckItem(label, page, detail, page, quote): the page written twice pushes the quote out of place and
  // a number into the group; keep label, page and the quote (the item has no detail slot).
  const c = st.match(CHECK_ITEM);
  const ca = c ? splitArgs(c[2]) : [];
  if (c && ca.length === 5 && /^\d+$/.test(ca[1]) && ca[3] === ca[1] && ca[4].startsWith('"'))
    return { statement: `${c[1]}${[ca[0], ca[1], ca[4]].join(", ")})`, uncited: false, uncitedMax: false };
  const m = st.match(FIELD);
  if (!m) return { statement: st, uncited: false, uncitedMax: false };
  const args = splitArgs(m[2]);
  const kind = args[2]?.replace(/"/g, "");
  // options must be a list of strings: anything else in that slot (a number, a string) is dropped
  const badOptions = args.length > 3 && !isNull(args[3]) && !/^\[[\s\S]*\]$/.test(args[3].trim());
  if (badOptions) args[3] = "null";
  const cited = !isNull(args[6]) || !isNull(args[7]);
  // A cap with no page and quote can't be checked against the document: drop the cap, keep the field.
  const uncitedMax = !cited && !isNull(args[4]);
  if (uncitedMax) args[4] = "null";
  const plain = kind === "text" || kind === "date" || (kind === "number" && isNull(args[4]));
  if (cited && plain) {
    args[6] = "null";
    args[7] = "null";
  } else if (!uncitedMax && !badOptions) return { statement: st, uncited: false, uncitedMax: false };
  while (args.length > 3 && isNull(args[args.length - 1])) args.pop();
  return { statement: `${m[1]}${args.join(", ")})`, uncited: cited && plain, uncitedMax };
}

// ── Edits: new items the model wrote but forgot to list in their parent ──

export const HEAD = /^\s*(\$?[A-Za-z_]\w*)\s*=\s*([A-Z]\w*)?/;
export const stripStrings = (st: string) => st.replace(/"(?:[^"\\]|\\.)*"/g, '""');
const REF_LIST = /\[\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*\]/g;

/**
 * An edit patch sometimes defines a new item (a Rule, a Problem, a FormRule) without adding it to
 * any list, so it would never show. Append it to the list that holds items of the same kind: the only
 * one, else the one whose owner the patch rewrote, else the one whose items share the most words with
 * it. Returns the rewritten parents.
 */
export function adoptNewItems(current: string[], patch: string[], only?: Set<string>): { parents: string[]; adopted: string[] } {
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
    if (had.has(name) || name === "root" || name.startsWith("$") || !type || (only && !only.has(type)) || referenced().has(name)) continue;
    let owners = [...stmts].filter(
      ([owner, st]) =>
        owner !== name &&
        accepts(typeOf.get(owner), type) &&
        [...stripStrings(st).matchAll(REF_LIST)].some((l) => l[1].split(/\s*,\s*/).some((x) => x !== name && typeOf.get(x) === type)),
    );
    // An edit's new tool of a kind the app doesn't have yet (a first FormWizard): any list that can hold it, i.e. a tab.
    const anyKind = !only && !owners.length;
    if (anyKind) owners = [...stmts].filter(([owner]) => owner !== name && owner !== "root" && !!LIST_TYPES.get(typeOf.get(owner) ?? "")?.some((slot) => slot?.has(type)));
    // Several candidate lists: in an edit, one the patch itself rewrote wins; then the one whose items share the most words.
    const touched = only ? [] : owners.filter(([o]) => patched.has(o) || changed.has(o));
    const pick = owners.length === 1 ? owners[0] : touched.length === 1 ? touched[0] : mostSimilar(name, anyKind ? null : type, owners, stmts, typeOf);
    if (!pick) continue;
    const [owner, st] = pick;
    // Never add a second copy of an item the list already has (same first argument).
    const label = firstString(stmts.get(name) ?? "");
    const listed = [...stripStrings(st).matchAll(REF_LIST)].flatMap((l) => l[1].split(/\s*,\s*/));
    if (label && listed.some((x) => typeOf.get(x) === type && firstString(stmts.get(x) ?? "") === label)) continue;
    let done = false;
    const next = st.replace(REF_LIST, (whole, list: string) => {
      if (done || !list.split(/\s*,\s*/).some((x) => (anyKind ? accepts(typeOf.get(owner), typeOf.get(x) ?? "") : typeOf.get(x) === type))) return whole;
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

/** Can some list argument of this component hold that type? (Unknown owners are allowed.) */
const accepts = (owner: string | undefined, type: string) => !owner || !LIST_TYPES.has(owner) || LIST_TYPES.get(owner)!.some((slot) => slot?.has(type));

const firstString = (st: string) => st.match(/"((?:[^"\\]|\\.)*)"/)?.[1]?.toLowerCase().trim() ?? "";

/** Kinds a new app may leave unlisted by mistake and that are safe to append to their list. */
export const NEW_APP_ADOPT = new Set(["FormRule", "Rule", "Code", "CheckItem", "Problem", "Question", "Outcome"]);

const words = (st: string) =>
  new Set(
    [...st.matchAll(/"((?:[^"\\]|\\.)*)"/g)]
      .flatMap((m) => m[1].toLowerCase().split(/[^a-z0-9]+/))
      .filter((w) => w.length > 3)
      // a crude stem, so "descale" and "descaling" meet
      .map((w) => w.slice(0, 5)),
  );

/** The candidate list whose items of the same type share the most words with the new item. */
function mostSimilar(name: string, type: string | null, owners: [string, string][], stmts: Map<string, string>, typeOf: Map<string, string>): [string, string] | undefined {
  // the new item and, for a new tool, the items it lists
  const own = stmts.get(name) ?? "";
  const kids = [...stripStrings(own).matchAll(REF_LIST)].flatMap((l) => l[1].split(/\s*,\s*/));
  const mine = words([own, ...kids.map((x) => stmts.get(x) ?? "")].join("\n"));
  let best: [string, string] | undefined;
  let bestScore = 0;
  for (const [owner, st] of owners) {
    const items = [...stripStrings(st).matchAll(REF_LIST)].flatMap((l) => l[1].split(/\s*,\s*/)).filter((x) => x !== name && (type === null || typeOf.get(x) === type));
    const theirs = words([st, ...items.map((x) => stmts.get(x) ?? "")].join("\n"));
    let shared = 0;
    for (const w of mine) if (theirs.has(w)) shared++;
    const score = shared / Math.sqrt(1 + theirs.size);
    if (score > bestScore) [best, bestScore] = [[owner, st], score];
  }
  return best ?? owners[0];
}

// ── New apps: the plan ──

const COMMENT = /^[ \t]*(?:#|\/\/)(.*)$/;

/** Split the model's # plan lines (any comment line) from the program. Comments never render anyway. */
export function splitPlan(program: string): { plan: string[]; code: string } {
  const plan: string[] = [];
  const code = program
    .split("\n")
    .filter((line) => {
      const m = line.match(COMMENT);
      if (m && m[1].trim()) plan.push(m[1].trim());
      return !m;
    })
    .join("\n");
  return { plan, code };
}

// ── New apps: names reused for a different kind of item ──

/** For each component: per positional argument, the component types its list may hold (null if not a list of components). */
export const LIST_TYPES: Map<string, (Set<string> | null)[]> = (() => {
  const out = new Map<string, (Set<string> | null)[]>();
  for (const c of Object.values((librarySpec as { components: Record<string, { signature: string }> }).components)) {
    const m = c.signature.match(/^(\w+)\((.*)\)$/);
    if (!m) continue;
    out.set(
      m[1],
      splitArgs(m[2]).map((arg) => {
        const t = arg.replace(/^\w+\??:\s*/, "");
        const list = t.match(/^\(?([A-Z][\w | ]*?)\)?\[\]$/);
        return list ? new Set(list[1].split("|").map((x) => x.trim())) : null;
      }),
    );
  }
  return out;
})();

/** Positional parameter names per component, from the library's signatures. */
export const PARAMS: Map<string, string[]> = (() => {
  const out = new Map<string, string[]>();
  for (const c of Object.values((librarySpec as { components: Record<string, { signature: string }> }).components)) {
    const m = c.signature.match(/^(\w+)\((.*)\)$/);
    if (m) out.set(m[1], splitArgs(m[2]).map((a) => a.replace(/\??:.*$/, "").trim()));
  }
  return out;
})();
export const paramIndex = (type: string, prop: string) => PARAMS.get(type)?.indexOf(prop) ?? -1;

/** Each page argument and the quote argument after it ("page"/"quote", "showPage"/"showQuote", ...), as positions. */
export const PAGE_QUOTE: Map<string, [number, number][]> = (() => {
  const out = new Map<string, [number, number][]>();
  for (const [type, ps] of PARAMS) {
    const pairs: [number, number][] = [];
    ps.forEach((p, i) => {
      if (/page$/i.test(p) && /quote$/i.test(ps[i + 1] ?? "")) pairs.push([i, i + 1]);
    });
    if (pairs.length) out.set(type, pairs);
  }
  return out;
})();

/** Kinds a second list may legitimately name again (the prompt asks for one input per Calculator, but sharing works). */
const SHAREABLE = new Set(["NumberInput", "SelectInput", "Section", "StepWizard", "TroubleshootTree", "Checklist", "CodeLookup", "RuleLookup", "Calculator", "FormWizard", "TurnTracker", "Interview", "Quiz", "BettingTracker", "Table", "Callout", "Text", "PageChip", "DocReader", "DocSearch"]);

/** List items (as opposed to tools and tabs): a second definition in one edit is a second item. */
const ITEM_KINDS = new Set(["Problem", "Cause", "Step", "CheckItem", "Code", "Rule", "Option", "NumberInput", "SelectInput", "Field", "FormRule", "Phase", "Ask", "Outcome", "Question", "BetRound"]);

export const listRefs = (arg: string | undefined) => arg?.match(/^\[\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*\]$/)?.[1].split(/\s*,\s*/) ?? [];

export const CALL = /^(\s*)(\$?[A-Za-z_]\w*)(\s*=\s*)([A-Z]\w*)\(([\s\S]*)\)\s*$/;

/**
 * Watches a new app's statements in order. The prompt asks for unique names, but the model sometimes
 * names two kinds of items alike (Causes c1..c8, then CheckItems c1..c13). Written top-down, the
 * second Checklist lists c1 while c1 is still a Cause: that reference, and the next c1 definition,
 * get a fresh name (c1_2). The same goes for an item (an Option, a Step) that a second list names
 * after it was defined for the first one: written top-down, that list is announcing new items.
 */
export class NameGuard {
  private types = new Map<string, string>();
  /** the statement whose list first named each item */
  private owner = new Map<string, string>();
  private pending = new Map<string, string>();
  /** input statement -> the formula of the one-input Calculator that lists it, when that formula is a bare name */
  private lookupFormula = new Map<string, string>();
  /** Checklists seen so far (title and items), to merge a same-named one written again */
  private checklists = new Map<string, { title: string; items: string[] }>();
  /** CheckItem -> the group heading its Checklist carried by mistake */
  private groupFor = new Map<string, string>();
  renamed: string[] = [];
  rewired: string[] = [];
  /** Checklists written again under the same name and title, merged into one list */
  merged: string[] = [];
  /** CheckItems that got the group heading their Checklist carried */
  regrouped: string[] = [];

  /** edit mode: names of the current app, and new names given to patch statements that clashed with them */
  private edit: boolean;
  private clashed = new Map<string, string>();
  private patchDefined = new Set<string>();

  /** For an edit, pass the current app's statements: a patch statement that reuses an existing name for another kind of item gets a fresh name. */
  constructor(current?: string[]) {
    this.edit = !!current;
    for (const st of current ?? []) {
      const m = st.match(HEAD);
      if (m?.[2]) this.types.set(m[1], m[2]);
    }
  }

  private fresh(name: string): string {
    for (let k = 2; ; k++) {
      const n = `${name}_${k}`;
      if (!this.types.has(n) && ![...this.pending.values()].includes(n)) return n;
    }
  }

  check(st: string): string {
    const m = st.match(CALL);
    if (!m) return st;
    let [, pad, name, eq, type, body] = m;
    const next = this.pending.get(name);
    if (next && this.types.has(name)) {
      this.pending.delete(name);
      name = next;
    } else if (this.edit && ((this.types.has(name) && this.types.get(name) !== type) || (this.patchDefined.has(name) && ITEM_KINDS.has(type)))) {
      // An edit's new item under a name the app already uses for another kind (a Field "f1" over a Step
      // "f1"), or a name the patch already defined (fr9 three times): it is a new statement.
      const n = this.fresh(name);
      this.clashed.set(name, n);
      this.renamed.push(name);
      name = n;
    }
    this.patchDefined.add(name);
    const slots = LIST_TYPES.get(type);
    if (slots) {
      const args = splitArgs(body);
      let changed = false;
      args.forEach((arg, i) => {
        const allowed = slots[i];
        const list = arg.match(/^\[\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*\]$/);
        if (!allowed || !list) return;
        const refs = list[1].split(/\s*,\s*/).map((ref) => {
          const t = this.types.get(ref);
          const first = this.edit ? undefined : this.owner.get(ref);
          if (!first && !this.edit) this.owner.set(ref, name);
          // Fine: not defined yet, or the right kind and listed by this parent only (or a shareable input).
          if (!t || (allowed.has(t) && (!first || first === name || SHAREABLE.has(t)))) return ref;
          const moved = this.clashed.get(ref);
          if (moved && allowed.has(this.types.get(moved) ?? "")) {
            changed = true;
            return moved;
          }
          const n = this.pending.get(ref) ?? this.fresh(ref);
          this.pending.set(ref, n);
          this.renamed.push(ref);
          changed = true;
          return n;
        });
        args[i] = `[${refs.join(", ")}]`;
      });
      if (changed) body = args.join(", ");
    }
    if (type === "Checklist") {
      // Seen once: one "Setup for your player count" Checklist per count, each with the count where the
      // done binding goes ("2 players") and ungrouped items. That string is the items' group, and the
      // same-named, same-titled Checklists are one list.
      const a = splitArgs(body);
      const items = listRefs(a[1]);
      if (a[2] && /^"[^"]*\?"$/.test(a[2].trim()) && a.length === 3) {
        // the picker question written in the done slot: Checklist(title, items, null, "How many players?")
        a.splice(2, 1, "null", a[2]);
      } else if (a[2] && a[2].startsWith('"')) {
        for (const ref of items) this.groupFor.set(ref, a[2]);
        a.length = 2;
      }
      const prev = this.checklists.get(name);
      if (prev && prev.title === a[0]) {
        prev.items = [...prev.items, ...items.filter((x) => !prev.items.includes(x))];
        a[1] = `[${prev.items.join(", ")}]`;
        this.merged.push(name);
      } else this.checklists.set(name, { title: a[0] ?? "", items });
      body = a.join(", ");
    }
    if (type === "CheckItem" && this.groupFor.has(name)) {
      const a = splitArgs(body);
      if (a.length < 4 || isNull(a[3])) {
        a[3] = this.groupFor.get(name)!;
        body = a.join(", ");
        this.regrouped.push(name);
      }
      this.groupFor.delete(name);
    }
    if (type === "Calculator") {
      const a = splitArgs(body);
      const inputs = a[1]?.match(/^\[\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*\]$/)?.[1].split(/\s*,\s*/) ?? [];
      const formula = a[2]?.match(/^"((?:[^"\\]|\\.)*)"$/)?.[1].replace(/\\"/g, '"') ?? "";
      const vars = formulaVars(formula);
      // A one-input lookup whose formula is a single name, or a formula that reads an input by its statement name.
      if (inputs.length === 1 && vars.length === 1 && /^\s*[A-Za-z_]\w*\s*$/.test(formula)) this.lookupFormula.set(inputs[0], vars[0]);
      else for (const ref of inputs) if (vars.includes(ref)) this.lookupFormula.set(ref, ref);
    }
    if ((type === "SelectInput" || type === "NumberInput") && this.lookupFormula.has(name)) {
      const want = this.lookupFormula.get(name)!;
      const a = splitArgs(body);
      if (a[0] && a[0] !== `"${want}"`) {
        a[0] = `"${want}"`;
        body = a.join(", ");
        this.rewired.push(name);
      }
      this.lookupFormula.delete(name);
    }
    const same = name === m[2] && body === m[5];
    this.types.set(name, type);
    return same ? st : `${pad}${name}${eq}${type}(${body})`;
  }
}

// ── New apps: names listed but never written ──

/**
 * At the end of a new app: lists that name statements the model never wrote (a Section listing
 * "capRule" when the rules were written as fr1..fr7), or a kind the list can't show (a Section inside
 * a Section). They render nothing (or render twice) and make the app retry; the owners are sent again
 * without them. Returns the rewritten statements and the names dropped.
 */
export function dropDangling(sent: string[]): { parents: string[]; dropped: string[] } {
  const latest = new Map<string, string>();
  const types = new Map<string, string>();
  for (const st of sent) {
    const m = st.match(HEAD);
    if (!m) continue;
    latest.set(m[1], st);
    if (m[2]) types.set(m[1], m[2]);
  }
  const parents: string[] = [];
  const dropped: string[] = [];
  for (const [name, st] of latest) {
    const m = st.match(CALL);
    const slots = m && LIST_TYPES.get(m[4]);
    if (!m || !slots) continue;
    const args = splitArgs(m[5]);
    let changed = false;
    args.forEach((arg, i) => {
      const allowed = slots[i];
      const names = allowed ? listRefs(arg) : [];
      // keep names that exist and are of a kind this list can show
      const kept = names.filter((x) => types.has(x) && allowed!.has(types.get(x)!));
      if (!names.length || kept.length === names.length || !kept.length) return;
      dropped.push(...names.filter((x) => !kept.includes(x)));
      args[i] = `[${kept.join(", ")}]`;
      changed = true;
    });
    if (changed) parents.push(`${m[1]}${name}${m[3]}${m[4]}(${args.join(", ")})`);
  }
  return { parents, dropped };
}

// ── Edits: keep what the user didn't ask to change ──

const STATEFUL = new Set(["Checklist", "StepWizard", "Calculator", "FormWizard", "TurnTracker", "TroubleshootTree", "Interview", "Quiz", "BettingTracker"]);
const REMOVAL = /\b(remove|delete|drop|hide|get rid|without|replace|merge|move|only|fewer|less)\b/i;
const RENAME = /\b(rename|retitle|title|call it|name it)\b/i;

/**
 * An edit rewrites a tab or root. Tools it leaves out of the rewritten list are put back where they
 * were (unless the request asks to remove, replace or move something), and a stateful tool keeps its
 * title (ticks, steps and inputs are saved under it) unless the request asks to rename. Returns the
 * statement and what was kept.
 */
export function keepExisting(current: Map<string, string>, st: string, request: string): { statement: string; kept: string[] } {
  const m = st.match(CALL);
  if (!m) return { statement: st, kept: [] };
  const [, pad, name, eq, type, body] = m;
  const old = current.get(name)?.match(CALL);
  if (!old || old[4] !== type) return { statement: st, kept: [] };
  const args = splitArgs(body);
  const before = splitArgs(old[5]);
  const kept: string[] = [];
  const slot = type === "Section" ? 1 : type === "ManualApp" ? 3 : -1;
  if (slot >= 0 && !REMOVAL.test(request)) {
    const was = listRefs(before[slot]);
    const now = listRefs(args[slot]);
    if (now.length || !args[slot]) {
      const missing = was.filter((x) => !now.includes(x));
      if (missing.length) {
        const merged = [...now];
        for (const x of missing) {
          const i = was.indexOf(x);
          const after = was.slice(0, i).reverse().find((y) => merged.includes(y));
          merged.splice(after ? merged.indexOf(after) + 1 : 0, 0, x);
        }
        args[slot] = `[${merged.join(", ")}]`;
        kept.push(...missing);
      }
    }
  }
  if (STATEFUL.has(type) && before[0] && args[0] && args[0] !== before[0] && !RENAME.test(request)) {
    args[0] = before[0];
    kept.push(`${name} title`);
  }
  return kept.length ? { statement: `${pad}${name}${eq}${type}(${args.join(", ")})`, kept } : { statement: st, kept };
}

// ── New apps: a tab that lists a tool's items directly ──

/** The tool that holds each kind of item, when a tab lists the items themselves. */
const ITEM_TOOL: Record<string, string> = {
  Rule: "RuleLookup",
  CheckItem: "Checklist",
  Step: "StepWizard",
  Code: "CodeLookup",
  Question: "Quiz",
  Problem: "TroubleshootTree",
  Phase: "TurnTracker",
  BetRound: "BettingTracker",
  Field: "FormWizard",
  Ask: "Interview",
};

/**
 * A tab written as `rules = Section("Rules", [r1, r2, …])` with Rules (not a RuleLookup) in it renders
 * nothing: a Section holds tools, not items. When the first such item arrives, the names the tab lists
 * that aren't written yet become one tool of the right kind (`rules_rulelookup = RuleLookup("Rules",
 * [r1, r2, …])`) and the tab is sent again holding the tool. Items are written after their tab, so this
 * happens while the app streams and the tab can be used as soon as its first items are in. A name that
 * then turns out to be something else (a note after the rules) is moved back out of the tool.
 */
export class LooseItems {
  private tabs = new Map<string, { title: string; kids: string[]; st: string }>();
  private types = new Map<string, string>();
  private made = new Map<string, { tab: string; tool: string; type: string; items: string[] }>();
  private defined = new Set<string>();
  fixed: string[] = [];

  private tool(name: string, m: { tool: string; items: string[] }, title: string): string {
    return `${name} = ${m.tool}(${title}, [${m.items.join(", ")}]${m.tool === "Interview" ? ", []" : ""})`;
  }

  private tab(name: string, kids: string[]): string {
    const t = this.tabs.get(name)!;
    const st = t.st.replace(/\[[^\]]*\]/, `[${kids.join(", ")}]`);
    this.tabs.set(name, { ...t, kids, st });
    return st;
  }

  /** The statements to send for `st`: itself, and when it is a tab's loose item, the new tool and the tab again. */
  take(st: string): string[] {
    const m = st.match(CALL);
    if (!m) return [st];
    const [, , name, , type, body] = m;
    this.types.set(name, type);
    if (type === "Section") {
      const args = splitArgs(body);
      this.tabs.set(name, { title: args[0]?.trim() ?? '""', kids: listRefs(args[1]?.trim()), st });
      return [st];
    }
    // the same name written again as another item of the same kind (`personal = Ask("lastName", …)`, then
    // `personal = Ask("firstName", …)`: the model named each box by its step): a new name, next to it in the tool
    for (const [toolName, g] of this.made) {
      if (!g.items.includes(name) || type !== g.type || !this.defined.has(name)) continue;
      let k = 2;
      while (this.types.has(`${name}_${k}`)) k++;
      const fresh = `${name}_${k}`;
      this.types.set(fresh, type);
      const last = g.items.reduce((at, x, i) => (x === name || x.startsWith(`${name}_`) ? i : at), -1);
      g.items.splice(last + 1, 0, fresh);
      this.fixed.push(`${name} written again: ${fresh}`);
      return [this.tool(toolName, g, this.tabs.get(g.tab)!.title), st.replace(/^(\s*)[A-Za-z_]\w*/, `$1${fresh}`)];
    }
    if (ITEM_TOOL[type]) this.defined.add(name);
    // a name put in a made tool that is not one of its items: back into the tab, after the tool
    for (const [toolName, g] of this.made) {
      if (!g.items.includes(name) || type === g.type) continue;
      g.items = g.items.filter((k) => k !== name);
      const kids = this.tabs.get(g.tab)!.kids;
      const at = kids.indexOf(toolName);
      return [this.tool(toolName, g, this.tabs.get(g.tab)!.title), this.tab(g.tab, [...kids.slice(0, at + 1), name, ...kids.slice(at + 1)]), st];
    }
    const tool = ITEM_TOOL[type];
    if (!tool) return [st];
    for (const [tab, t] of this.tabs) {
      if (!t.kids.includes(name)) continue;
      const items = t.kids.filter((k) => this.types.get(k) === type || !this.types.has(k));
      const toolName = `${tab}_${tool.toLowerCase()}`;
      const g = { tab, tool, type, items };
      this.made.set(toolName, g);
      this.types.set(toolName, tool);
      const kids = t.kids.flatMap((k) => (k === items[0] ? [toolName] : items.includes(k) ? [] : [k]));
      this.fixed.push(`${tab}: ${type} item(s) listed in the tab -> ${toolName} = ${tool}`);
      return [this.tool(toolName, g, t.title), this.tab(tab, kids), st];
    }
    return [st];
  }
}
