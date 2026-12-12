"use client";
// Interview: a form or worksheet turned into questions, one at a time, that skip what doesn't apply
// (showIf) and end in the lines the person writes on the form. Each line is the document's own
// arithmetic over the answers (same safe evaluator as Calculator); a line whose formula uses a number
// that isn't on its cited page is flagged, like a Calculator's. The lines update live beside the
// questions, so the reader sees the form fill in as they answer.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formulaNumbers, printedOn, tryEvaluate, type Value } from "@/lib/expr";
import { keysOf, usePersisted } from "@/lib/persist";
import { numOr, strings, text } from "@/lib/sub";
import { useCite, useDoc } from "@/lib/doc-context";
import { useEnter } from "@/lib/app-chrome";
import { devNote, formatAmount, unitLeads } from "@/lib/format";
import { Icon } from "../Icon";
import { Cite, RegisterCites } from "./Cite";
import { FilledDoc } from "./FilledDoc";
import type { FillLine } from "@/lib/fill";

interface AskP {
  name?: unknown;
  question?: unknown;
  kind?: unknown;
  options?: unknown;
  showIf?: unknown;
  help?: unknown;
  unit?: unknown;
  page?: unknown;
  quote?: unknown;
  /** the statement name, read as a second name for the answer */
  alias?: string;
}
interface OutcomeP {
  /** the statement name, so a later line can add this one */
  alias?: string;
  label?: unknown;
  formula?: unknown;
  unit?: unknown;
  showIf?: unknown;
  page?: unknown;
  quote?: unknown;
  field?: unknown;
}

const varName = (v: unknown) => text(v).replace(/[^\w]/g, "_");
const KINDS = ["yesno", "number", "select", "text", "date"] as const;
const kindOf = (a: AskP) => {
  const k = text(a.kind);
  return (KINDS as readonly string[]).includes(k) ? (k as (typeof KINDS)[number]) : strings(a.options).length ? "select" : "number";
};

/** Answers as the formulas read them: an unanswered or skipped number is 0, a yes/no is false, a choice,
 * a text or a date (YYYY-MM-DD) is "". */
function varsOf(asks: AskP[], values: Record<string, string>): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const a of asks) {
    const k = varName(a.name);
    const raw = values[k] ?? "";
    const kind = kindOf(a);
    out[k] = kind === "number" ? (raw === "" || Number.isNaN(Number(raw)) ? 0 : Number(raw)) : kind === "yesno" ? raw === "yes" : raw;
    if (a.alias && !(a.alias in out)) out[a.alias] = out[k];
  }
  return out;
}

/** The answers plus each line's value under its statement name, in order. */
function linesVars(outs: OutcomeP[], vars: Record<string, Value>): Record<string, Value> {
  const out = { ...vars };
  for (const o of outs) {
    if (!o.alias || o.alias in out) continue;
    const v = tryEvaluate(text(o.formula), out).value;
    if (v != null) out[o.alias] = v;
  }
  return out;
}

const applies = (cond: unknown, vars: Record<string, Value>) => !text(cond).trim() || tryEvaluate(text(cond), vars).value === true;

/** Items of a list with their statement names as `alias` (a formula that reads "a3" instead of the Ask's name still works). */
function elements<P>(v: unknown, type: string): (P & { alias?: string })[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is { type: "element"; typeName: string; statementId?: string; props: P } => !!x && typeof x === "object" && (x as { type?: string }).type === "element" && (x as { typeName?: string }).typeName === type)
    .map((x) => ({ ...x.props, alias: x.statementId }));
}
const asksOf = (v: unknown): AskP[] => elements<AskP>(v, "Ask").filter((a) => text(a.question) && text(a.name));

