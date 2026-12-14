// The ready-made apps' Interview check, shared by prebuild.mts and real-pdfs.mts: made-up answers
// (no real person) and the Interview answered in order as the app runs it (Interview.tsx).
import type { ElementNode } from "@openuidev/lang-core";
import { tryEvaluate, type Value } from "../src/lib/expr";
import type { FillLine } from "../src/lib/fill";

export type Example = { yes?: RegExp[]; no?: RegExp[]; numbers?: [RegExp, number][]; pick?: [RegExp, RegExp][]; text?: [RegExp, string][] };

const vn = (v: unknown) => String(v ?? "").replace(/[^\w]/g, "_");
const isNode = (v: unknown): v is ElementNode => !!v && typeof v === "object" && (v as ElementNode).type === "element";
const kids = (v: unknown): ElementNode[] => (Array.isArray(v) ? v.filter(isNode) : []);

const TEXT_EXAMPLES: [RegExp, string][] = [
  [/e-?mail/i, "jane@example.com"],
  [/post ?code|zip/i, "EX1 2PL"],
  [/registration|number plate/i, "EX12 ABC"],
  [/penalty charge number|\bpcn\b/i, "ABC 1234567 D E"],
  [/case reference|receipt reference|reference number/i, "EX-2026-0001"],
  [/signer'?s? title|signatory title|job title|position|their title|title of/i, "Director"],
  [/\btitle\b/i, "Ms"],
  [/first name/i, "Jane"],
  [/last name|surname/i, "Example"],
  [/sign(er|ed by|atory|s for)|print name|full name|person signing|respondent.?s name|your name/i, "Jane Example"],
  [/notice address/i, "legal@example.com"],
  [/provider/i, "Example Cloud Ltd"],
  [/customer/i, "Example Customer Inc."],
  [/company name/i, "Example Ltd"],
  [/second line/i, "Flat 2"],
  [/address|first line|street/i, "1 Example Street"],
  [/town|city/i, "Exampletown"],
  [/county/i, "Exampleshire"],
  [/country/i, "United Kingdom"],
  [/governing law|law of|laws of|which (state|law)/i, "Delaware"],
  [/courts?/i, "Wilmington, Delaware"],
  [/subscription period|length of|term of/i, "12 months"],
  [/payment period|pay (each|the|an)? ?invoice|days to pay/i, "30 days from Customer’s receipt of invoice"],
  [/invoice period|how (often|frequently)/i, "Annually"],
  [/fees?|price/i, "$12,000 per year"],
  [/whom|paid to/i, "Example Council"],
  [/cloud service|description|product|service/i, "Example Analytics, Business plan"],
  [/name/i, "Jane Example"],
];

/** A made-up answer for one question: the example's rules first, then a plain example for its kind. */
export function exampleAnswer(a: ElementNode, ex: Example): Value | undefined {
  const q = `${a.props.question} ${a.props.name}`;
  const kind = String(a.props.kind ?? "");
  if (kind === "yesno") return ex.no?.some((re) => re.test(q)) ? false : ex.yes?.some((re) => re.test(q)) ? true : false;
  if (kind === "number") return ex.numbers?.find(([re]) => re.test(q))?.[1] ?? 0;
  if (kind === "select") {
    const opts = (a.props.options as string[]) ?? [];
    for (const [re, want] of ex.pick ?? []) if (re.test(q)) return opts.find((o) => want.test(o)) ?? opts[0];
    return opts[0];
  }
  if (kind === "date") return "2026-11-20";
  if (kind === "text") return TEXT_EXAMPLES.find(([re]) => re.test(q))?.[1] ?? "Example";
  return undefined;
}

/** The Interview answered in order (a question is answered only when it applies), as the app runs it. */
export function runInterview(iv: ElementNode, answer: (a: ElementNode) => Value | undefined) {
  const asks = kids(iv.props.questions);
  const outs = kids(iv.props.results);
  const values = new Map<ElementNode, Value>();
  const vars = () => {
    const v: Record<string, Value> = {};
    for (const a of asks) {
      const kind = String(a.props.kind ?? "");
      const raw = values.get(a);
      const val: Value = raw ?? (kind === "number" ? 0 : kind === "yesno" ? false : "");
      v[vn(a.props.name)] = val;
      if (a.statementId && !(a.statementId in v)) v[a.statementId] = val;
    }
    return v;
  };
  const applies = (c: unknown, v: Record<string, Value>) => !String(c ?? "").trim() || tryEvaluate(String(c), v).value === true;
  for (const a of asks) if (applies(a.props.showIf, vars())) {
    const x = answer(a);
    if (x !== undefined) values.set(a, x);
  }
  const v = vars();
  const shown = asks.filter((a) => applies(a.props.showIf, v));
  const lv = { ...v };
  for (const o of outs) if (o.statementId && !(o.statementId in lv)) {
    const x = tryEvaluate(String(o.props.formula ?? ""), lv).value;
    if (x != null) lv[o.statementId] = x;
  }
  // as the app does (Interview.tsx): a line that only copies a choice ticks that choice's box, once
  const kept = outs.filter((o) => applies(o.props.showIf, lv));
  const selectOf = (o: ElementNode) => shown.find((a) => a.props.kind === "select" && (vn(a.props.name) === String(o.props.formula ?? "").trim() || a.statementId === String(o.props.formula ?? "").trim()));
  const copied = new Set(kept.map(selectOf).filter(Boolean));
  const lines: FillLine[] = [
    ...kept.map((o) => ({ label: String(o.props.label ?? ""), value: tryEvaluate(String(o.props.formula ?? ""), lv).value, page: typeof o.props.page === "number" ? o.props.page : null, quote: String(o.props.quote ?? ""), field: o.props.field ? String(o.props.field) : undefined, ...(selectOf(o) ? { choice: true } : {}) })),
    ...shown.filter((a) => a.props.kind === "select" && values.get(a) && !copied.has(a)).map((a) => ({ label: String(a.props.question ?? ""), value: values.get(a) as Value, choice: true })),
  ];
  return { shown, lines };
}

