"use client";
// StepWizard: numbered steps shown one at a time, with segmented progress and keyboard navigation.
// On phones it opens a full-screen step mode with Back and Done under the thumb. The document's own
// words (the quote) are the step's instruction; the model's detail is a smaller note under it.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { keyOf, keysOf, usePersisted } from "@/lib/persist";
import { subs, text } from "@/lib/sub";
import { useChrome, useEnter } from "@/lib/app-chrome";
import { PHONE, useMedia } from "@/lib/use-media";
import { Icon } from "../Icon";
import { normalizeQuote } from "@/lib/verify";
import { CiteLine, RegisterCites, useWeak } from "./Cite";

interface StepP {
  title?: unknown;
  detail?: unknown;
  page?: unknown;
  quote?: unknown;
  caution?: unknown;
}

export function StepWizardView({ title, steps, doneText, current, sid }: { title: string; steps: unknown; doneText?: string; current?: unknown; sid?: string }) {
  const list = subs<StepP>(steps);
  const [at, setAt] = usePersisted<number>(keysOf("wizard", title, sid), current, 0);
  const [dir, setDir] = useState<1 | -1>(1);
  const [focusMode, setFocusMode] = useState(false);
  const phone = useMedia(PHONE);
  const enter = useEnter();
  const head = useRef<HTMLHeadingElement>(null);
  // Focus follows the reader's own moves (Back, Done, arrow keys), never a mount or a restored state.
  const acted = useRef(false);
  const total = list.length;
  const i = Math.min(at, total);
  const done = total > 0 && i >= total;
  const step = list[i];
  // The compare view points at a step: show it.
  const { spot } = useChrome();
  useEffect(() => {
    const to = spot?.type === "Step" && spot.part === sid ? list.findIndex((st) => text(st.title) === spot.item) : -1;
    if (to >= 0) setAt(to);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot?.nonce]);
  const go = (to: number) => {
    acted.current = true;
    setDir(to < i ? -1 : 1);
    setAt(Math.max(0, Math.min(total, to)));
  };
  useEffect(() => {
    if (acted.current && !focusMode) head.current?.focus({ preventScroll: true });
    acted.current = false;
  }, [at, focusMode]);

  return (
    <div
      className={`mm-wizard${done ? " is-done" : ""}${enter}`}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest("input,textarea,select")) return;
        if (e.key === "ArrowRight" && i < total) go(i + 1);
        if (e.key === "ArrowLeft" && i > 0) go(i - 1);
      }}
    >
      <RegisterCites cites={list} />
      <Track title={title} total={total} at={i} />
      {done ? (
        <div className="mm-step">
          <div className="mm-step__num" aria-hidden="true">
            <Icon name="check" className="mm-step__donemark" />
          </div>
          <div className="mm-step__body">
            <h4 ref={head} tabIndex={-1} className="mm-step__title">
              {doneText || "All steps done"}
            </h4>
            <p className="mm-step__text">
              {total} of {total} steps done.
            </p>
            <div className="mm-step__foot">
              <button type="button" className="mm-btn mm-btn--quiet" onClick={() => go(0)}>
                <Icon name="undo" />
                Start again
              </button>
            </div>
          </div>
        </div>
      ) : step ? (
        <StepCard key={i} s={step} n={i + 1} total={total} dir={dir} headRef={head} />
      ) : null}
      {!done && total ? (
        <div className="mm-wizard__nav">
          <button type="button" className="mm-btn mm-btn--lg" disabled={i === 0} onClick={() => go(i - 1)}>
            <Icon name="left" />
            Back
          </button>
          {list[i + 1] ? (
            <span className="mm-wizard__upnext">
              Next: <b>{text(list[i + 1].title)}</b>
            </span>
          ) : (
            <span className="mm-wizard__upnext">Last step</span>
          )}
          <button type="button" className="mm-btn mm-btn--primary mm-btn--lg" onClick={() => go(i + 1)}>
            {i === total - 1 ? "Done, finish" : "Done, next step"}
            <Icon name="right" />
          </button>
        </div>
      ) : null}
      {phone && !done && total ? (
        <button type="button" className="mm-btn mm-btn--ink mm-btn--lg mm-wizard__focusbtn" onClick={() => setFocusMode(true)}>
          <Icon name="expand" />
          Step-by-step mode
        </button>
      ) : null}
      {focusMode ? <StepMode title={title} list={list} at={i} dir={dir} go={go} doneText={doneText} onClose={() => setFocusMode(false)} /> : null}
    </div>
  );
}

