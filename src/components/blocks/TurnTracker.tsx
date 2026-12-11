"use client";
// TurnTracker: players, round counter, and the phases of a turn, stepped one at a time. It follows
// the rules it is given: it stops after the last round, and the first player moves on each round
// when the rules say so. The number of players drives the setup tables (no model call).

import { useContext, useEffect, useId, useState } from "react";
import { keysOf, usePersisted } from "@/lib/persist";
import { numOr, subs, text } from "@/lib/sub";
import { useEnter } from "@/lib/app-chrome";
import { Icon } from "../Icon";
import { Cite, CiteLine, RegisterCites, useWeak } from "./Cite";
import { usePlayerCount } from "./Players";
import { findTab, TabsContext } from "./Layout";

interface PhaseP {
  name?: unknown;
  detail?: unknown;
  page?: unknown;
  quote?: unknown;
}

interface Turns {
  players: string[];
  current: number;
  phase: number;
  round: number;
  /** who starts this round (moves on each round when the first player rotates) */
  first?: number;
  /** the last round is over */
  over?: boolean;
}

/** "After round 6, …", "the game lasts 8 rounds": the last round, when the rule names one. */
export function lastRound(endCondition: string): number | null {
  const m =
    endCondition.match(/\b(?:after|end of|at the end of|following)\s+(?:the\s+)?(?:round|turn)\s+(\d{1,2})\b/i) ??
    endCondition.match(/\b(\d{1,2})(?:th|st|nd|rd)?\s+rounds?\b/i) ??
    endCondition.match(/\bround\s+(\d{1,2})\b/i);
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 50 ? n : null;
}

/** Does the text say the first player changes each round ("Pass First Captain clockwise")? */
export function firstRotates(text: string): boolean {
  return (
    /\b(?:pass(?:es)?|give[s]?|hand[s]?)\s+(?:the\s+)?(?:first|start(?:ing)?)[\s-]+(?:player|captain|marker|token)/i.test(text) ||
    /\b(?:first|start(?:ing)?)[\s-]+(?:player|captain)(?:\s+(?:marker|token))?\s+(?:passes|moves|rotates|goes)\b/i.test(text)
  );
}

