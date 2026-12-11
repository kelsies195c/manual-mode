"use client";
// TroubleshootTree: pick the symptom, then walk its causes one by one until one fixes it.

import { useEffect, useRef } from "react";
import { keyOf, usePersisted } from "@/lib/persist";
import { strings, subs, text } from "@/lib/sub";
import { Cite, useWeak } from "./Cite";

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

export function TroubleshootTreeView({ title, problems, fallback, fallbackPage, fallbackQuote }: { title: string; problems: unknown; fallback?: string; fallbackPage?: number; fallbackQuote?: string }) {
  const list = subs<ProblemP>(problems);
  const [walk, setWalk] = usePersisted<Walk>(keyOf("tree", title), undefined, { problem: null, cause: 0, solved: false });
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (walk.problem != null) head.current?.focus();
  }, [walk.problem, walk.cause, walk.solved]);

  const problem = walk.problem != null ? list[walk.problem] : null;
  const causes = problem ? subs<CauseP>(problem.causes) : [];
  const restart = () => setWalk({ problem: null, cause: 0, solved: false });

  return (
    <div className="mm-tree">
      <div className="mm-tree__bar">
        <h3 className="mm-block-title">{title}</h3>
        {problem ? (
          <button type="button" className="mm-btn mm-btn--ghost" onClick={restart}>
            Start over
          </button>
        ) : null}
      </div>
      {!problem ? (
        <>
          <p className="mm-tree__ask">What’s happening?</p>
          <ul className="mm-tree__options">
            {list.map((p, i) => (
              <li key={i}>
                <ProblemOption p={p} onPick={() => setWalk({ problem: i, cause: 0, solved: false })} />
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="mm-tree__walk">
          <nav className="mm-tree__crumbs" aria-label="Path">
            <span>{text(problem.symptom)}</span>
            {causes.length ? <span>Check {Math.min(walk.cause + 1, causes.length)} of {causes.length}</span> : null}
          </nav>
          {walk.solved ? (
            <div className="mm-tree__end mm-tree__end--ok">
              <h4 ref={head} tabIndex={-1}>
                Fixed.
              </h4>
              <p>Glad that worked.</p>
              <button type="button" className="mm-btn" onClick={restart}>
                Troubleshoot something else
              </button>
            </div>
          ) : walk.cause < causes.length ? (
            <CauseCard
              key={walk.cause}
              c={causes[walk.cause]}
              headRef={head}
              onFixed={() => setWalk({ ...walk, solved: true })}
              onNext={() => setWalk({ ...walk, cause: walk.cause + 1 })}
              onBack={walk.cause > 0 ? () => setWalk({ ...walk, cause: walk.cause - 1 }) : () => restart()}
            />
          ) : (
            <div className="mm-tree__end mm-tree__end--stuck">
              <h4 ref={head} tabIndex={-1}>
                Still not working
              </h4>
              <p>{fallback || "The document has no further steps for this. Contact the manufacturer or the person responsible."}</p>
              <Cite page={fallbackPage} quote={fallbackQuote} />
              <div className="mm-row">
                <button type="button" className="mm-btn mm-btn--ghost" onClick={() => setWalk({ ...walk, cause: Math.max(0, causes.length - 1) })}>
                  Back
                </button>
                <button type="button" className="mm-btn" onClick={restart}>
                  Start over
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ProblemOption({ p, onPick }: { p: ProblemP; onPick: () => void }) {
  const weak = useWeak(p.page, p.quote);
  const n = subs(p.causes).length;
  return (
    <div className={`mm-tree__option${weak ? " is-weak" : ""}`}>
      <button type="button" className="mm-tree__pick" onClick={onPick}>
        <span className="mm-tree__symptom">{text(p.symptom)}</span>
        <span className="mm-tree__count">{n ? `${n} thing${n === 1 ? "" : "s"} to check` : ""}</span>
      </button>
      <Cite page={p.page} quote={p.quote} compact />
    </div>
  );
}

function CauseCard({ c, headRef, onFixed, onNext, onBack }: { c: CauseP; headRef: React.RefObject<HTMLHeadingElement | null>; onFixed: () => void; onNext: () => void; onBack: () => void }) {
  const weak = useWeak(c.page, c.quote);
  const steps = strings(c.fix);
  return (
    <div className={`mm-tree__cause${weak ? " is-weak" : ""}`}>
      <div className="mm-tree__cause-head">
        <h4 ref={headRef} tabIndex={-1}>
          {text(c.check)}
        </h4>
        <Cite page={c.page} quote={c.quote} />
      </div>
      {steps.length ? (
        <ol className="mm-tree__fix">
          {steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      ) : null}
      <div className="mm-row">
        <button type="button" className="mm-btn mm-btn--ghost" onClick={onBack}>
          Back
        </button>
        <button type="button" className="mm-btn mm-btn--secondary" onClick={onNext}>
          Still not working
        </button>
        <button type="button" className="mm-btn" onClick={onFixed}>
          That fixed it
        </button>
      </div>
    </div>
  );
}
