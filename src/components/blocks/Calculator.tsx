"use client";
// Calculator: inputs plus one rule quoted from the document, computed with the safe evaluator.
// Inputs on the left, the result set large on the right, the rule and its page underneath.

import { useId } from "react";
import { useCite, useDoc } from "@/lib/doc-context";
import { formulaNumbers, formulaVars, tryEvaluate, type Value } from "@/lib/expr";
import { keyOf, keysOf, usePersisted } from "@/lib/persist";
import { numOr, subs, text } from "@/lib/sub";
import { useEnter } from "@/lib/app-chrome";
import { amountParts, devNote, unitLeads } from "@/lib/format";
import { useEffect } from "react";
import { Icon } from "../Icon";
import { CiteLine } from "./Cite";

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
}

const varName = (v: unknown) => text(v).replace(/[^\w]/g, "_");

export function CalculatorView({ title, inputs, formula, resultLabel, unit, page, quote, sid }: { title: string; inputs: unknown; formula: string; resultLabel: string; unit?: string; page?: number; quote?: string; sid?: string }) {
  const list = subs<InputP>(inputs);
  const { doc } = useDoc();
  const enter = useEnter();
  const cite = useCite(page, quote, false);
  const [vals, setVals] = usePersisted<Record<string, string>>(keysOf("calc", title, sid), undefined, {});
  const vars: Record<string, Value | null> = {};
  for (const inp of list) {
    const name = varName(inp.name);
    if (!name) continue;
    const raw = vals[name] ?? (inp.__type === "SelectInput" ? text(subs<OptionP>(inp.options)[0]?.value) : text(inp.initial));
    vars[name] = raw === "" ? null : Number.isNaN(Number(raw)) ? raw : Number(raw);
  }
  // The rule may only read the inputs, and its constants must appear on the cited page.
  const unknown = formulaVars(formula).filter((v) => !(v.replace(/^\$/, "") in vars) && v !== "true" && v !== "false");
  const optionValues = new Set(list.flatMap((inp) => subs<OptionP>(inp.options).map((o) => Number(o.value))));
  const pageText = doc?.pages.find((p) => p.n === (cite.match.page ?? cite.match.cited))?.text ?? "";
  const unbacked = formulaNumbers(formula).filter((n) => !optionValues.has(n) && !new RegExp(`(^|[^\\d.])${String(n).replace(".", "\\.")}(?![\\d])`).test(pageText.replace(/,(?=\d{3})/g, "")));
  const weak = cite.weak || unknown.length > 0 || unbacked.length > 0;
  const { value, error } = !unknown.length && formula ? tryEvaluate(formula, vars) : { value: null, error: unknown.length ? "unknown names" : "no rule" };
  const parts = typeof value === "number" ? amountParts(value, text(unit)) : null;
  const shown = parts ? parts.num : typeof value === "boolean" ? (value ? "Yes" : "No") : value;
  const empty = shown == null;
  const long = typeof shown === "string" && !parts && shown.length > 14;
  const citedPage = cite.match.page ?? cite.match.cited;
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
          {list.map((inp, i) => (
            <CalcInput key={i} inp={inp} value={vals[varName(inp.name)]} onChange={(v) => setVals((prev) => ({ ...prev, [varName(inp.name)]: v }))} />
          ))}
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
              : "Worked out with the rule below, from the document."}
          </p>
        </output>
        <div className="mm-calc__rule">
          <CiteLine page={page} quote={quote} />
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
