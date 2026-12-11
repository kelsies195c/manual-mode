"use client";
// Quiz: practice questions on what the document says, one at a time. Every question carries the
// page and the document's own words that give its answer; after each answer the app shows them
// (verified against the PDF like every quote). Wrong answers go to a "Mistakes to revise" list that
// is saved with the app, and a revision round asks only those again.

import { useEffect, useMemo, useRef } from "react";
import { keysOf, usePersisted } from "@/lib/persist";
import { strings, subs, text } from "@/lib/sub";
import { useEnter } from "@/lib/app-chrome";
import { contentWords, normalizeQuote, stem } from "@/lib/verify";
import { Icon } from "../Icon";
import { CiteLine, RegisterCites, useWeak } from "./Cite";

interface QuestionP {
  question?: unknown;
  choices?: unknown;
  answer?: unknown;
  explain?: unknown;
  page?: unknown;
  quote?: unknown;
  topic?: unknown;
}

interface Q {
  key: string;
  p: QuestionP;
  /** the choices in the order shown (shuffled once, the same way every time) */
  choices: string[];
  right: number;
}

interface QuizState {
  /** keys of the questions of this round, in order */
  round: string[];
  at: number;
  /** choice picked per question key in this round (index into Q.choices) */
  picks: Record<string, number>;
  /** questions answered wrong and not yet answered right since */
  revise: string[];
  /** questions ever answered right */
  known: string[];
  mode: "all" | "revise";
}

const LETTERS = "ABCDEFGH";

