"use client";
// Calculator: inputs plus one rule quoted from the document, computed with the safe evaluator.
// Inputs on the left, the result set large on the right, the rule and its page underneath.

import { useId } from "react";
import { useCite, useDoc } from "@/lib/doc-context";
import { formulaNumbers, formulaVars, tryEvaluate, type Value } from "@/lib/expr";
import { keyOf, usePersisted } from "@/lib/persist";
import { numOr, subs, text } from "@/lib/sub";
import { useEnter } from "@/lib/app-chrome";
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

export function CalculatorView({ title, inputs, formula, resultLabel, unit, page, quote }: { title: string; inputs: unknown; formula: string; resultLabel: string; unit?: string; page?: number; quote?: string }) {
  const list = subs<InputP>(inputs);
  const { doc } = useDoc();
  const enter = useEnter();
  const cite = useCite(page, quote, false);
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
    typeof value === "number" ? (Number.isInteger(value) ? value.toLocaleString("en-US") : value.toLocaleString("en-US", { maximumFractionDigits: 2 })) : typeof value === "boolean" ? (value ? "Yes" : "No") : value;
  const empty = shown == null;
  const long = typeof shown === "string" && shown.length > 14;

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
            {empty ? "–" : shown}
            {!empty && unit && typeof value === "number" ? <small>{unit}</small> : null}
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
      {unknown.length || unbacked.length ? (
        <p className="mm-cite is-unverified mm-calc__warn" role="note">
          <Icon name="warn" />
          <span>
            {unknown.length ? `This rule uses values the app doesn’t ask for (${unknown.join(", ")}), so it can’t be worked out. ` : ""}
            {unbacked.length ? `${unbacked.join(", ")} ${unbacked.length === 1 ? "isn’t" : "aren’t"} on the cited page, so don’t rely on this result without checking the document.` : ""}
          </span>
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
  return (
    <div className="mm-field">
      <label className="mm-field__label" htmlFor={id}>
        {label}
      </label>
      <span className={`mm-affix${unit ? " mm-affix--unit" : ""}`}>
        <input
          id={id}
          className="mm-input mm-input--num mm-input--plain"
          type="number"
          inputMode="decimal"
          min={numOr(inp.min) ?? undefined}
          max={numOr(inp.max) ?? undefined}
          value={value ?? text(inp.initial)}
          onChange={(e) => onChange(e.target.value)}
        />
        {unit ? <span className="mm-affix__unit">{unit}</span> : null}
      </span>
    </div>
  );
}
