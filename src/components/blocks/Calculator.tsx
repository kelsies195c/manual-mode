"use client";
// Calculator: inputs plus one rule quoted from the document, computed with the safe evaluator.
// Inputs on the left, the result set large on the right, the rule and its page underneath. The quote
// under the result always belongs to that result: the picked choice's own row when it has one, the
// calculator's rule when that rule holds the result's numbers, otherwise a link to the table's page.

import { useId } from "react";
import { useCite, useDoc } from "@/lib/doc-context";
import { formulaNumbers, formulaVars, tryEvaluate, type Value } from "@/lib/expr";
import { keyOf, keysOf, usePersisted } from "@/lib/persist";
import { numOr, subs, text } from "@/lib/sub";
import { useChrome, useEnter } from "@/lib/app-chrome";
import { amountParts, devNote, unitLeads } from "@/lib/format";
import { useEffect } from "react";
import { Icon } from "../Icon";
import { CiteLine, RegisterCites } from "./Cite";

interface InputP {
  name?: unknown;
  label?: unknown;
  unit?: unknown;
  min?: unknown;
  max?: unknown;
  initial?: unknown;
  options?: unknown;
}
interface OptionP {
  label?: unknown;
  value?: unknown;
  page?: unknown;
  quote?: unknown;
}

const varName = (v: unknown) => text(v).replace(/[^\w]/g, "_");

/** The numbers a result shows ("Every 150 brews or 4 weeks" → 150, 4; "$1,250" → 1250). */
const numbersIn = (s: string) => [...s.replace(/(\d),(?=\d{3})/g, "$1").matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]);
/** Does the text hold this number on its own (not as part of a longer one)? */
const holds = (hay: string, n: string) => new RegExp(`(^|[^\\d.])${n.replace(".", "\\.")}(?![\\d])`).test(hay.replace(/(\d),(?=\d{3})/g, "$1"));