/** A short stable hash (FNV-1a) for keys and the fixed shuffle. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** The same order for the same question every time, but not the order the document's author wrote. */
function shuffled(items: string[], seed: number): string[] {
  const out = [...items];
  let x = seed || 1;
  for (let i = out.length - 1; i > 0; i--) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    const j = (x >>> 0) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The correct choice: the answer copied from the choices (case, spacing and punctuation ignored), else a 0-based index. */
function rightIndex(choices: string[], answer: unknown): number {
  const a = normalizeQuote(text(answer));
  if (a) {
    const exact = choices.findIndex((c) => normalizeQuote(c) === a);
    if (exact >= 0) return exact;
    const inside = choices.filter((c) => normalizeQuote(c).includes(a) || a.includes(normalizeQuote(c)));
    if (inside.length === 1) return choices.indexOf(inside[0]);
  }
  if (typeof answer === "number" && Number.isInteger(answer) && answer >= 0 && answer < choices.length) return answer;
  // the answer reworded by a word ("then" for "and"): the one choice with nearly all the same words
  const words = (t: string) => new Set(contentWords(t).map(stem));
  const aw = words(text(answer));
  if (aw.size >= 2) {
    const score = choices.map((c) => {
      const cw = words(c);
      const both = [...cw].filter((w) => aw.has(w)).length;
      return both / Math.max(cw.size, aw.size);
    });
    const best = Math.max(...score);
    if (best >= 0.75 && score.filter((x) => x >= best - 0.25).length === 1) return score.indexOf(best);
  }
  return -1;
}

export function QuizView({ title, questions, intro, sid }: { title: string; questions: unknown; intro?: string; sid?: string }) {
  const enter = useEnter();
  const all = useMemo<Q[]>(() => {
    const out: Q[] = [];
    const seen = new Set<string>();
    for (const p of subs<QuestionP>(questions)) {
      const raw = [...new Set(strings(p.choices).map((c) => c.trim()).filter(Boolean))];
      const right = rightIndex(raw, p.answer);
      // A question with no answer among its choices can't be marked: it isn't asked.
      if (raw.length < 2 || right < 0 || !text(p.question)) continue;
      let key = `q${hash(text(p.question)).toString(36)}`;
      while (seen.has(key)) key += "x";
      seen.add(key);
      const choices = shuffled(raw, hash(text(p.question)));
      out.push({ key, p, choices, right: choices.indexOf(raw[right]) });
    }
    return out;
  }, [questions]);
  const byKey = useMemo(() => new Map(all.map((q) => [q.key, q])), [all]);
  const allKeys = all.map((q) => q.key);
  const [st, setSt] = usePersisted<QuizState>(keysOf("quiz", title, sid), undefined, { round: [], at: 0, picks: {}, revise: [], known: [], mode: "all" });
  // The round holds the questions that exist now (a "Change it" may add or remove some).
  const round = (st.round.length ? st.round : allKeys).filter((k) => byKey.has(k));
  const roundKeys = round.length ? round : allKeys;
  const total = roundKeys.length;
  const at = Math.min(st.at, total);
  const done = total > 0 && at >= total;
  const q = byKey.get(roundKeys[at]);
  const picked = q ? st.picks[q.key] : undefined;
  const answered = picked != null;
  const rightSoFar = roundKeys.filter((k) => st.picks[k] != null && st.picks[k] === byKey.get(k)?.right).length;
  const wrongSoFar = roundKeys.filter((k) => st.picks[k] != null && st.picks[k] !== byKey.get(k)?.right).length;
  const revise = st.revise.filter((k) => byKey.has(k));
  const card = useRef<HTMLDivElement>(null);
  const acted = useRef(false);

  const pick = (i: number) => {
    if (!q || answered) return;
    const ok = i === q.right;
    setSt((s) => ({
      ...s,
      round: roundKeys,
      picks: { ...s.picks, [q.key]: i },
      revise: ok ? s.revise.filter((k) => k !== q.key) : s.revise.includes(q.key) ? s.revise : [...s.revise, q.key],
      known: ok && !s.known.includes(q.key) ? [...s.known, q.key] : s.known,
    }));
  };
  const next = () => {
    acted.current = true;
    setSt((s) => ({ ...s, round: roundKeys, at: Math.min(total, at + 1) }));
  };
  const back = () => {
    acted.current = true;
    setSt((s) => ({ ...s, round: roundKeys, at: Math.max(0, at - 1) }));
  };
  const start = (mode: "all" | "revise") => {
    acted.current = true;
    const keys = mode === "revise" && revise.length ? revise : allKeys;
    setSt((s) => ({ ...s, mode: mode === "revise" && revise.length ? "revise" : "all", round: keys, at: 0, picks: {} }));
  };
  useEffect(() => {
    if (acted.current) card.current?.querySelector<HTMLElement>("[data-quiz-focus]")?.focus({ preventScroll: true });
    acted.current = false;
  }, [at, st.mode, done]);

  if (!all.length) return null;
  const reviseMode = st.mode === "revise" && st.round.length > 0;

  return (
    <div
      className={`mm-quiz${enter}`}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest("input,textarea,select")) return;
        if (done || !q) return;
        const k = e.key.toUpperCase();
        const n = /^[1-8]$/.test(k) ? Number(k) - 1 : LETTERS.indexOf(k);
        if (!answered && n >= 0 && n < q.choices.length && k.length === 1) {
          e.preventDefault();
          pick(n);
        } else if (answered && (e.key === "Enter" || e.key === "ArrowRight")) {
          e.preventDefault();
          next();
        } else if (e.key === "ArrowLeft" && at > 0) back();
      }}
    >
      <RegisterCites cites={all.map((x) => x.p)} />
      <div className="mm-quiz__head">
        <div className="mm-stack mm-stack--sm">
          <h3 className="mm-h3">{title}</h3>
          {intro ? <p className="mm-quiz__intro">{intro}</p> : null}
        </div>
        <div className="mm-quiz__score" aria-label={`${rightSoFar} right, ${wrongSoFar} wrong so far`}>
          <span className="mm-quiz__tally is-right">
            <Icon name="check" className="mm-icon--sm" />
            {rightSoFar}
          </span>
          <span className="mm-quiz__tally is-wrong">
            <Icon name="x" className="mm-icon--sm" />
            {wrongSoFar}
          </span>
        </div>
      </div>
      <div className="mm-quiz__segs" role="progressbar" aria-label={`${title} progress`} aria-valuemin={0} aria-valuemax={total} aria-valuenow={at} aria-valuetext={done ? "Finished" : `Question ${at + 1} of ${total}`}>
        {roundKeys.map((k, i) => {
          const p = st.picks[k];
          const cls = p == null ? undefined : p === byKey.get(k)?.right ? "is-right" : "is-wrong";
          return <span key={k} className={cls} aria-current={i === at && !done ? "step" : undefined} />;
        })}
      </div>

      <div ref={card}>
        {done ? (
          <Finish total={total} right={rightSoFar} reviseMode={reviseMode} revise={revise.length} onRevise={() => start("revise")} onAgain={() => start("all")} />
        ) : q ? (
          <QuestionCard key={`${st.mode}-${q.key}`} q={q} n={at + 1} total={total} picked={picked} onPick={pick} reviseMode={reviseMode} />
        ) : null}
      </div>

      {!done && q ? (
        <div className="mm-quiz__nav">
          <button type="button" className="mm-btn mm-btn--lg" disabled={at === 0} onClick={back}>
            <Icon name="left" />
            Back
          </button>
          <span className="mm-quiz__hint mm-meta">{answered ? "Enter for the next question" : `Press ${q.choices.map((_, i) => LETTERS[i]).join(", ")} or tap an answer`}</span>
          <button type="button" className={`mm-btn mm-btn--lg${answered ? " mm-btn--primary" : ""}`} onClick={next}>
            {answered ? (at === total - 1 ? "See my score" : "Next question") : "Skip"}
            <Icon name="right" />
          </button>
        </div>
      ) : null}

      {revise.length ? <Revise keys={revise} byKey={byKey} onPractise={() => start("revise")} busy={reviseMode && !done} /> : null}
    </div>
  );
}