/** The instruction (the quote when there is one) and a secondary note (the detail, unless it repeats it). */
function stepText(s: StepP): { main: string; note: string } {
  const quote = text(s.quote).trim();
  const detail = text(s.detail).trim();
  if (!quote) return { main: detail, note: "" };
  const same = !detail || normalizeQuote(quote).includes(normalizeQuote(detail));
  return { main: quote, note: same ? "" : detail };
}

function Track({ title, total, at, short }: { title: string; total: number; at: number; short?: boolean }) {
  return (
    <div className="mm-wizard__track">
      <div className="mm-wizard__stage is-active">
        <div className="mm-wizard__stage-name">
          <span>{short ? "Progress" : title}</span>
          <span className="mm-num">{at >= total ? `${total} of ${total}` : at === 0 ? `${total} steps` : `${at} of ${total}`}</span>
        </div>
        <div className="mm-wizard__segs" role="progressbar" aria-label={`${title} progress`} aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(at, total)} aria-valuetext={at >= total ? "All steps done" : `Step ${at + 1} of ${total}`}>
          {Array.from({ length: total }, (_, k) => (
            <span key={k} className={k < at ? "is-done" : undefined} aria-current={k === at ? "step" : undefined} />
          ))}
        </div>
      </div>
    </div>
  );
}

function StepCard({ s, n, total, dir, headRef }: { s: StepP; n: number; total: number; dir: 1 | -1; headRef: React.RefObject<HTMLHeadingElement | null> }) {
  const weak = useWeak(s.page, s.quote);
  const caution = text(s.caution);
  const { main, note } = stepText(s);
  return (
    <div className={`mm-step ${dir > 0 ? "mm-step--fwd" : "mm-step--back"}${weak ? " is-unverified" : ""}`}>
      <div className="mm-step__num" aria-hidden="true">
        {n}
        <span className="mm-step__of">of {total}</span>
      </div>
      <div className="mm-step__body">
        <h4 ref={headRef} tabIndex={-1} className="mm-step__title">
          <span className="mm-sr">
            Step {n} of {total}:{" "}
          </span>
          {text(s.title)}
        </h4>
        {main ? <p className="mm-step__text">{main}</p> : null}
        {note ? <p className="mm-step__note">{note}</p> : null}
        {caution ? <Caution>{caution}</Caution> : null}
        <div className="mm-step__foot">
          <CiteLine page={s.page} quote={s.quote} showQuote={false} register={false} />
        </div>
      </div>
    </div>
  );
}

function Caution({ children }: { children: ReactNode }) {
  return (
    <div className="mm-callout mm-callout--warning">
      <Icon name="warn" className="mm-icon--lg mm-callout__icon" />
      <div>{children}</div>
    </div>
  );
}

