"use client";
// FormWizard: fill the fields (limits from the document, each amount drawn against its cap), then
// review a summary with the document's rules applied, set as a route of who has to act. A rule
// that caps an amount says by how much the entry is over and what is paid; the review lists only
// the rules that apply, and adds up the money fields when there are several.

import { useId, useMemo, useState } from "react";
import { tryEvaluate, type Value } from "@/lib/expr";
import { keyOf, keysOf, usePersisted } from "@/lib/persist";
import { numOr, strings, subs, text } from "@/lib/sub";
import { useCite, useDoc } from "@/lib/doc-context";
import { useEnter } from "@/lib/app-chrome";
import type { DocData } from "@/lib/pdf";
import type { Matcher } from "@/lib/verify";
import { devNote, formatAmount, isMoney, unitLeads } from "@/lib/format";
import { useEffect } from "react";
import { Icon } from "../Icon";
import { Cite, RegisterCites, useWeak } from "./Cite";
import { FilledDoc } from "./FilledDoc";
import { fmtDate, isIsoDate } from "@/lib/deadline";
import type { FillLine } from "@/lib/fill";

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
  field?: unknown;
}
interface RuleP {
  when?: unknown;
  message?: unknown;
  page?: unknown;
  quote?: unknown;
  capOf?: unknown;
}

const varName = (v: unknown) => text(v).replace(/[^\w]/g, "_");
const fmt = (n: number, unit: string) => formatAmount(n, unit);
const CAP_WORDS = /\b(cap|caps|capped|limit|limits|max|maximum|up to|not exceed|ceiling|allowance)\b/i;

interface Cap {
  field: FieldP;
  name: string;
  limit: number;
}

/** The field a rule caps and the cap: `capOf` when given, else a "field > N" in a rule that talks about a cap. */
function capOf(r: RuleP, fields: FieldP[]): Cap | null {
  const named = varName(r.capOf);
  if (!named && !CAP_WORDS.test(text(r.message))) return null;
  for (const m of text(r.when).matchAll(/\b([A-Za-z_]\w*)\s*>=?\s*(\d+(?:\.\d+)?)/g)) {
    if (named && m[1] !== named) continue;
    const field = fields.find((f) => varName(f.name) === m[1] && text(f.kind) === "number");
    if (field) return { field, name: m[1], limit: Number(m[2]) };
  }
  return null;
}