function QuestionCard({ q, n, total, picked, onPick, reviseMode }: { q: Q; n: number; total: number; picked?: number; onPick: (i: number) => void; reviseMode: boolean }) {
  const weak = useWeak(q.p.page, q.p.quote);
  const answered = picked != null;
  const ok = answered && picked === q.right;
  const explain = text(q.p.explain);
  return (
    <div className={`mm-quiz__card${weak ? " is-unverified" : ""}`}>
      <div className="mm-quiz__meta">
        <span className="mm-meta mm-num">
          {reviseMode ? "Revising · " : ""}Question {n} of {total}
        </span>
        {text(q.p.topic) ? <span className="mm-tag">{text(q.p.topic)}</span> : null}
      </div>
      <h4 className="mm-quiz__q" tabIndex={-1} data-quiz-focus>
        {text(q.p.question)}
      </h4>
      <div className="mm-quiz__choices" role="group" aria-label="Answers">
        {q.choices.map((c, i) => {
          const state = !answered ? "" : i === q.right ? " is-right" : i === picked ? " is-wrong" : " is-dim";
          return (
            <button key={i} type="button" className={`mm-quiz__choice${state}`} aria-pressed={picked === i} aria-disabled={answered || undefined} onClick={() => onPick(i)}>
              <span className="mm-quiz__key" aria-hidden="true">
                {answered && i === q.right ? <Icon name="check" className="mm-icon--sm" /> : answered && i === picked ? <Icon name="x" className="mm-icon--sm" /> : LETTERS[i]}
              </span>
              <span className="mm-quiz__label">{c}</span>
            </button>
          );
        })}
      </div>
      {answered ? (
        <div className={`mm-quiz__verdict${ok ? " is-right" : " is-wrong"}`} role="status">
          <p className="mm-quiz__verdict-head">{ok ? "Right." : <>Not quite. The answer is <b>{q.choices[q.right]}</b>.</>}</p>
          {explain && normalizeQuote(explain) !== normalizeQuote(text(q.p.quote)) ? <p className="mm-quiz__explain">{explain}</p> : null}
          <div className="mm-quiz__source">
            <span className="mm-label">What the document says</span>
            <CiteLine page={q.p.page} quote={q.p.quote} register={false} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Finish({ total, right, reviseMode, revise, onRevise, onAgain }: { total: number; right: number; reviseMode: boolean; revise: number; onRevise: () => void; onAgain: () => void }) {
  const pct = total ? Math.round((right / total) * 100) : 0;
  return (
    <div className="mm-quiz__card mm-quiz__finish">
      <div className="mm-quiz__big mm-num" aria-hidden="true">
        {right}
        <small>/ {total}</small>
      </div>
      <h4 className="mm-quiz__q" tabIndex={-1} data-quiz-focus>
        {reviseMode ? (revise ? `${right} of ${total} mistakes fixed.` : "Every mistake fixed.") : pct === 100 ? "Every question right." : `${right} of ${total} right (${pct}%).`}
      </h4>
      <p className="mm-quiz__intro">{revise ? `${revise} ${revise === 1 ? "question is" : "questions are"} on your list to revise below.` : "Nothing left to revise."}</p>
      <div className="mm-row mm-quiz__again">
        {revise ? (
          <button type="button" className="mm-btn mm-btn--primary mm-btn--lg" onClick={onRevise}>
            Practise my {revise} {revise === 1 ? "mistake" : "mistakes"}
            <Icon name="right" />
          </button>
        ) : null}
        <button type="button" className={`mm-btn mm-btn--lg${revise ? "" : " mm-btn--primary"}`} onClick={onAgain}>
          <Icon name="undo" />
          All questions again
        </button>
      </div>
    </div>
  );
}

function Revise({ keys, byKey, onPractise, busy }: { keys: string[]; byKey: Map<string, Q>; onPractise: () => void; busy: boolean }) {
  return (
    <details className="mm-quiz__revise" open>
      <summary>
        <span className="mm-quiz__revise-n mm-num">{keys.length}</span>
        Mistakes to revise
      </summary>
      <ol className="mm-quiz__revise-list">
        {keys.map((k) => {
          const q = byKey.get(k)!;
          return (
            <li key={k}>
              <p className="mm-quiz__revise-q">{text(q.p.question)}</p>
              <p className="mm-quiz__revise-a">
                <Icon name="check" className="mm-icon--sm" /> {q.choices[q.right]}
              </p>
              <CiteLine page={q.p.page} quote={q.p.quote} register={false} />
            </li>
          );
        })}
      </ol>
      {!busy ? (
        <button type="button" className="mm-btn mm-btn--ink" onClick={onPractise}>
          Practise these {keys.length}
          <Icon name="right" />
        </button>
      ) : null}
    </details>
  );
}
