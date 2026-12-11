// A tiny, safe expression evaluator for Calculator formulas and FormWizard rules.
// No eval(): a hand-written tokenizer and recursive-descent parser over a fixed grammar.
//   numbers, "strings", variable names, + - * / %, == != < <= > >=, && || !, a ? b : c, ( )
//   functions: min, max, round(x, digits?), ceil, floor, abs

export type Value = number | string | boolean;
type Tok = { t: "num"; v: number } | { t: "str"; v: string } | { t: "id"; v: string } | { t: "op"; v: string };

const OPS = ["==", "!=", "<=", ">=", "&&", "||", "+", "-", "*", "/", "%", "<", ">", "!", "?", ":", "(", ")", ","];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      const m = src.slice(i).match(/^(\d+\.?\d*|\.\d+)/);
      if (!m) throw new Error(`bad number at ${i}`);
      out.push({ t: "num", v: Number(m[1]) });
      i += m[1].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = "";
      while (j < src.length && src[j] !== c) {
        if (src[j] === "\\" && j + 1 < src.length) j++;
        s += src[j++];
      }
      if (j >= src.length) throw new Error("unclosed string");
      out.push({ t: "str", v: s });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const m = src.slice(i).match(/^[A-Za-z_$][\w$]*/)!;
      out.push({ t: "id", v: m[0] });
      i += m[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new Error(`unexpected "${c}"`);
    out.push({ t: "op", v: op });
    i += op.length;
  }
  return out;
}

const num = (v: Value): number => {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  const n = Number(v);
  if (Number.isNaN(n)) throw new Error(`"${v}" is not a number`);
  return n;
};
const truthy = (v: Value) => (typeof v === "string" ? v.length > 0 : Boolean(v));

const FUNCS: Record<string, (args: Value[]) => Value> = {
  min: (a) => Math.min(...a.map(num)),
  max: (a) => Math.max(...a.map(num)),
  round: (a) => {
    const d = a.length > 1 ? num(a[1]) : 0;
    const f = 10 ** d;
    return Math.round(num(a[0]) * f) / f;
  },
  ceil: (a) => Math.ceil(num(a[0])),
  floor: (a) => Math.floor(num(a[0])),
  abs: (a) => Math.abs(num(a[0])),
};