/** "$20 over the $100 cap, reimbursed $100" */
const overText = (v: number, limit: number, unit: string) => `${fmt(v - limit, unit)} over the ${fmt(limit, unit)} cap, ${isMoney(unit) ? "reimbursed" : "counted"} ${fmt(limit, unit)}`;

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
  // Cap rules: over (fired), within (everything else in the rule holds, the amount is under), or neither.
  const caps = new Map<RuleP, Cap>();
  for (const r of ruleList) {
    const c = capOf(r, list);
    if (c) caps.set(r, c);
  }
  const within = ruleList.filter((r) => {
    const c = caps.get(r);
    const v = c ? vars[c.name] : null;
    return !!c && !triggered.includes(r) && typeof v === "number" && tryEvaluate(text(r.when), { ...vars, [c.name]: c.limit + 1e9 }).value === true;
  });
  /** The cap that fired on this field, if any (the lowest one when several did). */
  const overCap = (f: FieldP): Cap | null => {
    const fired = triggered.map((r) => caps.get(r)).filter((c): c is Cap => !!c && c.field === f);
    return fired.sort((a, b) => a.limit - b.limit)[0] ?? null;
  };
  const totals = moneyTotals(list, vars, overCap);
  const missing = list.filter((f) => !values[varName(f.name)]);
  const filled = list.length - missing.length;
  const setValue = (f: FieldP, v: string) => setState((s) => ({ ...s, values: { ...s.values, [varName(f.name)]: v } }));

  const summary = [
    title,
    ...list.map((f) => {
      const v = values[varName(f.name)];
      const shown = !v ? "—" : text(f.kind) === "number" && !Number.isNaN(Number(v)) ? fmt(Number(v), text(f.unit)) : text(f.kind) === "yesno" ? (v === "yes" ? "Yes" : "No") : v;
      const cap = overCap(f);
      const n = vars[varName(f.name)];
      return `${text(f.label)}: ${shown}${overLimit(f) ? ` (over the ${fmt(limitOf(f) as number, text(f.unit))} limit)` : cap && typeof n === "number" ? ` (${overText(n, cap.limit, text(f.unit))})` : ""}`;
    }),
    ...(totals ? [`Amounts add up to ${fmt(totals.claimed, totals.unit)}${totals.paid !== totals.claimed ? `, reimbursed ${fmt(totals.paid, totals.unit)}` : ""}`] : []),
    ...triggered.map((r) => `• ${text(r.message)} (p. ${text(r.page)})`),
  ].join("\n");

  // What goes into the PDF when it is a fillable form: each answer, a choice ticks the box printed with its words.
  const fill: FillLine[] = list.map((f) => {
    const kind = text(f.kind);
    const raw = values[varName(f.name)] ?? "";
    const value = raw === "" ? null : kind === "number" ? Number(raw) : kind === "yesno" ? raw === "yes" : raw;
    return { label: text(f.label), value, page: numOr(f.page), quote: text(f.quote), field: text(f.field) || undefined, choice: kind === "select" };
  });
  const fillKey = JSON.stringify(fill);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fillLines = useMemo(() => fill, [fillKey]);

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
                    {run.fields.map((f, i) => {
                      const cap = overCap(f);
                      const v = vars[varName(f.name)];
                      return <FormField key={i} f={f} value={values[varName(f.name)] ?? ""} onChange={(v) => setValue(f, v)} over={cap && typeof v === "number" ? overText(v, cap.limit, text(f.unit)) : ""} />;
                    })}
                  </div>
                ),
              )}
            </div>
            <div className="mm-form__foot">
              <span className="mm-meta">
                {missing.length ? `${missing.length} still empty` : "All filled in"}
                {totals ? `. Amounts add up to ${fmt(totals.claimed, totals.unit)}` : ""}
              </span>
              <button type="submit" className="mm-btn mm-btn--primary mm-btn--lg">
                {submitLabel || "Review"}
                <Icon name="right" />
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="mm-form__body">
              <FilledDoc title={title} lines={fillLines} />
              <dl className="mm-form__summary">
                {list.map((f, i) => {
                  const v = values[varName(f.name)];
                  const unit = text(f.unit);
                  const cap = overCap(f);
                  const n = vars[varName(f.name)];
                  return (
                    <div key={i} className={overLimit(f) || cap ? "is-over" : !v ? "is-empty" : ""}>
                      <dt>{text(f.label)}</dt>
                      <dd>
                        {v ? (text(f.kind) === "number" ? fmt(Number(v), unit) : text(f.kind) === "yesno" ? (v === "yes" ? "Yes" : "No") : text(f.kind) === "date" && isIsoDate(v) ? fmtDate(v) : v) : "Not filled in"}
                        {overLimit(f) ? (
                          <span className="mm-tag mm-tag--warning">Over the {fmt(limitOf(f) as number, unit)} limit</span>
                        ) : cap && typeof n === "number" ? (
                          <span className="mm-tag mm-tag--warning">{overText(n, cap.limit, unit)}</span>
                        ) : null}
                      </dd>
                    </div>
                  );
                })}
              </dl>
              {totals ? <Totals t={totals} /> : null}
              {ruleList.length ? (
                <div className="mm-stack mm-stack--sm">
                  <h4 className="mm-label">What applies to this {title.toLowerCase().includes("claim") ? "claim" : "form"}</h4>
                  {triggered.length || within.length ? (
                    <ol className="mm-route mm-panel mm-panel--pad">
                      {[...triggered, ...within].map((r, i) => {
                        const c = caps.get(r);
                        const v = c ? vars[c.name] : null;
                        const unit = c ? text(c.field.unit) : "";
                        const why =
                          c && typeof v === "number"
                            ? triggered.includes(r)
                              ? `${text(c.field.label)}: ${overText(v, c.limit, unit)}.`
                              : `${text(c.field.label)}: ${fmt(v, unit)}, within the ${fmt(c.limit, unit)} cap.`
                            : "Applies to what you entered.";
                        return <RouteStep key={i} r={r} n={i + 1} on why={why} over={triggered.includes(r) && !!c} />;
                      })}
                    </ol>
                  ) : (
                    <p className="mm-field__hint">None of the document’s rules apply to what you entered.</p>
                  )}
                  {ruleList.length > triggered.length + within.length ? (
                    <details className="mm-route__rest">
                      <summary>
                        {ruleList.length - triggered.length - within.length} other {ruleList.length - triggered.length - within.length === 1 ? "rule doesn’t" : "rules don’t"} apply to what you entered
                      </summary>
                      <ol className="mm-route mm-panel mm-panel--pad">
                        {ruleList
                          .filter((r) => !triggered.includes(r) && !within.includes(r))
                          .map((r, i) => (
                            <RouteStep key={i} r={r} n={i + 1} on={false} why="Doesn’t apply to what you entered." />
                          ))}
                      </ol>
                    </details>
                  ) : null}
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

function FormField({ f, value, onChange, over }: { f: FieldP; value: string; onChange: (v: string) => void; over?: string }) {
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
      {over ? (
        <p className="mm-field__over" role="status">
          <Icon name="warn" className="mm-icon--sm" />
          {over}
        </p>
      ) : null}
      {help ? (
        <p id={`${id}-help`} className="mm-field__hint">
          {help}
        </p>
      ) : null}
    </div>
  );
}

function RouteStep({ r, n, on, why, over }: { r: RuleP; n: number; on: boolean; why: string; over?: boolean }) {
  const weak = useWeak(r.page, r.quote);
  return (
    <li className={`mm-route__step${on ? "" : " is-skipped"}${over ? " is-over" : ""}${weak ? " is-unverified" : ""}`}>
      <span className="mm-route__pin">{on ? n : "–"}</span>
      <div className="mm-stack mm-stack--sm">
        <div className="mm-route__who">{text(r.message)}</div>
        <div className="mm-route__why">
          {why} <Cite page={r.page} quote={r.quote} register={false} />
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

interface TotalLine {
  label: string;
  amount: number;
  times: { n: number; word: string } | null;
  claimed: number;
  paid: number;
}
interface TotalsT {
  lines: TotalLine[];
  claimed: number;
  paid: number;
  unit: string;
  /** a "total" the reader typed, when it differs from the sum */
  typed: { label: string; value: number } | null;
}

const isTotal = (f: FieldP) => /\btotal\b/i.test(`${text(f.label)} ${text(f.name)}`);

/**
 * When the form asks for more than one amount of money, add them up: an amount "per night" or
 * "per day" times the number of nights or days the form asks for, an amount over its cap counted
 * at the cap. A "total" field the reader typed is compared, not added.
 */
function moneyTotals(fields: FieldP[], vars: Record<string, Value | null>, overCap: (f: FieldP) => Cap | null): TotalsT | null {
  const money = fields.filter((f) => text(f.kind) === "number" && isMoney(text(f.unit)) && !isTotal(f));
  if (money.length < 2) return null;
  const counts = fields.filter((f) => text(f.kind) === "number" && !isMoney(text(f.unit)));
  const countFor = (label: string) => {
    const per = label.match(/\bper\s+(night|day)\b/i)?.[1]?.toLowerCase();
    if (!per) return null;
    const re = per === "night" ? /\b(nights?|overnight|stays?)\b/i : /\bdays?\b/i;
    const f = counts.find((c) => re.test(`${text(c.label)} ${text(c.name)}`) && !/\b(since|after|before|late|ago)\b/i.test(text(c.label)));
    const n = f ? vars[varName(f.name)] : null;
    return typeof n === "number" ? { n, word: n === 1 ? per : `${per}s` } : null;
  };
  const lines: TotalLine[] = [];
  for (const f of money) {
    const v = vars[varName(f.name)];
    if (typeof v !== "number") continue;
    const times = countFor(text(f.label));
    const k = times?.n ?? 1;
    const cap = overCap(f);
    lines.push({ label: text(f.label), amount: v, times, claimed: v * k, paid: Math.min(v, cap ? cap.limit : v) * k });
  }
  if (lines.length < 2) return null;
  const claimed = lines.reduce((a, l) => a + l.claimed, 0);
  const paid = lines.reduce((a, l) => a + l.paid, 0);
  const totalField = fields.find((f) => text(f.kind) === "number" && isTotal(f));
  const typedV = totalField ? vars[varName(totalField.name)] : null;
  const typed = totalField && typeof typedV === "number" && Math.abs(typedV - claimed) > 0.005 ? { label: text(totalField.label), value: typedV } : null;
  return { lines, claimed, paid, unit: text(money[0].unit), typed };
}

function Totals({ t }: { t: TotalsT }) {
  const capped = t.paid !== t.claimed;
  return (
    <div className="mm-totals mm-panel" role="group" aria-label="Amounts added up">
      <table>
        <thead>
          <tr>
            <th scope="col">Amount</th>
            <th scope="col">Entered</th>
            {capped ? <th scope="col">Reimbursed</th> : null}
          </tr>
        </thead>
        <tbody>
          {t.lines.map((l, i) => (
            <tr key={i}>
              <th scope="row">
                {l.label}
                {l.times ? <small>{` ${fmt(l.amount, t.unit)} × ${l.times.n} ${l.times.word}`}</small> : null}
              </th>
              <td>{fmt(l.claimed, t.unit)}</td>
              {capped ? <td className={l.paid !== l.claimed ? "is-capped" : undefined}>{fmt(l.paid, t.unit)}</td> : null}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Adds up to</th>
            <td>{fmt(t.claimed, t.unit)}</td>
            {capped ? <td>{fmt(t.paid, t.unit)}</td> : null}
          </tr>
        </tfoot>
      </table>
      {t.typed ? (
        <p className="mm-totals__note">
          <Icon name="info" className="mm-icon--sm" />
          {`You entered ${fmt(t.typed.value, t.unit)} as “${t.typed.label}”; the amounts above add up to ${fmt(t.claimed, t.unit)}.`}
        </p>
      ) : null}
    </div>
  );
}
