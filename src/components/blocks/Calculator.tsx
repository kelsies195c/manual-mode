"use client";
// Calculator: inputs plus one rule quoted from the document, computed with the safe evaluator.

import { useId } from "react";
import { useCite, useDoc } from "@/lib/doc-context";
import { formulaNumbers, formulaVars, tryEvaluate, type Value } from "@/lib/expr";
import { keyOf, usePersisted } from "@/lib/persist";
import { numOr, subs, text } from "@/lib/sub";
import { Cite } from "./Cite";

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

export function CalculatorView({ title, inputs, formula, resultLabel, unit, page, quote }: { title: string; inputs: unknown; formula: string; resultLabel: string; unit?: string; page?: number; quote?: string }) {
  const list = subs<InputP>(inputs);
  const { doc } = useDoc();
  const cite = useCite(page, quote);
  const [vals, setVals] = usePersisted<Record<string, string>>(keyOf("calc", title), undefined, {});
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
  const shown =
    typeof value === "number" ? (Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "")) : typeof value === "boolean" ? (value ? "Yes" : "No") : value;

  return (
    <div className={`mm-calc${weak ? " is-weak" : ""}`}>
      <h3 className="mm-block-title">{title}</h3>
      <div className="mm-calc__inputs">
        {list.map((inp, i) => (
          <CalcInput key={i} inp={inp} value={vals[varName(inp.name)]} onChange={(v) => setVals((prev) => ({ ...prev, [varName(inp.name)]: v }))} />
        ))}
      </div>
      <output className="mm-calc__result" aria-live="polite">
        <span className="mm-calc__label">{resultLabel}</span>
        {shown != null ? (
          <span className="mm-calc__value">
            {shown}
            {unit && typeof value === "number" ? <span className="mm-calc__unit"> {unit}</span> : null}
          </span>
        ) : (
          <span className="mm-calc__pending">{error?.startsWith("needs a value") ? "Fill in the values above" : "Can’t compute this rule"}</span>
        )}
      </output>
      <div className="mm-calc__rule">
        <span>Rule from the document</span>
        <Cite page={page} quote={quote} />
      </div>
      {unknown.length || unbacked.length ? (
        <p className="mm-calc__warn" role="note">
          {unknown.length ? `This rule uses values the app doesn’t ask for (${unknown.join(", ")}), so it can’t be computed. ` : ""}
          {unbacked.length ? `Not found on the cited page: ${unbacked.join(", ")}. Check the document before relying on this.` : ""}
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
    return (
      <div className="mm-field">
        <label className="mm-label" htmlFor={id}>
          {label}
        </label>
        <select id={id} className="mm-input" value={value ?? text(opts[0]?.value)} onChange={(e) => onChange(e.target.value)}>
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
  return (
    <div className="mm-field">
      <label className="mm-label" htmlFor={id}>
        {label}
        {unit ? <span className="mm-label__unit"> ({unit})</span> : null}
      </label>
      <input
        id={id}
        className="mm-input"
        type="number"
        inputMode="decimal"
        min={numOr(inp.min) ?? undefined}
        max={numOr(inp.max) ?? undefined}
        value={value ?? text(inp.initial)}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