export function evaluate(src: string, vars: Record<string, Value | null | undefined>): Value {
  const toks = tokenize(src);
  let p = 0;
  const peek = (v?: string) => {
    const t = toks[p];
    return t && t.t === "op" && (v === undefined || t.v === v) ? t : null;
  };
  const eat = (v: string) => {
    if (!peek(v)) throw new Error(`expected "${v}"`);
    p++;
  };

  const ternary = (): Value => {
    const c = or();
    if (peek("?")) {
      p++;
      const a = ternary();
      eat(":");
      const b = ternary();
      return truthy(c) ? a : b;
    }
    return c;
  };
  const or = (): Value => {
    let l = and();
    while (peek("||")) {
      p++;
      const r = and();
      l = truthy(l) || truthy(r);
    }
    return l;
  };
  const and = (): Value => {
    let l = cmp();
    while (peek("&&")) {
      p++;
      const r = cmp();
      l = truthy(l) && truthy(r);
    }
    return l;
  };
  const cmp = (): Value => {
    const l = add();
    const t = peek();
    if (t && ["==", "!=", "<", "<=", ">", ">="].includes(t.v)) {
      p++;
      const r = add();
      if (t.v === "==") return typeof l === "string" || typeof r === "string" ? String(l) === String(r) : num(l) === num(r);
      if (t.v === "!=") return typeof l === "string" || typeof r === "string" ? String(l) !== String(r) : num(l) !== num(r);
      const a = num(l);
      const b = num(r);
      return t.v === "<" ? a < b : t.v === "<=" ? a <= b : t.v === ">" ? a > b : a >= b;
    }
    return l;
  };
  const add = (): Value => {
    let l = mul();
    for (let t = peek(); t && (t.v === "+" || t.v === "-"); t = peek()) {
      p++;
      const r = mul();
      l = t.v === "+" ? (typeof l === "string" || typeof r === "string" ? `${l}${r}` : num(l) + num(r)) : num(l) - num(r);
    }
    return l;
  };
  const mul = (): Value => {
    let l = unary();
    for (let t = peek(); t && (t.v === "*" || t.v === "/" || t.v === "%"); t = peek()) {
      p++;
      const r = num(unary());
      const a = num(l);
      if ((t.v === "/" || t.v === "%") && r === 0) throw new Error("division by zero");
      l = t.v === "*" ? a * r : t.v === "/" ? a / r : a % r;
    }
    return l;
  };
  const unary = (): Value => {
    if (peek("-")) {
      p++;
      return -num(unary());
    }
    if (peek("!")) {
      p++;
      return !truthy(unary());
    }
    return primary();
  };
  const primary = (): Value => {
    const t = toks[p];
    if (!t) throw new Error("unexpected end");
    if (t.t === "num" || t.t === "str") {
      p++;
      return t.v;
    }
    if (t.t === "id") {
      p++;
      if (peek("(")) {
        p++;
        const fn = FUNCS[t.v.toLowerCase()];
        if (!fn) throw new Error(`unknown function ${t.v}`);
        const args: Value[] = [];
        if (!peek(")")) {
          args.push(ternary());
          while (peek(",")) {
            p++;
            args.push(ternary());
          }
        }
        eat(")");
        return fn(args);
      }
      if (t.v === "true" || t.v === "false") return t.v === "true";
      const name = t.v.replace(/^\$/, "");
      const v = vars[name] ?? vars[t.v];
      if (v === undefined || v === null || v === "") throw new Error(`needs a value for ${name}`);
      return v;
    }
    if (t.v === "(") {
      p++;
      const v = ternary();
      eat(")");
      return v;
    }
    throw new Error(`unexpected "${t.v}"`);
  };

  const v = ternary();
  if (p < toks.length) throw new Error(`unexpected "${(toks[p] as { v: unknown }).v}"`);
  return v;
}

/** Evaluate, returning an error message instead of throwing. */
export function tryEvaluate(src: string, vars: Record<string, Value | null | undefined>): { value: Value | null; error: string | null } {
  try {
    const value = evaluate(src, vars);
    if (typeof value === "number" && !Number.isFinite(value)) return { value: null, error: "the result is not a number" };
    return { value, error: null };
  } catch (e) {
    return { value: null, error: (e as Error).message };
  }
}

/** Variable names a formula reads (for showing which inputs matter). */
export function formulaVars(src: string): string[] {
  try {
    const toks = tokenize(src);
    return [...new Set(toks.filter((t, i) => t.t === "id" && !(toks[i + 1]?.t === "op" && (toks[i + 1] as { v: string }).v === "(")).map((t) => String(t.v)))];
  } catch {
    return [];
  }
}

/** Numeric constants a formula contains. */
export function formulaNumbers(src: string): number[] {
  try {
    return [...new Set(tokenize(src).filter((t) => t.t === "num").map((t) => Number(t.v)))];
  } catch {
    return [];
  }
}

const NUMBER_WORDS: Record<number, RegExp> = {
  2: /\b(two|twice|double)\b/i,
  3: /\b(three|three times|triple)\b/i,
  4: /\bfour\b/i,
  5: /\bfive\b/i,
  10: /\bten\b/i,
  12: /\btwelve\b/i,
};

/** Is the number printed on the page (as digits, "1,500" for 1500, or as a word: "double" for 2, "ten times" for 10)? */
export function printedOn(n: number, pageText: string): boolean {
  if (n === 0) return true; // a fallback (": 0"), never a fact from the page
  return new RegExp(`(^|[^\\d.])${String(n).replace(".", "\\.")}(?![\\d])`).test(pageText.replace(/,(?=\d{3})/g, "")) || !!NUMBER_WORDS[n]?.test(pageText);
}