export function InterviewView({ title, questions, results, doneText, sid }: { title: string; questions: unknown; results?: unknown; doneText?: string; sid?: string }) {
  const asks = asksOf(questions);
  const outs = elements<OutcomeP>(results, "Outcome").filter((o) => text(o.label));
  const enter = useEnter();
  const [st, setSt] = usePersisted<{ values: Record<string, string>; at: string; done: boolean }>(keysOf("interview", title, sid), undefined, { values: {}, at: "", done: false });
  const vars = varsOf(asks, st.values);
  // Only the questions that apply to the answers so far, in the form's order.
  const shown = asks.filter((a) => applies(a.showIf, vars));
  const idx = Math.max(0, shown.findIndex((a) => varName(a.name) === st.at));
  const cur = st.done ? null : shown[idx];
  const answered = shown.filter((a) => (st.values[varName(a.name)] ?? "") !== "").length;
  const head = useRef<HTMLHeadingElement>(null);
  const acted = useRef(false);
  useEffect(() => {
    if (acted.current) head.current?.focus({ preventScroll: true });
    acted.current = false;
  }, [st.at, st.done]);

  const go = (to: number, values = st.values) => {
    acted.current = true;
    const v = varsOf(asks, values);
    const list = asks.filter((a) => applies(a.showIf, v));
    if (to >= list.length) setSt({ values, at: st.at, done: true });
    else setSt({ values, at: varName(list[Math.max(0, to)].name), done: false });
  };
  const answer = (a: AskP, v: string, advance: boolean) => {
    const values = { ...st.values, [varName(a.name)]: v };
    if (advance) {
      // the next question after this one, among those that apply once this answer is in
      const v2 = varsOf(asks, values);
      const list = asks.filter((x) => applies(x.showIf, v2));
      const here = list.findIndex((x) => varName(x.name) === varName(a.name));
      go(here + 1, values);
    } else setSt({ ...st, values });
  };
  // Lines are worked out in order; a line can add earlier lines by their statement names (out1 + out2).
  const lineVars = linesVars(outs, vars);
  const lines = outs.filter((o) => applies(o.showIf, lineVars));
  // What goes into the PDF when it is a fillable form: each line's value, and each chosen option
  // (a box printed with that option's words).
  // A line that only copies a choice ("Authorised as" = the signer's role) ticks that choice's box like
  // the choice itself, and the choice isn't placed a second time.
  const selectOf = (o: OutcomeP) => {
    const f = text(o.formula).trim();
    return shown.find((a) => kindOf(a) === "select" && (varName(a.name) === f || a.alias === f));
  };
  const copied = new Set(lines.map(selectOf).filter(Boolean));
  const fill: FillLine[] = [
    ...lines.map((o) => ({ label: text(o.label), value: tryEvaluate(text(o.formula), lineVars).value, page: numOr(o.page), quote: text(o.quote), field: text(o.field) || undefined, ...(selectOf(o) ? { choice: true } : {}) })),
    ...shown.filter((a) => kindOf(a) === "select" && st.values[varName(a.name)] && !copied.has(a)).map((a) => ({ label: text(a.question), value: st.values[varName(a.name)], choice: true })),
    // the boxes of lines that don't apply stay blank and are not "left for you" (another ground's details)
    ...outs.filter((o) => !lines.includes(o) && text(o.field)).map((o) => ({ label: text(o.label), value: null, field: text(o.field) })),
  ];
  const fillKey = JSON.stringify(fill);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fillLines = useMemo(() => fill, [fillKey]);

  return (
    <div className={`mm-interview${st.done ? " is-done" : ""}${enter}`}>
      <RegisterCites cites={[...asks.filter((a) => text(a.quote)), ...outs]} />
      <div className="mm-interview__head">
        <h3 className="mm-h3">{title}</h3>
        {/* the questions that apply change with the answers, so no total that would jump ("1 of 10" -> "3 of 11") */}
        <span className="mm-meta mm-num">{st.done ? `${answered} answers` : `Question ${idx + 1}`}</span>
      </div>
      <div className="mm-wizard__segs mm-interview__segs" role="progressbar" aria-label={`${title} progress`} aria-valuemin={0} aria-valuemax={shown.length} aria-valuenow={st.done ? shown.length : idx}>
        {shown.map((a, k) => (
          <span key={varName(a.name)} className={st.done || k < idx ? "is-done" : undefined} aria-current={!st.done && k === idx ? "step" : undefined} />
        ))}
      </div>
      {st.done ? <FilledDoc title={title} lines={fillLines} /> : null}
      <div className="mm-interview__grid">
        <div className="mm-interview__main">
          {cur ? (
            <AskCard
              key={varName(cur.name)}
              a={cur}
              n={idx + 1}
              value={st.values[varName(cur.name)] ?? ""}
              headRef={head}
              onAnswer={(v, adv) => answer(cur, v, adv)}
              onBack={idx > 0 ? () => go(idx - 1) : undefined}
              onNext={() => go(idx + 1)}
              last={idx === shown.length - 1}
            />
          ) : (
            <div className="mm-interview__card mm-interview__card--done">
              <h4 ref={head} tabIndex={-1} className="mm-interview__q">
                {doneText || "Done. Copy these lines onto the form."}
              </h4>
              <ol className="mm-interview__answers">
                {shown.map((a, k) => {
                  const v = st.values[varName(a.name)] ?? "";
                  return (
                    <li key={varName(a.name)}>
                      <span>{text(a.question)}</span>
                      <button type="button" className="mm-linkbtn" onClick={() => go(k)} aria-label={`Change your answer to: ${text(a.question)}`}>
                        {shownValue(a, v)}
                      </button>
                    </li>
                  );
                })}
              </ol>
              <div className="mm-row">
                <CopyButton text={shown.map((a) => `${text(a.question)} ${shownValue(a, st.values[varName(a.name)] ?? "")}`).join("\n")} label="Copy answers" />
                <button type="button" className="mm-btn" onClick={() => go(Math.max(0, shown.length - 1))}>
                  <Icon name="left" />
                  Back
                </button>
                <button
                  type="button"
                  className="mm-btn mm-btn--quiet"
                  onClick={() => {
                    acted.current = true;
                    setSt({ values: {}, at: "", done: false });
                  }}
                >
                  <Icon name="undo" />
                  Start again
                </button>
              </div>
            </div>
          )}
        </div>
        {outs.length ? <Lines title={title} lines={lines} vars={lineVars} done={st.done} answered={answered} /> : null}
      </div>
    </div>
  );
}

