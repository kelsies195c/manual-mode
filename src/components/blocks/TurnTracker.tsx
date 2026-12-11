"use client";
// TurnTracker: players, round counter, and the phases of a turn, stepped one at a time.

import { useId, useState } from "react";
import { keyOf, usePersisted } from "@/lib/persist";
import { numOr, subs, text } from "@/lib/sub";
import { useEnter } from "@/lib/app-chrome";
import { Icon } from "../Icon";
import { Cite, CiteLine, RegisterCites, useWeak } from "./Cite";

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
}

export function TurnTrackerView({ title, phases, minPlayers, maxPlayers, endCondition, endPage, endQuote }: { title: string; phases: unknown; minPlayers?: number; maxPlayers?: number; endCondition?: string; endPage?: number; endQuote?: string }) {
  const list = subs<PhaseP>(phases);
  const enter = useEnter();
  const id = useId();
  const min = numOr(minPlayers, 1) ?? 1;
  const max = numOr(maxPlayers, 8) ?? 8;
  const [t, setT] = usePersisted<Turns>(keyOf("turns", title), undefined, { players: [], current: 0, phase: 0, round: 1 });
  const [name, setName] = useState("");
  const players = t.players;
  const started = players.length >= Math.max(1, min);
  const at = Math.min(t.phase, Math.max(0, list.length - 1));
  const phase = list[at];
  const nextPlayer = (t.current + 1) % Math.max(1, players.length);

  const next = () => {
    if (t.phase < list.length - 1) return setT({ ...t, phase: t.phase + 1 });
    setT({ ...t, phase: 0, current: nextPlayer, round: nextPlayer === 0 ? t.round + 1 : t.round });
  };
  const needed = Math.max(1, min) - players.length;

  return (
    <div className={`mm-turns${enter}`}>
      <RegisterCites cites={[...list, { page: endPage, quote: endQuote }]} />
      <div className="mm-turns__top">
        <div className="mm-stack mm-stack--sm">
          <span className="mm-meta">{title}</span>
          <div className="mm-rounds" aria-label={`Round ${t.round}`} role="img">
            {Array.from({ length: Math.max(t.round, 1) }, (_, k) => (
              <span key={k} className={k + 1 < t.round ? "is-done" : undefined} aria-current={k + 1 === t.round ? "true" : undefined}>
                {k + 1}
              </span>
            ))}
          </div>
        </div>
        <div className="mm-stack mm-stack--sm mm-turns__next">
          <span className="mm-meta">{min === max ? `${min} players` : `${min}–${max} players`}</span>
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
            const now = started && i === t.current;
            const state = !started ? "Waiting to start" : now ? "Playing now" : i === nextPlayer ? "Next" : "Waiting";
            return (
              <li key={i} className="mm-player" aria-current={now ? "true" : undefined}>
                <span className="mm-player__name">
                  <span className="mm-player__swatch" style={{ ["--mm-player-color" as string]: `var(--mm-player-${(i % 5) + 1})` }} />
                  <span className="mm-player__label">{p}</span>
                  {i === 0 ? <span className="mm-player__badge">First</span> : null}
                  <button type="button" className="mm-btn mm-btn--quiet mm-btn--icon mm-btn--sm mm-player__remove" aria-label={`Remove ${p}`} onClick={() => setT({ ...t, players: players.filter((_, k) => k !== i), current: 0, phase: 0 })}>
                    <Icon name="x" className="mm-icon--sm" />
                  </button>
                </span>
                <span className="mm-player__state">{state}</span>
              </li>
            );
          })}
        </ul>
      ) : null}

      {players.length < max ? (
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
          <span className="mm-meta">{needed > 0 ? `Add ${needed} more to start.` : players.length ? "Ready. Add more or start below." : ""}</span>
        </form>
      ) : null}

      {list.length ? (
        <ol className="mm-phases" style={{ ["--mm-phase-cols" as string]: Math.min(list.length, 4) }} aria-label="Phases of a turn">
          {list.map((p, i) => (
            <PhaseCell key={i} p={p} n={i + 1} state={!started ? "todo" : i < at ? "done" : i === at ? "current" : "todo"} onPick={() => setT({ ...t, phase: i })} />
          ))}
        </ol>
      ) : null}

      <div className="mm-turns__foot">
        {started && phase ? (
          <>
            <span className="mm-turns__who" aria-live="polite">
              <strong>{players[t.current] ?? players[0]}</strong>, {text(phase.name)}
            </span>
            <span className="mm-row">
              <button type="button" className="mm-btn mm-btn--quiet" onClick={() => setT({ players, current: 0, phase: 0, round: 1 })}>
                <Icon name="undo" />
                New game
              </button>
              <button type="button" className="mm-btn mm-btn--primary mm-btn--lg" onClick={next}>
                {t.phase < list.length - 1 ? `Next phase: ${text(list[t.phase + 1]?.name)}` : `End turn, ${players[nextPlayer] ?? "next player"} is up`}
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
