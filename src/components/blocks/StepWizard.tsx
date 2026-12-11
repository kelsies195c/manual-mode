"use client";
// StepWizard: numbered steps shown one at a time, with progress and keyboard navigation.

import { useEffect, useRef } from "react";
import { keyOf, usePersisted } from "@/lib/persist";
import { subs, text } from "@/lib/sub";
import { Cite, useWeak } from "./Cite";

interface StepP {
  title?: unknown;
  detail?: unknown;
  page?: unknown;
  quote?: unknown;
  caution?: unknown;
}

export function StepWizardView({ title, steps, doneText, current }: { title: string; steps: unknown; doneText?: string; current?: unknown }) {
  const list = subs<StepP>(steps);
  const [at, setAt] = usePersisted<number>(keyOf("wizard", title), current, 0);
  const head = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current) head.current?.focus();
    mounted.current = true;
  }, [at]);
  const total = list.length;
  const i = Math.min(at, total);
  const done = total > 0 && i >= total;
  const step = list[i];

  return (
    <div
      className="mm-wizard"
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest("input,textarea,select")) return;
        if (e.key === "ArrowRight" && i < total) setAt(i + 1);
        if (e.key === "ArrowLeft" && i > 0) setAt(i - 1);
      }}
    >
      <div className="mm-wizard__bar">
        <h3 className="mm-block-title">{title}</h3>
        <span className="mm-wizard__count" aria-live="polite">
          {done ? "Done" : total ? `Step ${i + 1} of ${total}` : ""}
        </span>
      </div>
      <div className="mm-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={i} aria-label={`${title} progress`}>
        <span style={{ width: total ? `${(i / total) * 100}%` : "0%" }} />
      </div>
      <ol className="mm-wizard__dots" aria-hidden="true">
        {list.map((_, k) => (
          <li key={k} className={k < i ? "is-done" : k === i ? "is-current" : ""} />
        ))}
      </ol>
      {done ? (
        <div className="mm-wizard__done">
          <h4 ref={head} tabIndex={-1}>
            {doneText || "All steps done."}
          </h4>
          <button type="button" className="mm-btn mm-btn--ghost" onClick={() => setAt(0)}>
            Start again
          </button>
        </div>
      ) : step ? (
        <StepCard s={step} n={i + 1} headRef={head} />
      ) : null}
      {!done && total ? (
        <div className="mm-row mm-wizard__nav">
          <button type="button" className="mm-btn mm-btn--ghost" disabled={i === 0} onClick={() => setAt(i - 1)}>
            Back
          </button>
          <button type="button" className="mm-btn" onClick={() => setAt(i + 1)}>
            {i === total - 1 ? "Finish" : "Next step"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function StepCard({ s, n, headRef }: { s: StepP; n: number; headRef: React.RefObject<HTMLHeadingElement | null> }) {
  const weak = useWeak(s.page, s.quote);
  const caution = text(s.caution);
  return (
    <div className={`mm-wizard__step${weak ? " is-weak" : ""}`}>
      <span className="mm-wizard__num" aria-hidden="true">
        {n}
      </span>
      <div className="mm-wizard__content">
        <h4 ref={headRef} tabIndex={-1}>
          {text(s.title)}
        </h4>
        {text(s.detail) ? <p>{text(s.detail)}</p> : null}
        {caution ? <p className="mm-wizard__caution">{caution}</p> : null}
        <Cite page={s.page} quote={s.quote} />
      </div>
    </div>
  );
}
