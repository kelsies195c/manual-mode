"use client";
// Interview: a form or worksheet turned into questions, one at a time, that skip what doesn't apply
// (showIf) and end in the lines the person writes on the form. Each line is the document's own
// arithmetic over the answers (same safe evaluator as Calculator); a line whose formula uses a number
// that isn't on its cited page is flagged, like a Calculator's. The lines update live beside the
// questions, so the reader sees the form fill in as they answer.
// A box that asks for one of the person's own details (their name, address, postcode, email) starts
// filled from "Your details" (lib/profile.ts), marked as such and editable, so the filled PDF has it.

import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { formulaNumbers, printedOn, tryEvaluate, type Value } from "@/lib/expr";
import { keysOf, usePersisted } from "@/lib/persist";
import { numOr, strings, text } from "@/lib/sub";
import { useCite, useDoc } from "@/lib/doc-context";
import { useChrome, useEnter } from "@/lib/app-chrome";
import { devNote, formatAmount, unitLeads } from "@/lib/format";
import { Icon } from "../Icon";
import { Cite, RegisterCites } from "./Cite";
import { FilledDoc } from "./FilledDoc";
import { DateInput } from "./DateInput";
import { groupSteps } from "@/lib/steps";
import type { FillLine } from "@/lib/fill";
import { useProfile, valueFor, wantsOf, type Profile } from "@/lib/profile";
import type { PageInfo } from "@/lib/pdf";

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
  /** the step this question is asked in: questions with the same group are one step, under this question */
  group?: unknown;
  /** an example answer, shown in the empty box */
  example?: unknown;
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

/**
 * The steps the person goes through: questions that share a group are one step, asked together under
 * the group's question at the place of the first of them ("Who are the two parties?": the provider,
 * the customer); every other question is a step of its own. Old programs have no groups: one question
 * per step, as before.
 */
interface StepT {
  key: string;
  group: string;
  asks: AskP[];
}
function stepsOf(shown: AskP[]): StepT[] {
  return groupSteps(shown, (a) => text(a.group)).map((g) => ({ key: varName(g.items[0].name), group: g.group, asks: g.items }));
}
const stepIndex = (steps: StepT[], at: string) => Math.max(0, steps.findIndex((s) => s.asks.some((a) => varName(a.name) === at)));
/** one question on its own: answered with one tap, the step moves on */
const single = (s: StepT) => s.asks.length === 1 && (!s.group || s.group.toLowerCase() === text(s.asks[0].question).trim().toLowerCase());

/**
 * The answers Your details give: a text box (or a date of birth) whose printed label, else its
 * question, asks for one of the person's details. A detail two questions of one step ask for (two
 * parties' names) is left to the person, as on the PDF.
 */
function detailAnswers(asks: AskP[], printedOf: (a: AskP) => string, p: Profile, pages: PageInfo[]): Record<string, string> {
  const want = asks
    .filter((a) => kindOf(a) === "text" || kindOf(a) === "date")
    .map((a) => {
      const label = printedOf(a).replace(/^[\d.\s]+/, "") || text(a.question);
      const w = wantsOf(label) ?? wantsOf(text(a.question));
      return w && (kindOf(a) === "text") !== (w === "dob") ? { a, w, label } : null;
    })
    .filter((x): x is { a: AskP; w: NonNullable<ReturnType<typeof wantsOf>>; label: string } => !!x);
  const out: Record<string, string> = {};
  for (const x of want) {
    if (want.some((y) => y !== x && y.w === x.w && text(y.a.group) === text(x.a.group))) continue;
    const v = valueFor(x.w, p, x.label, pages);
    if (v) out[varName(x.a.name)] = x.w === "dob" ? p.dob : v;
  }
  return out;
}

/** The question Ask opened ("What if I paid already?" opens "Which ground applies?" on ground D). */
const SpotContext = createContext<{ ask: string; option?: string } | null>(null);

