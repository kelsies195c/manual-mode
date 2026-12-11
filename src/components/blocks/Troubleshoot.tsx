"use client";
// TroubleshootTree: pick the symptom, then walk its causes one by one until one fixes it. The path
// so far stays visible as crumbs you can step back along.

import { useEffect, useRef } from "react";
import { keyOf, keysOf, usePersisted } from "@/lib/persist";
import { strings, subs, text } from "@/lib/sub";
import { useChrome, useEnter } from "@/lib/app-chrome";
import { Icon } from "../Icon";
import { Cite, CiteLine, RegisterCites, useWeak } from "./Cite";

interface CauseP {
  check?: unknown;
  fix?: unknown;
  page?: unknown;
  quote?: unknown;
}
interface ProblemP {
  symptom?: unknown;
  causes?: unknown;
  page?: unknown;
  quote?: unknown;
}

type Walk = { problem: number | null; cause: number; solved: boolean };

export function TroubleshootTreeView({ title, problems, fallback, fallbackPage, fallbackQuote, sid }: { title: string; problems: unknown; fallback?: string; fallbackPage?: number; fallbackQuote?: string; sid?: string }) {
  const list = subs<ProblemP>(problems);
  const enter = useEnter();
  const [walk, setWalk] = usePersisted<Walk>(keysOf("tree", title, sid), undefined, { problem: null, cause: 0, solved: false });
  const head = useRef<HTMLHeadingElement>(null);
  // Focus follows the reader's own moves only (a click or key in this tree), never a mount or a
  // state restored after a build, so no heading sits focused on its own.
  const acted = useRef(false);
  useEffect(() => {
    if (acted.current) head.current?.focus({ preventScroll: true });
    acted.current = false;
  }, [walk.problem, walk.cause, walk.solved]);

  // The compare view points at a problem: open it at its first check.
  const { spot } = useChrome();
  useEffect(() => {
    const at = spot?.type === "Problem" && spot.part === sid ? list.findIndex((p) => text(p.symptom) === spot.item) : -1;
    if (at >= 0) setWalk({ problem: at, cause: 0, solved: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot?.nonce]);

  const problem = walk.problem != null ? list[walk.problem] : null;
  const causes = problem ? subs<CauseP>(problem.causes) : [];
  const restart = () => setWalk({ problem: null, cause: 0, solved: false });
  const all = [...list, ...list.flatMap((p) => subs<CauseP>(p.causes)), { page: fallbackPage, quote: fallbackQuote }];
  const stuck = !!problem && !walk.solved && walk.cause >= causes.length;

  return (
    <div className={`mm-tree${enter}`} onClickCapture={() => (acted.current = true)} onKeyDownCapture={() => (acted.current = true)}>
      <RegisterCites cites={all} />
      <div className="mm-blockhead">
        <h3 className="mm-h3">{title}</h3>
        {problem ? (
          <button type="button" className="mm-btn mm-btn--quiet mm-btn--sm" onClick={restart}>
            <Icon name="undo" />
            Start over
          </button>
        ) : null}
      </div>
      {!problem ? (
        <div className="mm-tree__q">
          <h4 ref={head} tabIndex={-1} className="mm-tree__ask">
            What’s happening?
          </h4>
          <div className="mm-tree__options">
            {list.map((p, i) => (
              <ProblemOption key={i} p={p} onPick={() => setWalk({ problem: i, cause: 0, solved: false })} />
            ))}
          </div>
        </div>
      ) : (
        <>
          <ol className="mm-tree__path" aria-label="Your answers so far">
            <li>
              <button type="button" className="mm-tree__crumb" onClick={restart} aria-label={`${text(problem.symptom)}: pick another problem`}>
                {text(problem.symptom)}
              </button>
            </li>
            {causes.slice(0, Math.min(walk.cause, causes.length)).map((c, k) => (
              <li key={k}>
                <button type="button" className="mm-tree__crumb mm-tree__crumb--done" onClick={() => setWalk({ ...walk, cause: k, solved: false })} aria-label={`Checked: ${text(c.check)}. Go back to this check`}>
                  {text(c.check)}
                </button>
              </li>
            ))}
            {problem.page != null ? (
              <li className="mm-tree__pathcite">
                <Cite page={problem.page} quote={problem.quote} register={false} />
              </li>
            ) : null}
          </ol>
          {walk.solved ? (
            <div className="mm-tree__fix mm-tree__fix--ok">
              <div className="mm-tree__fix-head">
                <span className="mm-tag mm-tag--success">Fixed</span>
                <h4 ref={head} tabIndex={-1} className="mm-h3">
                  Glad that worked.
                </h4>
              </div>
              <div className="mm-tree__actions">
                <button type="button" className="mm-btn mm-btn--ink" onClick={restart}>
                  Troubleshoot something else
                </button>
              </div>
            </div>
          ) : !stuck ? (
            <CauseCard
              key={walk.cause}
              c={causes[walk.cause]}
              n={walk.cause + 1}
              total={causes.length}
              headRef={head}
              onFixed={() => setWalk({ ...walk, solved: true })}
              onNext={() => setWalk({ ...walk, cause: walk.cause + 1 })}
              onBack={walk.cause > 0 ? () => setWalk({ ...walk, cause: walk.cause - 1 }) : restart}
            />
          ) : (
            <div className="mm-tree__fix is-service">
              <div className="mm-tree__fix-head">
                <span className="mm-tag mm-tag--danger">Still not working</span>
                <h4 ref={head} tabIndex={-1} className="mm-h3">
                  {fallback ? "What the document says to do next" : "The document has no further checks for this"}
                </h4>
              </div>
              <p>{fallback || "Contact the manufacturer or the person responsible, and tell them what you already checked."}</p>
              <CiteLine page={fallbackPage} quote={fallbackQuote} register={false} />
              <div className="mm-tree__actions">
                <button type="button" className="mm-btn" onClick={() => setWalk({ ...walk, cause: Math.max(0, causes.length - 1) })}>
                  <Icon name="left" />
                  Back
                </button>
                <button type="button" className="mm-btn mm-btn--quiet" onClick={restart}>
                  <Icon name="undo" />
                  Start over
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ProblemOption({ p, onPick }: { p: ProblemP; onPick: () => void }) {
  const weak = useWeak(p.page, p.quote);
  const n = subs(p.causes).length;
  return (
    <button type="button" className={`mm-tree__option${weak ? " is-unverified" : ""}`} onClick={onPick}>
      <span className="mm-tree__symptom">
        <span>{text(p.symptom)}</span>
        {n ? <span className="mm-meta">{n === 1 ? "1 thing to check" : `${n} things to check`}</span> : null}
      </span>
      <Icon name="right" />
    </button>
  );
}

function CauseCard({
  c,
  n,
  total,
  headRef,
  onFixed,
  onNext,
  onBack,
}: {
  c: CauseP;
  n: number;
  total: number;
  headRef: React.RefObject<HTMLHeadingElement | null>;
  onFixed: () => void;
  onNext: () => void;
  onBack: () => void;
}) {
  const weak = useWeak(c.page, c.quote);
  const steps = strings(c.fix);
  return (
    <div className={`mm-tree__fix mm-step--fwd${weak ? " is-unverified" : ""}`}>
      <div className="mm-tree__fix-head">
        <span className="mm-tag mm-tag--accent">
          Check {n} of {total}
        </span>
        <h4 ref={headRef} tabIndex={-1} className="mm-h3">
          {text(c.check)}
        </h4>
      </div>
      {steps.length ? (
        <ol className="mm-tree__steps">
          {steps.map((s, i) => (
            <li key={i}>
              <span className="mm-tree__stepn" aria-hidden="true">
                {i + 1}
              </span>
              <span>{s}</span>
            </li>
          ))}
        </ol>
      ) : null}
      <CiteLine page={c.page} quote={c.quote} register={false} />
      <div className="mm-tree__actions">
        <button type="button" className="mm-btn mm-btn--primary" onClick={onFixed}>
          <Icon name="check" />
          That fixed it
        </button>
        <button type="button" className="mm-btn" onClick={onNext}>
          Still not working
          <Icon name="right" />
        </button>
        <button type="button" className="mm-btn mm-btn--quiet" onClick={onBack}>
          <Icon name="left" />
          Back
        </button>
      </div>
    </div>
  );
}
