"use client";
// TurnTracker: players, round counter, and the phases of a turn, stepped one at a time.

import { useState } from "react";
import { keyOf, usePersisted } from "@/lib/persist";
import { numOr, subs, text } from "@/lib/sub";
import { Cite, useWeak } from "./Cite";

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
  const min = numOr(minPlayers, 1) ?? 1;
  const max = numOr(maxPlayers, 8) ?? 8;
  const [t, setT] = usePersisted<Turns>(keyOf("turns", title), undefined, { players: [], current: 0, phase: 0, round: 1 });
  const [name, setName] = useState("");
  const players = t.players;
  const started = players.length >= Math.max(1, min);
  const phase = list[Math.min(t.phase, list.length - 1)];

  const next = () => {
    if (t.phase < list.length - 1) return setT({ ...t, phase: t.phase + 1 });
    const nextPlayer = (t.current + 1) % Math.max(1, players.length);
    setT({ ...t, phase: 0, current: nextPlayer, round: nextPlayer === 0 ? t.round + 1 : t.round });
  };

  return (
    <div className="mm-turns">
      <div className="mm-turns__bar">
        <h3 className="mm-block-title">{title}</h3>
        <span className="mm-turns__round" aria-live="polite">
          Round {t.round}
        </span>
      </div>
      <div className="mm-turns__players">
        <ul aria-label="Players">
          {players.map((p, i) => (
            <li key={i} className={i === t.current ? "is-current" : ""} aria-current={i === t.current ? "true" : undefined}>
              <span>{p}</span>
              <button type="button" className="mm-icon-btn" aria-label={`Remove ${p}`} onClick={() => setT({ ...t, players: players.filter((_, k) => k !== i), current: 0 })}>
                ×
              </button>
            </li>
          ))}
        </ul>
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
            <label className="mm-sr" htmlFor="mm-turns-name">
              Player name
            </label>
            <input id="mm-turns-name" className="mm-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={`Player ${players.length + 1}`} />
            <button className="mm-btn mm-btn--secondary" type="submit">
              Add player
            </button>
          </form>
        ) : null}
        <p className="mm-muted">
          {min === max ? `${min} players` : `${min}–${max} players`}
          {!started ? ` · add ${Math.max(1, min) - players.length} more to start` : ""}
        </p>
      </div>
      {list.length ? (
        <div className="mm-turns__now">
          {started ? (
            <p className="mm-turns__who">
              <strong>{players[t.current] ?? players[0]}</strong>’s turn
            </p>
          ) : (
            <p className="mm-muted">A turn, in order:</p>
          )}
          <ol className="mm-turns__phases">
            {list.map((p, i) => (
              <PhaseRow key={i} p={p} state={!started ? "todo" : i < t.phase ? "done" : i === t.phase ? "current" : "todo"} showDetail={!started || i === t.phase} onPick={() => setT({ ...t, phase: i })} />
            ))}
          </ol>
          {started && phase ? (
            <div className="mm-row">
              <button type="button" className="mm-btn" onClick={next}>
                {t.phase < list.length - 1 ? `Next: ${text(list[t.phase + 1]?.name)}` : "End turn"}
              </button>
              <button type="button" className="mm-btn mm-btn--ghost" onClick={() => setT({ players, current: 0, phase: 0, round: 1 })}>
                New game
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {endCondition ? (
        <p className="mm-turns__end">
          <span>Game ends: {endCondition}</span> <Cite page={endPage} quote={endQuote} compact />
        </p>
      ) : null}
    </div>
  );
}

function PhaseRow({ p, state, showDetail, onPick }: { p: PhaseP; state: "done" | "current" | "todo"; showDetail: boolean; onPick: () => void }) {
  const weak = useWeak(p.page, p.quote);
  return (
    <li className={`mm-turns__phase is-${state}${weak ? " is-weak" : ""}`} aria-current={state === "current" ? "step" : undefined}>
      <button type="button" className="mm-turns__phase-name" onClick={onPick}>
        {text(p.name)}
      </button>
      {showDetail && text(p.detail) ? <p>{text(p.detail)}</p> : null}
      <Cite page={p.page} quote={p.quote} compact />
    </li>
  );
}