export function CalculatorView({ title, inputs, formula, resultLabel, unit, page, quote, sid }: { title: string; inputs: unknown; formula: string; resultLabel: string; unit?: string; page?: number; quote?: string; sid?: string }) {
  const list = subs<InputP>(inputs);
  const { doc } = useDoc();
  const enter = useEnter();
  const cite = useCite(page, quote, false);
  const { openPage } = useChrome();
  const [vals, setVals] = usePersisted<Record<string, string>>(keysOf("calc", title, sid), undefined, {});
  // The same choice asked twice (same label, same options) is shown once and feeds both names.
  const sameAs = new Map<string, string>();
  const firstOf = new Map<string, string>();
  for (const inp of list) {
    if (inp.__type !== "SelectInput") continue;
    const sig = `${text(inp.label).toLowerCase().trim()}|${subs<OptionP>(inp.options).map((o) => text(o.value)).join(",")}`;
    const name = varName(inp.name);
    if (firstOf.has(sig)) sameAs.set(name, firstOf.get(sig) as string);
    else firstOf.set(sig, name);
  }
  const valOf = (name: string): string | undefined => vals[sameAs.get(name) ?? name];
  const vars: Record<string, Value | null> = {};
  for (const inp of list) {
    const name = varName(inp.name);
    if (!name) continue;
    const raw = valOf(name) ?? (inp.__type === "SelectInput" ? text(subs<OptionP>(inp.options)[0]?.value) : text(inp.initial));
    vars[name] = raw === "" ? null : Number.isNaN(Number(raw)) ? raw : Number(raw);
  }
  // The rule may only read the inputs, and its constants must appear on the cited page.
  const unknown = formulaVars(formula).filter((v) => !(v.replace(/^\$/, "") in vars) && v !== "true" && v !== "false");
  const optionValues = new Set(list.flatMap((inp) => subs<OptionP>(inp.options).map((o) => Number(o.value))));
  const pageText = doc?.pages.find((p) => p.n === (cite.match.page ?? cite.match.cited))?.text ?? "";
  const unbacked = formulaNumbers(formula).filter((n) => !optionValues.has(n) && !new RegExp(`(^|[^\\d.])${String(n).replace(".", "\\.")}(?![\\d])`).test(pageText.replace(/,(?=\d{3})/g, "")));
  const { value, error } = !unknown.length && formula ? tryEvaluate(formula, vars) : { value: null, error: unknown.length ? "unknown names" : "no rule" };
  const parts = typeof value === "number" ? amountParts(value, text(unit)) : null;
  const shown = parts ? parts.num : typeof value === "boolean" ? (value ? "Yes" : "No") : value;
  const empty = shown == null;
  const long = typeof shown === "string" && !parts && shown.length > 14;
  const citedPage = cite.match.page ?? cite.match.cited;
  // The picked choice's own row, when the program gives one (the first select that has it).
  const picked = list
    .filter((inp) => inp.__type === "SelectInput")
    .map((inp) => {
      const opts = subs<OptionP>(inp.options);
      const v = valOf(varName(inp.name)) ?? text(opts[0]?.value);
      return opts.find((o) => text(o.value) === v);
    })
    .find((o) => o && text(o.quote));
  const own = useCite(picked ? (picked.page ?? page) : null, picked ? text(picked.quote) : "", false);
  const allOptions = list.flatMap((inp) => subs<OptionP>(inp.options)).filter((o) => text(o.quote));
  // A lookup (every input is a choice) whose rule quote lacks the result's numbers quotes another
  // row: point at the table instead of pairing the result with the wrong row.
  const lookup = list.length > 0 && list.every((inp) => inp.__type === "SelectInput");
  const resultText = parts ? parts.num : typeof shown === "string" ? shown : "";
  const weak = (picked ? own.weak : cite.weak) || unknown.length > 0 || unbacked.length > 0;
  const otherRow = !picked && lookup && !empty && !!quote && numbersIn(resultText).some((n) => !holds(quote, n));
  useEffect(() => {
    if (unknown.length) devNote(`Calculator "${title}": the formula reads names no input defines`, unknown);
    if (unbacked.length) devNote(`Calculator "${title}": constants not on the cited page`, unbacked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, unknown.join(), unbacked.join()]);

  return (
    <div className={enter.trim() || undefined}>
      <div className={`mm-calc${empty ? " is-empty" : ""}${weak ? " is-unverified" : ""}`}>
        <div className="mm-calc__inputs">
          <h3 className="mm-h3">{title}</h3>
          {list.map((inp, i) =>
            sameAs.has(varName(inp.name)) ? null : <CalcInput key={i} inp={inp} value={vals[varName(inp.name)]} onChange={(v) => setVals((prev) => ({ ...prev, [varName(inp.name)]: v }))} />,
          )}
        </div>
        <output className="mm-calc__out" aria-live="polite">
          <span className="mm-meta">{resultLabel}</span>
          <div className={`mm-calc__result${long ? " mm-calc__result--text" : ""}`}>
            {parts?.lead ? <small className="mm-calc__lead">{parts.lead}</small> : null}
            {empty ? "–" : shown}
            {parts?.tail ? <small>{parts.tail}</small> : null}
          </div>
          <p className="mm-calc__explain">
            {empty
              ? error?.startsWith("needs a value")
                ? "Fill in the values to see the result."
                : "This rule can’t be worked out from these values."
              : otherRow
                ? `Read from the table on page ${citedPage}.`
                : "Worked out with the rule below, from the document."}
          </p>
        </output>
        <div className="mm-calc__rule">
          <RegisterCites cites={[{ page, quote }, ...allOptions.map((o) => ({ page: o.page ?? page, quote: o.quote }))]} />
          {picked ? (
            <CiteLine page={picked.page ?? page} quote={picked.quote} register={false} />
          ) : otherRow && citedPage ? (
            <button type="button" className="mm-linkbtn mm-calc__see" onClick={() => openPage(citedPage)}>
              <Icon name="page" className="mm-icon--sm" />
              See the table on page {citedPage}
            </button>
          ) : (
            <CiteLine page={page} quote={quote} register={false} />
          )}
        </div>
      </div>
      {(unknown.length || unbacked.length) && !empty ? (
        <p className="mm-calc__warn" role="note">
          <Icon name="info" />
          <span>Check this result against {citedPage ? `page ${citedPage}` : "the document"} before you rely on it.</span>
        </p>
      ) : null}
    </div>
  );
}

function CalcInput({ inp, value, onChange }: { inp: InputP & { __type: string }; value: string | undefined; onChange: (v: string) => void }) {
  const id = useId();
  const label = text(inp.label) || text(inp.name);
  if (inp.__type === "SelectInput") {
    const opts = subs<OptionP>(inp.options);
    const current = value ?? text(opts[0]?.value);
    // A few short choices read best as a segmented control; longer lists stay a select.
    if (opts.length > 1 && opts.length <= 5 && opts.every((o) => text(o.label).length <= 14)) {
      return (
        <div className="mm-field" role="radiogroup" aria-labelledby={`${id}-l`}>
          <span id={`${id}-l`} className="mm-field__label">
            {label}
          </span>
          <div className="mm-seg mm-seg--lg mm-seg--fill">
            {opts.map((o, i) => (
              <button key={i} type="button" role="radio" aria-checked={current === text(o.value)} aria-pressed={current === text(o.value)} onClick={() => onChange(text(o.value))}>
                {text(o.label)}
              </button>
            ))}
          </div>
        </div>
      );
    }
    return (
      <div className="mm-field">
        <label className="mm-field__label" htmlFor={id}>
          {label}
        </label>
        <select id={id} className="mm-input mm-select" value={current} onChange={(e) => onChange(e.target.value)}>
          {opts.map((o, i) => (
            <option key={i} value={text(o.value)}>
              {text(o.label)}
            </option>
          ))}
        </select>
      </div>
    );
  }
  const unit = text(inp.unit);
  const lead = unitLeads(unit);
  return (
    <div className="mm-field">
      <label className="mm-field__label" htmlFor={id}>
        {label}
      </label>
      <span className={`mm-affix${unit && !lead ? " mm-affix--unit" : ""}`}>
        {lead ? <span className="mm-affix__lead">{unit}</span> : null}
        <input
          id={id}
          className={`mm-input mm-input--num${lead ? "" : " mm-input--plain"}`}
          type="number"
          inputMode="decimal"
          min={numOr(inp.min) ?? undefined}
          max={numOr(inp.max) ?? undefined}
          value={value ?? text(inp.initial)}
          onChange={(e) => onChange(e.target.value)}
        />
        {unit && !lead ? <span className="mm-affix__unit">{unit}</span> : null}
      </span>
    </div>
  );
}
