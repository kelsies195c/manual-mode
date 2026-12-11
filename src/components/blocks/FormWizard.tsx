"use client";
// FormWizard: fill the fields (limits from the document), then review a generated summary with the
// document's rules applied (e.g. who has to approve).

import { useId, useState } from "react";
import { tryEvaluate, type Value } from "@/lib/expr";
import { keyOf, usePersisted } from "@/lib/persist";
import { numOr, strings, subs, text } from "@/lib/sub";
import { useCite, useDoc } from "@/lib/doc-context";
import type { DocData } from "@/lib/pdf";
import type { Matcher } from "@/lib/verify";
import { Cite, useWeak } from "./Cite";

interface FieldP {
  name?: unknown;
  label?: unknown;
  kind?: unknown;
  options?: unknown;
  max?: unknown;
  unit?: unknown;
  page?: unknown;
  quote?: unknown;
  help?: unknown;
}
interface RuleP {
  when?: unknown;
  message?: unknown;
  page?: unknown;
  quote?: unknown;
}

const varName = (v: unknown) => text(v).replace(/[^\w]/g, "_");

export function FormWizardView({ title, fields, rules, submitLabel }: { title: string; fields: unknown; rules?: unknown; submitLabel?: string }) {
  const list = subs<FieldP>(fields);
  const ruleList = subs<RuleP>(rules);
  const [state, setState] = usePersisted<{ values: Record<string, string>; review: boolean }>(keyOf("form", title), undefined, { values: {}, review: false });
  const [copied, setCopied] = useState(false);
  const values = state.values;

  const vars: Record<string, Value | null> = {};
  for (const f of list) {
    const k = varName(f.name);
    const raw = values[k] ?? "";
    vars[k] = raw === "" ? null : text(f.kind) === "number" ? Number(raw) : text(f.kind) === "yesno" ? raw === "yes" : raw;
  }
  const { doc, matcher } = useDoc();
  const overLimit = (f: FieldP) => {
    const max = fieldLimit(f, doc, matcher).max;
    const v = vars[varName(f.name)];
    return max != null && typeof v === "number" && v > max;
  };
  const triggered = ruleList.filter((r) => tryEvaluate(text(r.when), vars).value === true);
  const missing = list.filter((f) => !values[varName(f.name)]);

  const summary = [
    title,
    ...list.map((f) => `${text(f.label)}: ${values[varName(f.name)] || "—"}${text(f.unit) ? ` ${text(f.unit)}` : ""}${overLimit(f) ? ` (over the limit of ${fieldLimit(f, doc, matcher).max})` : ""}`),
    ...triggered.map((r) => `• ${text(r.message)} (p. ${text(r.page)})`),
  ].join("\n");

  return (
    <div className="mm-form">
      <div className="mm-form__bar">
        <h3 className="mm-block-title">{title}</h3>
        <ol className="mm-form__steps" aria-label="Form steps">
          <li aria-current={!state.review ? "step" : undefined}>1. Fill in</li>
          <li aria-current={state.review ? "step" : undefined}>2. Review</li>
        </ol>
      </div>
      {!state.review ? (
        <form
          className="mm-form__fields"
          onSubmit={(e) => {
            e.preventDefault();
            setState({ ...state, review: true });
          }}
        >
          {list.map((f, i) => (
            <FormField key={i} f={f} value={values[varName(f.name)] ?? ""} over={overLimit(f)} onChange={(v) => setState((s) => ({ ...s, values: { ...s.values, [varName(f.name)]: v } }))} />
          ))}
          <div className="mm-row">
            <button type="submit" className="mm-btn">
              {submitLabel || "Review"}
            </button>
          </div>
        </form>
      ) : (
        <div className="mm-form__review">
          <dl className="mm-form__summary">
            {list.map((f, i) => (
              <div key={i} className={overLimit(f) ? "is-over" : ""}>
                <dt>{text(f.label)}</dt>
                <dd>
                  {values[varName(f.name)] || <span className="mm-muted">not filled</span>}
                  {values[varName(f.name)] && text(f.unit) ? ` ${text(f.unit)}` : ""}
                  {overLimit(f) ? <span className="mm-form__over"> over the limit of {fieldLimit(f, doc, matcher).max}{text(f.unit) ? ` ${text(f.unit)}` : ""}</span> : null}
                </dd>
              </div>
            ))}
          </dl>
          {triggered.length ? (
            <ul className="mm-form__rules" aria-label="What applies">
              {triggered.map((r, i) => (
                <RuleRow key={i} r={r} />
              ))}
            </ul>
          ) : (
            <p className="mm-muted">No special rules apply to these values.</p>
          )}
          {missing.length ? <p className="mm-form__missing">Missing: {missing.map((f) => text(f.label)).join(", ")}</p> : null}
          <div className="mm-row">
            <button type="button" className="mm-btn mm-btn--ghost" onClick={() => setState({ ...state, review: false })}>
              Edit
            </button>
            <button
              type="button"
              className="mm-btn mm-btn--secondary"
              onClick={() => {
                void navigator.clipboard?.writeText(summary).then(() => setCopied(true));
              }}
            >
              {copied ? "Copied" : "Copy summary"}
            </button>
            <button type="button" className="mm-btn mm-btn--ghost" onClick={() => setState({ values: {}, review: false })}>
              Clear
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function FormField({ f, value, over, onChange }: { f: FieldP; value: string; over: boolean; onChange: (v: string) => void }) {
  const id = useId();
  // A field is a question, not a claim: it only shows a citation when it quotes the document.
  const quote = text(f.quote);
  const page = quote ? f.page : undefined;
  const cite = useCite(page, quote);
  const { doc, matcher } = useDoc();
  const kind = text(f.kind) || "text";
  const unit = text(f.unit);
  const { max, raw: rawMax } = fieldLimit(f, doc, matcher);
  const limitBacked = max != null;
  const weak = cite.weak || (rawMax != null && !limitBacked);
  const help = text(f.help);
  const opts = strings(f.options);
  return (
    <div className={`mm-field${over ? " is-over" : ""}${weak ? " is-weak" : ""}`}>
      <div className="mm-field__head">
        <label className="mm-label" htmlFor={id}>
          {text(f.label)}
          {unit ? <span className="mm-label__unit"> ({unit})</span> : null}
        </label>
        <Cite page={page} quote={quote} compact />
      </div>
      {kind === "select" ? (
        <select id={id} className="mm-input" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose…</option>
          {opts.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : kind === "yesno" ? (
        <select id={id} className="mm-input" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose…</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      ) : (
        <input id={id} className="mm-input" type={kind === "number" ? "number" : kind === "date" ? "date" : "text"} inputMode={kind === "number" ? "decimal" : undefined} value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={help || max != null ? `${id}-help` : undefined} />
      )}
      {help || max != null ? (
        <p id={`${id}-help`} className="mm-field__help">
          {help}
          {max != null ? `${help ? " · " : ""}Limit: ${max}${unit ? ` ${unit}` : ""}` : ""}
        </p>
      ) : null}
      {rawMax != null && !limitBacked ? <p className="mm-field__help mm-field__unbacked">The limit {rawMax} wasn’t found on the cited page, so it isn’t applied.</p> : null}
      {over ? (
        <p className="mm-field__error" role="alert">
          Over the limit of {max}
          {unit ? ` ${unit}` : ""}.
        </p>
      ) : null}
    </div>
  );
}

function RuleRow({ r }: { r: RuleP }) {
  const weak = useWeak(r.page, r.quote);
  return (
    <li className={`mm-form__rule${weak ? " is-weak" : ""}`}>
      <span>{text(r.message)}</span>
      <Cite page={r.page} quote={r.quote} compact />
    </li>
  );
}

/** A field's limit counts only for number fields whose limit appears on the page its quote was found on. */
function fieldLimit(f: FieldP, doc: DocData | null, matcher: Matcher): { max: number | null; raw: number | null } {
  const raw = text(f.kind) === "number" ? numOr(f.max) : null;
  if (raw == null || !text(f.quote)) return { max: null, raw };
  const m = matcher.match(numOr(f.page), text(f.quote));
  const pageText = doc?.pages.find((p) => p.n === (m.page ?? m.cited))?.text.replace(/,(?=\d{3})/g, "") ?? "";
  const ok = m.status !== "not-found" && new RegExp(`(^|[^\\d.])${String(raw).replace(".", "\\.")}(?![\\d])`).test(pageText);
  return { max: ok ? raw : null, raw };
}