export function InterviewView({ title, questions, results, doneText, sid }: { title: string; questions: unknown; results?: unknown; doneText?: string; sid?: string }) {
  const asks = asksOf(questions);
  const outs = elements<OutcomeP>(results, "Outcome").filter((o) => text(o.label));
  const enter = useEnter();
  const [saved, setSt] = usePersisted<{ values: Record<string, string>; at: string; done: boolean }>(keysOf("interview", title, sid), undefined, { values: {}, at: "", done: false });
  // the printed label of the box an answer goes into: the line that copies it, else its quote
  const printedOf = (a: AskP): string => {
    const own = [varName(a.name), a.alias].filter(Boolean);
    const o = outs.find((x) => own.includes(text(x.formula).trim()));
    const label = text(o?.label) || (text(a.quote).length <= 80 ? text(a.quote) : "");
    const flat = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    return label && flat(label) !== flat(text(a.question)) ? label.replace(/[\s:]+$/, "") : "";
  };
  // Your details fill the boxes that ask for them until the person answers otherwise
  const profile = useProfile();
  const { doc, fields } = useDoc();
  const mine = detailAnswers(asks, printedOf, profile, doc?.pages ?? []);
  const st = { ...saved, values: { ...Object.fromEntries(Object.entries(mine).filter(([k]) => !(k in saved.values))), ...saved.values } };
  const fromMe = (a: AskP) => !!mine[varName(a.name)] && st.values[varName(a.name)] === mine[varName(a.name)];
  const vars = varsOf(asks, st.values);
  // Only the questions that apply to the answers so far, in the form's order, as steps.
  const shown = asks.filter((a) => applies(a.showIf, vars));
  const steps = stepsOf(shown);
  const idx = stepIndex(steps, st.at);
  const cur = st.done ? null : steps[idx];
  const answered = shown.filter((a) => (st.values[varName(a.name)] ?? "") !== "").length;
  const grouped = asks.some((a) => text(a.group).trim());
  const head = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const acted = useRef(false);
  useEffect(() => {
    if (acted.current) {
      // finished: the filled document comes into view (on a phone it is above the answers list)
      if (st.done) {
        const to = root.current?.querySelector<HTMLElement>(".mm-filled") ?? root.current;
        to?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      }
      head.current?.focus({ preventScroll: true });
    }
    acted.current = false;
  }, [st.at, st.done]);

  const stepsFor = (values: Record<string, string>) => {
    const v = varsOf(asks, values);
    return stepsOf(asks.filter((a) => applies(a.showIf, v)));
  };
  const go = (to: number, values = st.values) => {
    acted.current = true;
    const list = stepsFor(values);
    if (to >= list.length) setSt({ values, at: st.at, done: true });
    else setSt({ values, at: list[Math.max(0, to)].key, done: false });
  };
  const answer = (a: AskP, v: string, advance: boolean) => {
    const values = { ...st.values, [varName(a.name)]: v };
    if (advance) {
      // the next step after this one, among those that apply once this answer is in
      const list = stepsFor(values);
      go(stepIndex(list, varName(a.name)) + 1, values);
    } else setSt({ ...st, values });
  };
  // Ask opened a question of this interview: go to its step (a finished interview stays finished and
  // marks the answer in its list) and mark the question and the choice that answers.
  const { spot, building } = useChrome();
  const [spotted, setSpotted] = useState<{ ask: string; option?: string } | null>(null);
  useEffect(() => {
    if (!spot || spot.type !== "Ask" || spot.part !== sid || !spot.item) return setSpotted(null);
    const ask = spot.item;
    setSpotted({ ask, option: spot.option });
    const k = steps.findIndex((x) => x.asks.some((a) => varName(a.name) === ask));
    if (k >= 0 && !st.done && k !== idx) setSt({ ...saved, at: steps[k].key, done: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot?.nonce]);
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
  // a line that only copies an answer Your details gave
  const lineFromMe = (o: OutcomeP) => {
    const f = text(o.formula).trim();
    const a = asks.find((x) => varName(x.name) === f || x.alias === f);
    return !!a && fromMe(a);
  };
  const fill: FillLine[] = [
    ...lines.map((o) => ({ label: text(o.label), value: tryEvaluate(text(o.formula), lineVars).value, page: numOr(o.page), quote: text(o.quote), field: text(o.field) || undefined, unit: text(o.unit) || undefined, ...(selectOf(o) ? { choice: true } : {}), ...(lineFromMe(o) ? { mine: true } : {}) })),
    ...shown.filter((a) => kindOf(a) === "select" && st.values[varName(a.name)] && !copied.has(a)).map((a) => ({ label: text(a.question), value: st.values[varName(a.name)], choice: true })),
    // the boxes of lines that don't apply stay blank and are not "left for you" (another ground's details)
    ...outs.filter((o) => !lines.includes(o) && text(o.field)).map((o) => ({ label: text(o.label), value: null, field: text(o.field), off: true })),
    // a choice the person's path skips (the filing status on an exempt W-4): its boxes are not left for them
    ...asks.filter((a) => kindOf(a) === "select" && !shown.includes(a)).map((a) => ({ label: text(a.question), value: null, choice: true, off: true, options: strings(a.options) })),
  ];
  const fillKey = JSON.stringify(fill);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fillLines = useMemo(() => fill, [fillKey]);
  // the filled PDF shows above, so the answers list is a record, not lines to copy
  const pdfFill = fields.length > 0 && fill.some((f) => f.field);

  // Still streaming and no question written yet: not the finished card, a note that they are coming.
  if (!asks.length && building)
    return (
      <div className={`mm-interview${enter}`} aria-busy="true">
        <div className="mm-interview__head">
          <h3 className="mm-h3">{title}</h3>
        </div>
        <p className="mm-meta">Writing the first questions…</p>
      </div>
    );

  return (
    <SpotContext.Provider value={spotted}>
    <div ref={root} className={`mm-interview${st.done ? " is-done" : ""}${enter}`}>
      <RegisterCites cites={[...asks.filter((a) => text(a.quote)), ...outs]} />
      <div className="mm-interview__head">
        <h3 className="mm-h3">{title}</h3>
        {/* the questions that apply change with the answers, so no total that would jump ("1 of 10" -> "3 of 11") */}
        <span className="mm-meta mm-num">{st.done ? `${answered} ${answered === 1 ? "answer" : "answers"}` : grouped ? `Step ${idx + 1} of ${steps.length}` : `Question ${idx + 1}`}</span>
      </div>
      <div className="mm-wizard__segs mm-interview__segs" role="progressbar" aria-label={`${title} progress`} aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={st.done ? steps.length : idx}>
        {steps.map((x, k) => (
          <span key={x.key} className={st.done || k < idx ? "is-done" : undefined} aria-current={!st.done && k === idx ? "step" : undefined} />
        ))}
      </div>
      {st.done ? <FilledDoc title={title} lines={fillLines} /> : null}
      <div className="mm-interview__grid">
        <div className="mm-interview__main">
          {cur && single(cur) ? (
            <AskCard
              key={cur.key}
              a={cur.asks[0]}
              n={idx + 1}
              value={st.values[varName(cur.asks[0].name)] ?? ""}
              printed={printedOf(cur.asks[0])}
              mine={fromMe(cur.asks[0])}
              headRef={head}
              onAnswer={(v, adv) => answer(cur.asks[0], v, adv)}
              onBack={idx > 0 ? () => go(idx - 1) : undefined}
              onNext={() => go(idx + 1)}
              last={idx === steps.length - 1}
            />
          ) : cur ? (
            <StepCard
              key={cur.key}
              step={cur}
              n={idx + 1}
              values={st.values}
              printedOf={printedOf}
              fromMe={fromMe}
              headRef={head}
              onAnswer={(a, v) => answer(a, v, false)}
              onBack={idx > 0 ? () => go(idx - 1) : undefined}
              onNext={() => go(idx + 1)}
              last={idx === steps.length - 1}
            />
          ) : (
            <div className="mm-interview__card mm-interview__card--done">
              <h4 ref={head} tabIndex={-1} className="mm-interview__q">
                {doneText || (pdfFill ? "Your answers" : "Done. Copy these lines onto the form.")}
              </h4>
              <ol className="mm-interview__answers">
                {steps.flatMap((x, k) => [
                  ...(x.group && !single(x) ? [<li key={`${x.key}-h`} className="mm-interview__answers-step">{x.group}</li>] : []),
                  ...x.asks.map((a) => {
                    const v = st.values[varName(a.name)] ?? "";
                    return (
                      <li key={varName(a.name)} className={spotted?.ask === varName(a.name) ? "is-spot" : undefined}>
                        <span>{text(a.question)}</span>
                        <button type="button" className="mm-linkbtn" onClick={() => go(k)} aria-label={`Change your answer to: ${text(a.question)}`}>
                          {shownValue(a, v)}
                        </button>
                      </li>
                    );
                  }),
                ])}
              </ol>
              <div className="mm-row">
                <CopyButton text={shown.map((a) => `${text(a.question).replace(/[\s:?]+$/, "")}${/\?\s*$/.test(text(a.question)) ? "?" : ":"} ${shownValue(a, st.values[varName(a.name)] ?? "")}`).join("\n")} label="Copy answers" />
                <button type="button" className="mm-btn" onClick={() => go(Math.max(0, steps.length - 1))}>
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
    </SpotContext.Provider>
  );
}

/** The mark on an answer Your details gave (it stays editable like any other). */
function FromDetails() {
  return (
    <span className="mm-interview__mine">
      <Icon name="user" className="mm-icon--sm" />
      From your details
    </span>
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
  printed,
  mine,
  headRef,
  onAnswer,
  onBack,
  onNext,
  last,
}: {
  a: AskP;
  n: number;
  value: string;
  printed?: string;
  mine?: boolean;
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
  const sp = useContext(SpotContext);
  const marked = sp?.ask === varName(a.name);
  return (
    <div className={`mm-interview__card${weak ? " is-unverified" : ""}${marked ? " is-spot" : ""}`}>
      <div className="mm-interview__num" aria-hidden="true">
        {n}
      </div>
      <h4 ref={headRef} tabIndex={-1} className="mm-interview__q" id={`${id}-q`}>
        {text(a.question)}
      </h4>
      {printed ? <p className="mm-interview__printed">On the form: “{printed}”</p> : null}
      {text(a.help) ? <p className="mm-interview__help">{text(a.help)}</p> : null}
      {mine && draft === value ? <FromDetails /> : null}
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
            <button key={o} type="button" className={`mm-interview__opt${marked && sp?.option === o ? " is-spot" : ""}`} aria-pressed={value === o} onClick={() => onAnswer(o, true)}>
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
                placeholder={text(a.example) || undefined}
                aria-labelledby={`${id}-q`}
                autoFocus={false}
                onChange={(e) => {
                  setDraft(e.target.value);
                  onAnswer(e.target.value, false);
                }}
              />
              {unit && !lead ? <span className="mm-affix__unit">{unit}</span> : null}
            </span>
          ) : kind === "date" ? (
            <DateInput
              id={id}
              className="mm-interview__date"
              value={draft}
              labelledBy={`${id}-q`}
              onChange={(v) => {
                setDraft(v);
                onAnswer(v, false);
              }}
            />
          ) : (
            <input
              id={id}
              className="mm-input mm-interview__text"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={draft}
              placeholder={text(a.example) ? `e.g. ${text(a.example)}` : undefined}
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

/**
 * A step of several questions the form prints together ("Who are the two parties?": the provider's
 * name, the customer's name), answered on one card: each box with its plain question, the label the
 * form prints for it, an example, and its page. Nothing moves on by itself; Next does.
 */
function StepCard({
  step,
  n,
  values,
  printedOf,
  fromMe,
  headRef,
  onAnswer,
  onBack,
  onNext,
  last,
}: {
  step: StepT;
  n: number;
  values: Record<string, string>;
  printedOf: (a: AskP) => string;
  fromMe: (a: AskP) => boolean;
  headRef: React.RefObject<HTMLHeadingElement | null>;
  onAnswer: (a: AskP, v: string) => void;
  onBack?: () => void;
  onNext: () => void;
  last: boolean;
}) {
  const id = useId();
  const { matcher } = useDoc();
  const any = step.asks.some((a) => (values[varName(a.name)] ?? "") !== "");
  // the step's pages, for one quiet line under the question
  const help = [...new Set(step.asks.map((a) => text(a.help)).filter(Boolean))];
  const weak = step.asks.every((a) => text(a.quote) && matcher.match(numOr(a.page), text(a.quote)).status === "not-found");
  return (
    <form
      className={`mm-interview__card mm-interview__card--step${weak ? " is-unverified" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        onNext();
      }}
    >
      <div className="mm-interview__num" aria-hidden="true">
        {n}
      </div>
      <h4 ref={headRef} tabIndex={-1} className="mm-interview__q" id={`${id}-q`}>
        {step.group}
      </h4>
      {help.length === 1 ? <p className="mm-interview__help">{help[0]}</p> : null}
      <div className="mm-interview__fields">
        {step.asks.map((a) => (
          <StepField key={varName(a.name)} a={a} value={values[varName(a.name)] ?? ""} printed={printedOf(a)} mine={fromMe(a)} ownHelp={help.length > 1} onAnswer={(v) => onAnswer(a, v)} />
        ))}
      </div>
      <div className="mm-interview__foot">
        {onBack ? (
          <button type="button" className="mm-btn mm-btn--quiet" onClick={onBack}>
            <Icon name="left" />
            Back
          </button>
        ) : (
          <span />
        )}
        <button type="submit" className="mm-btn mm-btn--primary mm-btn--lg">
          {any ? (last ? "See my form" : "Next") : "Skip"}
          <Icon name="right" />
        </button>
      </div>
    </form>
  );
}

function StepField({ a, value, printed, mine, ownHelp, onAnswer }: { a: AskP; value: string; printed: string; mine: boolean; ownHelp: boolean; onAnswer: (v: string) => void }) {
  const id = useId();
  const kind = kindOf(a);
  const quote = text(a.quote);
  const { weak } = useCite(quote ? a.page : undefined, quote, false);
  const unit = text(a.unit);
  const lead = unitLeads(unit);
  const opts = strings(a.options);
  const example = text(a.example);
  const sp = useContext(SpotContext);
  const marked = sp?.ask === varName(a.name);
  return (
    <div className={`mm-interview__field${weak ? " is-unverified" : ""}${marked ? " is-spot" : ""}`} role={kind === "yesno" || kind === "select" ? "group" : undefined} aria-labelledby={`${id}-l`}>
      <div className="mm-interview__field-head">
        <label className="mm-interview__field-label" id={`${id}-l`} htmlFor={kind === "yesno" || kind === "select" ? undefined : id}>
          {text(a.question)}
        </label>
        {quote ? <Cite page={a.page} quote={quote} register={false} /> : null}
      </div>
      {printed ? <span className="mm-interview__printed">On the form: “{printed}”</span> : null}
      {ownHelp && text(a.help) ? <span className="mm-interview__help">{text(a.help)}</span> : null}
      {mine ? <FromDetails /> : null}
      {kind === "yesno" ? (
        <div className="mm-interview__opts mm-interview__opts--two mm-interview__opts--sm">
          {["yes", "no"].map((o) => (
            <button key={o} type="button" className="mm-interview__opt" aria-pressed={value === o} onClick={() => onAnswer(value === o ? "" : o)}>
              {o === "yes" ? "Yes" : "No"}
            </button>
          ))}
        </div>
      ) : kind === "select" ? (
        <div className="mm-interview__opts mm-interview__opts--sm">
          {opts.map((o) => (
            <button key={o} type="button" className={`mm-interview__opt${marked && sp?.option === o ? " is-spot" : ""}`} aria-pressed={value === o} onClick={() => onAnswer(value === o ? "" : o)}>
              {o}
            </button>
          ))}
        </div>
      ) : kind === "date" ? (
        <DateInput id={id} value={value} labelledBy={`${id}-l`} onChange={onAnswer} />
      ) : kind === "number" ? (
        <span className={`mm-affix mm-interview__field-num${unit && !lead ? " mm-affix--unit" : ""}`}>
          {lead ? <span className="mm-affix__lead">{unit}</span> : null}
          <input
            id={id}
            className={`mm-input mm-input--num${lead ? "" : " mm-input--plain"}`}
            type="number"
            inputMode="decimal"
            min={0}
            value={value}
            placeholder={example || undefined}
            onChange={(e) => onAnswer(e.target.value)}
          />
          {unit && !lead ? <span className="mm-affix__unit">{unit}</span> : null}
        </span>
      ) : (
        <input
          id={id}
          className="mm-input mm-interview__text"
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={value}
          placeholder={example ? `e.g. ${example}` : undefined}
          onChange={(e) => onAnswer(e.target.value)}
        />
      )}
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
        <span className="mm-label">{done ? "Your lines" : answered || filled ? "Your lines so far" : "Your lines will appear here"}</span>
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