function shownValue(a: AskP, v: string): string {
  if (v === "") return "Not answered";
  const kind = kindOf(a);
  if (kind === "yesno") return v === "yes" ? "Yes" : "No";
  if (kind === "number") return formatAmount(Number(v), text(a.unit));
  if (kind === "date") return dateShown(v);
  return v;
}

/** "2026-11-20" -> "20 Nov 2026" (as typed when it isn't a date) */
function dateShown(v: string): string {
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[3])} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1] ?? m[2]} ${m[1]}` : v;
}

function AskCard({
  a,
  n,
  value,
  headRef,
  onAnswer,
  onBack,
  onNext,
  last,
}: {
  a: AskP;
  n: number;
  value: string;
  headRef: React.RefObject<HTMLHeadingElement | null>;
  onAnswer: (v: string, advance: boolean) => void;
  onBack?: () => void;
  onNext: () => void;
  last: boolean;
}) {
  const id = useId();
  const kind = kindOf(a);
  const quote = text(a.quote);
  const { weak } = useCite(quote ? a.page : undefined, quote, false);
  const unit = text(a.unit);
  const lead = unitLeads(unit);
  const [draft, setDraft] = useState(value);
  const opts = strings(a.options);
  return (
    <div className={`mm-interview__card${weak ? " is-unverified" : ""}`}>
      <div className="mm-interview__num" aria-hidden="true">
        {n}
      </div>
      <h4 ref={headRef} tabIndex={-1} className="mm-interview__q" id={`${id}-q`}>
        {text(a.question)}
      </h4>
      {text(a.help) ? <p className="mm-interview__help">{text(a.help)}</p> : null}
      {kind === "yesno" ? (
        <div className="mm-interview__opts mm-interview__opts--two" role="group" aria-labelledby={`${id}-q`}>
          {["yes", "no"].map((o) => (
            <button key={o} type="button" className="mm-interview__opt" aria-pressed={value === o} onClick={() => onAnswer(o, true)}>
              {o === "yes" ? "Yes" : "No"}
            </button>
          ))}
        </div>
      ) : kind === "select" ? (
        <div className="mm-interview__opts" role="group" aria-labelledby={`${id}-q`}>
          {opts.map((o) => (
            <button key={o} type="button" className="mm-interview__opt" aria-pressed={value === o} onClick={() => onAnswer(o, true)}>
              {o}
            </button>
          ))}
        </div>
      ) : (
        <form
          className="mm-interview__num-in"
          onSubmit={(e) => {
            e.preventDefault();
            onAnswer(draft, true);
          }}
        >
          {kind === "number" ? (
            <span className={`mm-affix${unit && !lead ? " mm-affix--unit" : ""}`}>
              {lead ? <span className="mm-affix__lead">{unit}</span> : null}
              <input
                id={id}
                className={`mm-input mm-input--num${lead ? "" : " mm-input--plain"}`}
                type="number"
                inputMode="decimal"
                min={0}
                value={draft}
                aria-labelledby={`${id}-q`}
                autoFocus={false}
                onChange={(e) => {
                  setDraft(e.target.value);
                  onAnswer(e.target.value, false);
                }}
              />
              {unit && !lead ? <span className="mm-affix__unit">{unit}</span> : null}
            </span>
          ) : (
            <input
              id={id}
              className={`mm-input mm-interview__text${kind === "date" ? " mm-interview__text--date" : ""}`}
              type={kind === "date" ? "date" : "text"}
              autoComplete="off"
              spellCheck={false}
              value={draft}
              aria-labelledby={`${id}-q`}
              onChange={(e) => {
                setDraft(e.target.value);
                onAnswer(e.target.value, false);
              }}
            />
          )}
          <button type="submit" className="mm-btn mm-btn--primary mm-btn--lg">
            {draft === "" ? (kind === "number" ? "None, next" : "Skip") : "Next"}
            <Icon name="right" />
          </button>
        </form>
      )}
      <div className="mm-interview__foot">
        {onBack ? (
          <button type="button" className="mm-btn mm-btn--quiet" onClick={onBack}>
            <Icon name="left" />
            Back
          </button>
        ) : (
          <span />
        )}
        {quote ? <Cite page={a.page} quote={quote} register={false} /> : null}
        {(kind === "yesno" || kind === "select") && value ? (
          <button type="button" className="mm-btn mm-btn--quiet" onClick={onNext}>
            {last ? "See my lines" : "Next"}
            <Icon name="right" />
          </button>
        ) : null}
      </div>
    </div>
  );
}

const lineShown = (o: OutcomeP, v: Value | null) =>
  v == null ? "—" : typeof v === "boolean" ? (v ? "check the box" : "leave blank") : typeof v === "number" ? formatAmount(v, text(o.unit)) : dateShown(String(v));
/** A line counts as filled when it puts something on the form: a ticked box, an amount, a word. */
const isFilled = (v: Value | null) => v === true || (typeof v === "number" && v !== 0) || (typeof v === "string" && v.trim() !== "");

/**
 * The form's lines as they stand: a checkbox line is a box, an amount line a figure, each with its
 * source. On phones the list folds into a bar pinned under the tabs ("Your lines, 3 filled" and the
 * line that just changed), so the form filling in stays in view; tapping it opens the list.
 */
function Lines({ title, lines, vars, done, answered }: { title: string; lines: OutcomeP[]; vars: Record<string, Value>; done: boolean; answered: number }) {
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const listId = useId();
  const values = lines.map((o) => ({ o, v: tryEvaluate(text(o.formula), vars) }));
  const copy = values.map(({ o, v }) => `${text(o.label)}: ${lineShown(o, v.value)}`).join("\n");
  const filled = values.filter(({ v }) => isFilled(v.value)).length;
  // The line the last answer changed, for the folded bar.
  const prev = useRef<Map<string, string> | null>(null);
  const [latest, setLatest] = useState<{ label: string; value: string } | null>(null);
  const key = values.map(({ o, v }) => `${text(o.label)}=${lineShown(o, v.value)}`).join("|");
  useEffect(() => {
    const now = new Map(values.map(({ o, v }) => [text(o.label), lineShown(o, v.value)] as [string, string]));
    const before = prev.current;
    prev.current = now;
    if (!before) return;
    const changed = values.find(({ o, v }) => isFilled(v.value) && before.get(text(o.label)) !== now.get(text(o.label)));
    if (changed) setLatest({ label: text(changed.o.label), value: lineShown(changed.o, changed.v.value) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const short = (label: string) => label.split(":")[0].trim();
  return (
    <aside className={`mm-interview__lines${done ? " is-final" : ""}${open ? " is-open" : ""}`} aria-label={`Your lines for ${title}`}>
      <button type="button" className="mm-interview__linesbar" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((v) => !v)}>
        <span className="mm-interview__linesbar-count">
          <span className="mm-label">Your lines</span>
          <span className="mm-num">{filled ? `${filled} filled` : "none yet"}</span>
        </span>
        {latest && !open ? (
          <span className="mm-interview__linesbar-last" key={`${latest.label}=${latest.value}`}>
            <span>{short(latest.label)}</span>
            <strong className="mm-num">{latest.value}</strong>
          </span>
        ) : (
          <span className="mm-interview__linesbar-last mm-meta">{open ? "Hide" : "Show all"}</span>
        )}
        <Icon name="right" className="mm-icon--sm mm-interview__linesbar-icon" />
      </button>
      <div className="mm-interview__lines-head">
        <span className="mm-label">{done ? "Your lines" : answered ? "Your lines so far" : "Your lines will appear here"}</span>
        {done ? (
          <button type="button" className="mm-btn mm-btn--sm mm-btn--ink" onClick={() => void navigator.clipboard?.writeText(copy).then(() => setCopied(true))}>
            {copied ? "Copied" : "Copy"}
          </button>
        ) : null}
      </div>
      <ol className="mm-interview__line-list" id={listId} aria-live="polite">
        {values.map(({ o, v }, i) => (
          <Line key={i} o={o} value={v.value} error={v.error} copy={done && isFilled(v.value) ? lineShown(o, v.value) : null} />
        ))}
      </ol>
    </aside>
  );
}

/** Copies a line or the answers; says so for a moment. */
export function CopyButton({ text: value, label, icon }: { text: string; label: string; icon?: boolean }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button
      type="button"
      className={`mm-btn mm-btn--quiet${icon ? " mm-btn--icon mm-btn--sm mm-copy" : ""}`}
      aria-label={icon ? label : undefined}
      title={icon ? label : undefined}
      onClick={() => void navigator.clipboard?.writeText(value).then(() => setDone(true))}
    >
      <Icon name={done ? "check" : "copy"} className="mm-icon--sm" />
      {icon ? null : done ? "Copied" : label}
    </button>
  );
}

function Line({ o, value, error, copy }: { o: OutcomeP; value: Value | null; error: string | null; copy?: string | null }) {
  const { doc } = useDoc();
  const cite = useCite(o.page, o.quote, false);
  const pageText = (doc?.pages.find((p) => p.n === (cite.match.page ?? cite.match.cited))?.text ?? "").replace(/,(?=\d{3})/g, "");
  const formula = text(o.formula);
  // a constant of the line's arithmetic must be printed on its page (0 and 1 are arithmetic, not rules)
  const unbacked = useMemo(() => formulaNumbers(formula).filter((n) => n !== 0 && n !== 1 && !printedOn(n, pageText)), [formula, pageText]);
  useEffect(() => {
    if (error) devNote(`Interview line "${text(o.label)}": ${error}`);
    if (unbacked.length) devNote(`Interview line "${text(o.label)}": constants not on the cited page`, unbacked);
  }, [error, unbacked.join(), o.label]);
  const unit = text(o.unit);
  const weak = cite.weak || unbacked.length > 0;
  const shown =
    value == null || value === "" ? (
      <span className="mm-interview__val is-empty">—</span>
    ) : typeof value === "boolean" ? (
      <span className={`mm-interview__box${value ? " is-on" : ""}`}>
        <span className="mm-interview__tick" aria-hidden="true">
          {value ? <Icon name="check" className="mm-icon--sm" /> : null}
        </span>
        {value ? "Check the box" : "Leave blank"}
      </span>
    ) : (
      <span className={`mm-interview__val${typeof value === "number" ? " mm-num" : " mm-interview__val--text"}`}>{typeof value === "number" ? formatAmount(Math.round(value * 100) / 100, unit) : dateShown(value)}</span>
    );
  return (
    <li className={`mm-interview__line${weak ? " is-unverified" : ""}`}>
      <span className="mm-interview__line-label">{text(o.label)}</span>
      {shown}
      <span className="mm-interview__line-src">
        {copy ? <CopyButton text={copy} label={`Copy ${text(o.label).split(":")[0]}: ${copy}`} icon /> : null}
        <Cite page={o.page} quote={o.quote} register={false} />
        {unbacked.length ? <span className="mm-tag mm-tag--warning">Check against the form</span> : null}
      </span>
    </li>
  );
}