/** Phone step mode: one step fills the screen; Back and Done sit under the thumb. */
function StepMode({ title, list, at, dir, go, doneText, onClose }: { title: string; list: StepP[]; at: number; dir: 1 | -1; go: (n: number) => void; doneText?: string; onClose: () => void }) {
  const { appTitle } = useChrome();
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const total = list.length;
  const done = at >= total;
  const s = list[at];

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab" && box.current) {
        const f = box.current.querySelectorAll<HTMLElement>("button:not([disabled]), [href], [tabindex='0']");
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus());
        else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      back?.focus({ preventScroll: true });
    };
  }, [onClose]);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [at, all]);

  return (
    <div ref={box} className="mm-stepmode" role="dialog" aria-modal="true" aria-label={`${title}, step by step`}>
      <header className="mm-bar">
        <button type="button" className="mm-btn mm-btn--quiet mm-btn--icon" onClick={onClose} aria-label="Back to the app">
          <Icon name="back" />
        </button>
        <div className="mm-bar__crumbs">
          <strong>{title}</strong>
          {appTitle ? <span className="mm-stepmode__app">{appTitle}</span> : null}
        </div>
        <span className="mm-bar__spacer" />
        <button type="button" className="mm-btn mm-btn--quiet mm-btn--icon" onClick={() => setAll((v) => !v)} aria-pressed={all} aria-label="All steps">
          <Icon name={all ? "x" : "steps"} />
        </button>
      </header>
      <main className="mm-focus">
        <Track title={title} total={total} at={at} short />
        {!all && s && text(s.caution) ? <Caution>{text(s.caution)}</Caution> : <span />}
        {all ? (
          <section className="mm-focus__step">
            <h1 ref={heading} tabIndex={-1} className="mm-focus__title">
              All steps
            </h1>
            <ol className="mm-steplist">
              {list.map((st, k) => (
                <li key={k} className={`mm-steplist__item${k < at ? " is-done" : ""}`} aria-current={k === at ? "step" : undefined}>
                  <span className="mm-steplist__n">{k + 1}</span>
                  <button
                    type="button"
                    className="mm-steplist__go"
                    onClick={() => {
                      go(k);
                      setAll(false);
                    }}
                  >
                    {text(st.title)}
                  </button>
                </li>
              ))}
            </ol>
          </section>
        ) : done ? (
          <section className="mm-focus__step">
            <div className="mm-focus__num mm-focus__num--done" aria-hidden="true">
              <Icon name="check" />
            </div>
            <h1 ref={heading} tabIndex={-1} className="mm-focus__title">
              {doneText || "All steps done"}
            </h1>
            <p className="mm-wizard__upnext">
              {total} of {total} steps done.
            </p>
          </section>
        ) : s ? (
          <FocusStep key={at} s={s} n={at + 1} total={total} dir={dir} next={list[at + 1]} headRef={heading} />
        ) : null}
        <div className="mm-actionbar">
          {done ? (
            <>
              <button type="button" className="mm-btn" onClick={() => go(0)}>
                <Icon name="undo" />
                Start again
              </button>
              <button type="button" className="mm-btn mm-btn--primary" onClick={onClose}>
                Back to the app
              </button>
            </>
          ) : (
            <>
              <button type="button" className="mm-btn" disabled={at === 0} onClick={() => go(at - 1)}>
                <Icon name="left" />
                Back
              </button>
              <button type="button" className="mm-btn mm-btn--primary" onClick={() => go(at + 1)}>
                {at === total - 1 ? "Done, finish" : "Done, next step"}
                <Icon name="right" />
              </button>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

function FocusStep({ s, n, total, dir, next, headRef }: { s: StepP; n: number; total: number; dir: 1 | -1; next?: StepP; headRef: React.RefObject<HTMLHeadingElement | null> }) {
  const weak = useWeak(s.page, s.quote);
  const { main, note } = stepText(s);
  return (
    <section className={`mm-focus__step ${dir > 0 ? "mm-step--fwd" : "mm-step--back"}${weak ? " is-unverified" : ""}`} aria-live="polite">
      <div className="mm-focus__num" aria-hidden="true">
        {n}
        <small>of {total}</small>
      </div>
      <h1 ref={headRef} tabIndex={-1} className="mm-focus__title">
        <span className="mm-sr">
          Step {n} of {total}:{" "}
        </span>
        {text(s.title)}
      </h1>
      {main ? <p className="mm-focus__text">{main}</p> : null}
      {note ? <p className="mm-focus__note">{note}</p> : null}
      <CiteLine page={s.page} quote={s.quote} showQuote={false} register={false} />
      {next ? (
        <p className="mm-wizard__upnext">
          Next: <b>{text(next.title)}</b>
        </p>
      ) : (
        <p className="mm-wizard__upnext">This is the last step.</p>
      )}
    </section>
  );
}
