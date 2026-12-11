"use client";
// FormWizard: fill the fields (limits from the document, each amount drawn against its cap), then
// review a summary with the document's rules applied, set as a route of who has to act.

import { useId, useState } from "react";
import { tryEvaluate, type Value } from "@/lib/expr";
import { keyOf, keysOf, usePersisted } from "@/lib/persist";
import { numOr, strings, subs, text } from "@/lib/sub";
import { useCite, useDoc } from "@/lib/doc-context";
import { useEnter } from "@/lib/app-chrome";
import type { DocData } from "@/lib/pdf";
import type { Matcher } from "@/lib/verify";
import { devNote, formatAmount, unitLeads } from "@/lib/format";
import { useEffect } from "react";
import { Icon } from "../Icon";
import { Cite, RegisterCites, useWeak } from "./Cite";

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
const fmt = (n: number, unit: string) => formatAmount(n, unit);

export function FormWizardView({ title, fields, rules, submitLabel, sid }: { title: string; fields: unknown; rules?: unknown; submitLabel?: string; sid?: string }) {
  const list = subs<FieldP>(fields);
  const ruleList = subs<RuleP>(rules);
  const enter = useEnter();
  const [state, setState] = usePersisted<{ values: Record<string, string>; review: boolean }>(keysOf("form", title, sid), undefined, { values: {}, review: false });
  const [copied, setCopied] = useState(false);
  const values = state.values;
  const { doc, matcher } = useDoc();

  const vars: Record<string, Value | null> = {};
  for (const f of list) {
    const k = varName(f.name);
    const raw = values[k] ?? "";
    vars[k] = raw === "" ? null : text(f.kind) === "number" ? Number(raw) : text(f.kind) === "yesno" ? raw === "yes" : raw;
  }
  const limitOf = (f: FieldP) => fieldLimit(f, doc, matcher).max;
  const overLimit = (f: FieldP) => {
    const max = limitOf(f);
    const v = vars[varName(f.name)];
    return max != null && typeof v === "number" && v > max;
  };
  const triggered = ruleList.filter((r) => tryEvaluate(text(r.when), vars).value === true);
  const missing = list.filter((f) => !values[varName(f.name)]);
  const filled = list.length - missing.length;
  const setValue = (f: FieldP, v: string) => setState((s) => ({ ...s, values: { ...s.values, [varName(f.name)]: v } }));

  const summary = [
    title,
    ...list.map((f) => {
      const v = values[varName(f.name)];
      const shown = !v ? "—" : text(f.kind) === "number" && !Number.isNaN(Number(v)) ? fmt(Number(v), text(f.unit)) : text(f.kind) === "yesno" ? (v === "yes" ? "Yes" : "No") : v;
      return `${text(f.label)}: ${shown}${overLimit(f) ? ` (over the ${fmt(limitOf(f) as number, text(f.unit))} limit)` : ""}`;
    }),
    ...triggered.map((r) => `• ${text(r.message)} (p. ${text(r.page)})`),
  ].join("\n");

  // Consecutive number fields with a backed limit are drawn as one table of amounts against caps.
  const runs: { limits: boolean; fields: FieldP[] }[] = [];
  for (const f of list) {
    const lim = limitOf(f) != null;
    const last = runs[runs.length - 1];
    if (last && last.limits === lim) last.fields.push(f);
    else runs.push({ limits: lim, fields: [f] });
  }

  return (
    <div className={`mm-formwrap${enter}`}>
      <RegisterCites cites={[...list.filter((f) => text(f.quote)), ...ruleList]} />
      <div className="mm-blockhead">
        <h3 className="mm-h3">{title}</h3>
        <span className="mm-meta mm-num">
          {filled} of {list.length} filled
        </span>
      </div>
      <div className="mm-form">
        <div className="mm-form__steps">
          <button type="button" className={`mm-form__step${state.review ? " is-done" : ""}`} aria-current={!state.review ? "step" : undefined} onClick={() => setState({ ...state, review: false })}>
            <span className="mm-form__step-n">{state.review ? <Icon name="check" className="mm-icon--xs" /> : "1"}</span>
            Fill in
          </button>
          <button type="button" className="mm-form__step" aria-current={state.review ? "step" : undefined} onClick={() => setState({ ...state, review: true })}>
            <span className="mm-form__step-n">2</span>
            Review
          </button>
        </div>
        {!state.review ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setState({ ...state, review: true });
            }}
          >
            <div className="mm-form__body">
              {runs.map((run, ri) =>
                run.limits ? (
                  <div key={ri} className="mm-limits" role="group" aria-label="Amounts and their limits">
                    <div className="mm-limit mm-limit--head" aria-hidden="true">
                      <span>Item</span>
                      <span>Amount</span>
                      <span>Limit from the document</span>
                      <span className="mm-limit__payhead">Within limit</span>
                    </div>
                    {run.fields.map((f, i) => (
                      <LimitRow key={i} f={f} value={values[varName(f.name)] ?? ""} max={limitOf(f) as number} onChange={(v) => setValue(f, v)} />
                    ))}
                  </div>
                ) : (
                  <div key={ri} className="mm-form__grid">
                    {run.fields.map((f, i) => (
                      <FormField key={i} f={f} value={values[varName(f.name)] ?? ""} onChange={(v) => setValue(f, v)} />
                    ))}
                  </div>
                ),
              )}
            </div>
            <div className="mm-form__foot">
              <span className="mm-meta">{missing.length ? `${missing.length} still empty` : "All filled in"}</span>
              <button type="submit" className="mm-btn mm-btn--primary mm-btn--lg">
                {submitLabel || "Review"}
                <Icon name="right" />
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="mm-form__body">
              <dl className="mm-form__summary">
                {list.map((f, i) => {
                  const v = values[varName(f.name)];
                  const unit = text(f.unit);
                  return (
                    <div key={i} className={overLimit(f) ? "is-over" : !v ? "is-empty" : ""}>
                      <dt>{text(f.label)}</dt>
                      <dd>
                        {v ? (text(f.kind) === "number" ? fmt(Number(v), unit) : text(f.kind) === "yesno" ? (v === "yes" ? "Yes" : "No") : v) : "Not filled in"}
                        {overLimit(f) ? <span className="mm-tag mm-tag--warning">Over the {fmt(limitOf(f) as number, unit)} limit</span> : null}
                      </dd>
                    </div>
                  );
                })}
              </dl>
              {ruleList.length ? (
                <div className="mm-stack mm-stack--sm">
                  <h4 className="mm-label">What applies to this {title.toLowerCase().includes("claim") ? "claim" : "form"}</h4>
                  <ol className="mm-route mm-panel mm-panel--pad">
                    {[...triggered, ...ruleList.filter((r) => !triggered.includes(r))].map((r, i) => (
                      <RouteStep key={i} r={r} n={i + 1} on={triggered.includes(r)} />
                    ))}
                  </ol>
                </div>
              ) : null}
              {missing.length ? (
                <p className="mm-field__hint">
                  <Icon name="info" className="mm-icon--sm" /> Still empty: {missing.map((f) => text(f.label)).join(", ")}.
                </p>
              ) : null}
            </div>
            <div className="mm-form__foot">
              <button type="button" className="mm-btn" onClick={() => setState({ ...state, review: false })}>
                <Icon name="left" />
                Edit
              </button>
              <span className="mm-row">
                <button type="button" className="mm-btn mm-btn--quiet" onClick={() => setState({ values: {}, review: false })}>
                  Clear
                </button>
                <button
                  type="button"
                  className="mm-btn mm-btn--ink"
                  onClick={() => {
                    void navigator.clipboard?.writeText(summary).then(() => setCopied(true));
                  }}
                >
                  {copied ? "Copied" : "Copy summary"}
                </button>
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function LimitRow({ f, value, max, onChange }: { f: FieldP; value: string; max: number; onChange: (v: string) => void }) {
  const id = useId();
  const unit = text(f.unit);
  const weak = useWeak(f.page, f.quote);
  const v = value === "" ? null : Number(value);
  const over = v != null && v > max;
  const fill = v == null ? 0 : Math.min(100, Math.round((v / max) * 100));
  const lead = unitLeads(unit);
  return (
    <div className={`mm-limit${over ? " is-over" : ""}${weak ? " is-unverified" : ""}`}>
      <label className="mm-limit__name" htmlFor={id}>
        {text(f.label)}
        {text(f.help) ? <small>{text(f.help)}</small> : null}
      </label>
      <span className={`mm-affix${!lead && unit ? " mm-affix--unit" : ""}`}>
        {lead ? <span className="mm-affix__lead">{unit}</span> : null}
        <input id={id} className={`mm-input mm-input--num${lead ? "" : " mm-input--plain"}`} type="number" inputMode="decimal" min={0} value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={`${id}-cap`} />
        {!lead && unit ? <span className="mm-affix__unit">{unit}</span> : null}
      </span>
      <div className="mm-limit__bar">
        <div className="mm-limit__track" aria-hidden="true">
          {v != null ? <span className="mm-limit__fill" style={{ ["--mm-fill" as string]: `${fill}%` }} /> : null}
        </div>
        <span className="mm-limit__cap" id={`${id}-cap`}>
          {over ? `${fmt(v - max, unit)} over the ${fmt(max, unit)} limit` : `${fmt(max, unit)} limit`}
          <Cite page={f.page} quote={f.quote} register={false} />
        </span>
      </div>
      <div className="mm-limit__pay">
        {v == null ? "–" : fmt(Math.min(v, max), unit)}
        {over ? <small>over limit</small> : null}
      </div>
    </div>
  );
}

function FormField({ f, value, onChange }: { f: FieldP; value: string; onChange: (v: string) => void }) {
  const id = useId();
  // A field is a question, not a claim: it only shows a citation when it quotes the document.
  const quote = text(f.quote);
  const page = quote ? f.page : undefined;
  const cite = useCite(page, quote, false);
  const { doc, matcher } = useDoc();
  const kind = text(f.kind) || "text";
  const unit = text(f.unit);
  const { raw: rawMax } = fieldLimit(f, doc, matcher);
  // A limit the cited page doesn't show is not applied; that is the app's check, not the reader's news.
  useEffect(() => {
    if (rawMax != null) devNote(`Field "${text(f.label)}": max ${rawMax} is not on the cited page, so it is not applied`);
  }, [rawMax, f.label]);
  const weak = cite.weak;
  const help = text(f.help);
  const opts = strings(f.options);
  const lead = unitLeads(unit);
  return (
    <div className={`mm-field${weak ? " is-unverified" : ""}${kind === "text" || (kind === "select" && opts.length > 4) ? " mm-field--wide" : ""}`}>
      <div className="mm-field__head">
        {kind === "yesno" ? (
          <span className="mm-field__label" id={`${id}-l`}>
            {text(f.label)}
          </span>
        ) : (
          <label className="mm-field__label" htmlFor={id}>
            {text(f.label)}
          </label>
        )}
        <Cite page={page} quote={quote} register={false} />
      </div>
      {kind === "select" ? (
        <select id={id} className="mm-input mm-select" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose…</option>
          {opts.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : kind === "yesno" ? (
        <div className="mm-seg mm-seg--lg" role="radiogroup" aria-labelledby={`${id}-l`}>
          {["yes", "no"].map((o) => (
            <button key={o} type="button" role="radio" aria-checked={value === o} aria-pressed={value === o} onClick={() => onChange(value === o ? "" : o)}>
              {o === "yes" ? "Yes" : "No"}
            </button>
          ))}
        </div>
      ) : (
        <span className={`mm-affix${unit && !lead ? " mm-affix--unit" : ""}`}>
          {lead ? <span className="mm-affix__lead">{unit}</span> : null}
          <input
            id={id}
            className={`mm-input${kind === "number" ? " mm-input--num" : ""}${lead ? "" : " mm-input--plain"}`}
            type={kind === "number" ? "number" : kind === "date" ? "date" : "text"}
            inputMode={kind === "number" ? "decimal" : undefined}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            aria-describedby={help ? `${id}-help` : undefined}
          />
          {unit && !lead && kind === "number" ? <span className="mm-affix__unit">{unit}</span> : null}
        </span>
      )}
      {help ? (
        <p id={`${id}-help`} className="mm-field__hint">
          {help}
        </p>
      ) : null}
    </div>
  );
}

function RouteStep({ r, n, on }: { r: RuleP; n: number; on: boolean }) {
  const weak = useWeak(r.page, r.quote);
  return (
    <li className={`mm-route__step${on ? "" : " is-skipped"}${weak ? " is-unverified" : ""}`}>
      <span className="mm-route__pin">{on ? n : "–"}</span>
      <div className="mm-stack mm-stack--sm">
        <div className="mm-route__who">{text(r.message)}</div>
        <div className="mm-route__why">
          {on ? "Applies to what you entered." : "Doesn’t apply to what you entered."} <Cite page={r.page} quote={r.quote} register={false} />
        </div>
      </div>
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
  return { max: ok ? raw : null, raw: ok ? null : raw };
}