export function TurnTrackerView({
  title,
  phases,
  minPlayers,
  maxPlayers,
  endCondition,
  endPage,
  endQuote,
  maxRounds,
  rotateFirst,
  sid,
}: {
  title: string;
  phases: unknown;
  minPlayers?: number;
  maxPlayers?: number;
  endCondition?: string;
  endPage?: number;
  endQuote?: string;
  maxRounds?: number;
  rotateFirst?: boolean;
  sid?: string;
}) {
  const list = subs<PhaseP>(phases);
  const enter = useEnter();
  const id = useId();
  const min = numOr(minPlayers, 1) ?? 1;
  const max = numOr(maxPlayers, 8) ?? 8;
  // The rules: the props when the program gives them, else what the end condition and quotes say.
  const limit = numOr(maxRounds) ?? lastRound(text(endCondition));
  const ruleText = [text(endCondition), text(endQuote), ...list.flatMap((p) => [text(p.detail), text(p.quote)])].join(" ");
  const rotate = typeof rotateFirst === "boolean" ? rotateFirst : firstRotates(ruleText);
  const [t, setT] = usePersisted<Turns>(keysOf("turns", title, sid), undefined, { players: [], current: 0, phase: 0, round: 1 });
  const [setupFor, setCount] = usePlayerCount();
  const [name, setName] = useState("");
  const players = t.players;
  const n = Math.max(1, players.length);
  const first = Math.min(t.first ?? 0, n - 1);
  const started = players.length >= Math.max(1, min);
  const over = !!t.over;
  const at = Math.min(t.phase, Math.max(0, list.length - 1));
  const phase = list[at];
  const afterMe = (t.current + 1) % n;
  const roundEnds = afterMe === first;
  const lastTurn = roundEnds && limit != null && t.round >= limit;
  const nextFirst = rotate ? (first + 1) % n : first;
  const nextPlayer = roundEnds ? nextFirst : afterMe;

  const count = players.length;
  useEffect(() => {
    if (count >= Math.max(1, min) && count <= max) setCount(count);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count]);

  const next = () => {
    if (t.phase < list.length - 1) return setT({ ...t, phase: t.phase + 1 });
    if (!roundEnds) return setT({ ...t, phase: 0, current: afterMe });
    if (lastTurn) return setT({ ...t, over: true });
    setT({ ...t, phase: 0, round: t.round + 1, first: nextFirst, current: nextFirst });
  };
  const restart = () => setT({ players, current: 0, phase: 0, round: 1, first: 0, over: false });
  const needed = Math.max(1, min) - players.length;
  // "Go to final scoring" opens the tab that scores the game, when there is one.
  const tabs = useContext(TabsContext);
  const scoreTab = tabs ? findTab(tabs.titles, /\bscor(e|es|ing)\b|\bfinal\b|\bpoints\b/i) : -1;
  const pills = Math.max(t.round, limit ?? 1);

  return (
    <div className={`mm-turns${over ? " is-over" : ""}${enter}`}>
      <RegisterCites cites={[...list, { page: endPage, quote: endQuote }]} />
      <div className="mm-turns__top">
        <div className="mm-stack mm-stack--sm">
          <span className="mm-meta">
            {title}
            {limit ? `, round ${Math.min(t.round, limit)} of ${limit}` : ""}
          </span>
          <div className="mm-rounds" aria-label={over ? `Game over after round ${t.round}` : `Round ${t.round}${limit ? ` of ${limit}` : ""}`} role="img">
            {Array.from({ length: pills }, (_, k) => (
              <span key={k} className={k + 1 < t.round || (over && k + 1 === t.round) ? "is-done" : undefined} aria-current={!over && k + 1 === t.round ? "true" : undefined}>
                {k + 1}
              </span>
            ))}
          </div>
        </div>
        <div className="mm-stack mm-stack--sm mm-turns__next">
          <span className="mm-meta">
            {min === max ? `${min} players` : `${min}–${max} players`}
            {rotate ? ", first player moves on each round" : ""}
          </span>
          {endCondition ? (
            <span className="mm-turns__end">
              <span className="mm-label">Game ends: {endCondition}</span>
              <Cite page={endPage} quote={endQuote} register={false} />
            </span>
          ) : null}
        </div>
      </div>

      {players.length ? (
        <ul className="mm-players" style={{ ["--mm-player-count" as string]: Math.min(players.length, 5) }} aria-label="Players">
          {players.map((p, i) => {
            const now = started && !over && i === t.current;
            const state = !started ? "Waiting to start" : over ? "Game over" : now ? "Playing now" : i === nextPlayer ? "Next" : "Waiting";
            return (
              <li key={i} className="mm-player" aria-current={now ? "true" : undefined}>
                <span className="mm-player__name">
                  <span className="mm-player__swatch" style={{ ["--mm-player-color" as string]: `var(--mm-player-${(i % 5) + 1})` }} />
                  <span className="mm-player__label">{p}</span>
                  {i === first ? <span className="mm-player__badge">First</span> : null}
                  <button
                    type="button"
                    className="mm-btn mm-btn--quiet mm-btn--icon mm-btn--sm mm-player__remove"
                    aria-label={`Remove ${p}`}
                    onClick={() => setT({ ...t, players: players.filter((_, k) => k !== i), current: 0, phase: 0, first: 0 })}
                  >
                    <Icon name="x" className="mm-icon--sm" />
                  </button>
                </span>
                <span className="mm-player__state">{state}</span>
              </li>
            );
          })}
        </ul>
      ) : null}

      {players.length < max && !over ? (
        <form
          className="mm-turns__add"
          onSubmit={(e) => {
            e.preventDefault();
            const n = name.trim() || `Player ${players.length + 1}`;
            setT({ ...t, players: [...players, n] });
            setName("");
          }}
        >
          <label className="mm-sr" htmlFor={id}>
            Player name
          </label>
          <input id={id} className="mm-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={`Player ${players.length + 1}`} autoComplete="off" />
          <button className="mm-btn" type="submit">
            <Icon name="plus" />
            Add player
          </button>
          <span className="mm-meta">
            {setupFor > players.length && setupFor <= max
              ? `Setup is for ${setupFor} players: add ${setupFor - players.length} more.`
              : needed > 0
                ? `Add ${needed} more to start.`
                : players.length
                  ? "Ready. Add more or start below."
                  : ""}
          </span>
        </form>
      ) : null}

      {list.length ? (
        <ol className="mm-phases" style={{ ["--mm-phase-cols" as string]: Math.min(list.length, 4) }} aria-label="Phases of a turn">
          {list.map((p, i) => (
            <PhaseCell key={i} p={p} n={i + 1} state={!started ? "todo" : over || i < at ? "done" : i === at ? "current" : "todo"} onPick={() => !over && setT({ ...t, phase: i })} />
          ))}
        </ol>
      ) : null}

      <div className="mm-turns__foot">
        {started && over ? (
          <>
            <span className="mm-turns__who mm-turns__over" aria-live="polite">
              <strong>Game over after round {t.round}.</strong>{" "}
              {scoreTab >= 0 && tabs ? (
                <button type="button" className="mm-linkbtn" onClick={() => tabs.open(scoreTab)}>
                  Go to final scoring
                </button>
              ) : limit && text(endCondition) ? (
                "Go to final scoring."
              ) : (
                text(endCondition) || "Go to final scoring."
              )}
            </span>
            <span className="mm-row">
              <button type="button" className="mm-btn mm-btn--primary mm-btn--lg" onClick={restart}>
                <Icon name="undo" />
                New game
              </button>
            </span>
          </>
        ) : started && phase ? (
          <>
            <span className="mm-turns__who" aria-live="polite">
              <strong>{players[t.current] ?? players[0]}</strong>, {text(phase.name)}
            </span>
            <span className="mm-row">
              <button type="button" className="mm-btn mm-btn--quiet" onClick={restart}>
                <Icon name="undo" />
                New game
              </button>
              <button type="button" className="mm-btn mm-btn--primary mm-btn--lg" onClick={next}>
                {t.phase < list.length - 1
                  ? `Next phase: ${text(list[t.phase + 1]?.name)}`
                  : lastTurn
                    ? "End the last turn"
                    : roundEnds
                      ? `End round ${t.round}, ${players[nextPlayer] ?? "next player"} starts`
                      : `End turn, ${players[nextPlayer] ?? "next player"} is up`}
                <Icon name="right" />
              </button>
            </span>
          </>
        ) : (
          <span className="mm-meta">Add the players in turn order, starting with whoever goes first. The tracker then walks each turn phase by phase.</span>
        )}
      </div>
    </div>
  );
}

function PhaseCell({ p, n, state, onPick }: { p: PhaseP; n: number; state: "done" | "current" | "todo"; onPick: () => void }) {
  const weak = useWeak(p.page, p.quote);
  return (
    <li className={`mm-phase${state === "done" ? " is-done" : ""}${weak ? " is-unverified" : ""}`} aria-current={state === "current" ? "step" : undefined}>
      <button type="button" className="mm-phase__name" onClick={onPick} aria-label={`Go to phase ${n}: ${text(p.name)}`}>
        <span className="mm-phase__n">{n}</span>
        {text(p.name)}
      </button>
      {text(p.detail) ? <span className="mm-phase__text">{text(p.detail)}</span> : null}
      <CiteLine page={p.page} quote={p.quote} showQuote={state === "current"} register={false} />
    </li>
  );
}
