"use client";
// BettingTracker: one hand of a button game with betting rounds (Hold'em and its cousins), played
// along at the table. It places the button and the blinds, says whose turn it is, follows checks,
// bets, raises and folds, closes a round when everyone still in has acted on the last bet, deals the
// next round, and at the end says who shows first. The order of action comes from the rounds the
// document lists (first to act left of the blinds, or left of the button), each cited.

import { useId, useState } from "react";
import { keysOf, usePersisted } from "@/lib/persist";
import { numOr, subs, text } from "@/lib/sub";
import { useEnter } from "@/lib/app-chrome";
import { Icon } from "../Icon";
import { Cite, CiteLine, RegisterCites, useWeak } from "./Cite";

interface RoundP {
  name?: unknown;
  dealt?: unknown;
  firstToAct?: unknown;
  page?: unknown;
  quote?: unknown;
}

type Act = "fold" | "check" | "call" | "bet" | "raise";

interface Hand {
  players: string[];
  button: number;
  hand: number;
  round: number;
  /** seats still in the hand */
  live: number[];
  toAct: number;
  /** seats that have acted since the last bet or raise of this round */
  acted: number[];
  /** a bet stands on this round (preflop: the big blind) */
  bet: boolean;
  raises: number;
  /** the last seat to bet or raise on this round */
  aggressor: number | null;
  log: { seat: number; act: Act; round: number }[];
  /** "showdown" after the last round; "won" when everyone else folded */
  end: "" | "showdown" | "won";
}

const NEW: Hand = { players: [], button: 0, hand: 1, round: 0, live: [], toAct: 0, acted: [], bet: false, raises: 0, aggressor: null, log: [], end: "" };

/** "blinds" (the first player left of the blinds) or "button" (the first active player left of the button). */
const firstMode = (r: RoundP | undefined) => (/blind/i.test(text(r?.firstToAct)) ? "blinds" : "button");

/** Seats of the blinds: two players heads-up, the button posts the small blind. */
function blinds(n: number, button: number): { sb: number; bb: number } {
  if (n === 2) return { sb: button, bb: (button + 1) % 2 };
  return { sb: (button + 1) % n, bb: (button + 2) % n };
}

/** The next seat after `from` (clockwise) that is still in the hand. */
function nextLive(from: number, n: number, live: number[]): number {
  for (let k = 1; k <= n; k++) {
    const s = (from + k) % n;
    if (live.includes(s)) return s;
  }
  return from;
}

function firstToAct(h: Hand, round: RoundP | undefined): number {
  const n = h.players.length;
  const { bb } = blinds(n, h.button);
  return firstMode(round) === "blinds" ? nextLive(bb, n, h.live) : nextLive(h.button, n, h.live);
}

function deal(players: string[], button: number, hand: number, rounds: RoundP[]): Hand {
  const n = players.length;
  const live = players.map((_, i) => i);
  const h: Hand = { ...NEW, players, button: button % Math.max(1, n), hand, live };
  // the big blind is a bet on the first round
  const preflopBet = firstMode(rounds[0]) === "blinds";
  return { ...h, bet: preflopBet, aggressor: preflopBet ? blinds(n, h.button).bb : null, toAct: firstToAct(h, rounds[0]) };
}

export function BettingTrackerView({
  title,
  rounds,
  minPlayers,
  maxPlayers,
  page,
  quote,
  showdown,
  showPage,
  showQuote,
  sid,
}: {
  title: string;
  rounds: unknown;
  minPlayers?: number;
  maxPlayers?: number;
  page?: number;
  quote?: string;
  showdown?: string;
  showPage?: number;
  showQuote?: string;
  sid?: string;
}) {
  const list = subs<RoundP>(rounds).filter((r) => text(r.name));
  const enter = useEnter();
  const id = useId();
  const min = Math.max(2, numOr(minPlayers, 2) ?? 2);
  const max = Math.min(12, numOr(maxPlayers, 10) ?? 10);
  const [h, setH] = usePersisted<Hand>(keysOf("betting", title, sid), undefined, NEW);
  const [name, setName] = useState("");
  const n = h.players.length;
  const playing = h.live.length > 0 && n >= min;
  const round = list[Math.min(h.round, list.length - 1)];
  const { sb, bb } = blinds(Math.max(n, 2), h.button);
  // preflop, the big blind still has the option when everyone just called
  const bbOption = h.round === 0 && firstMode(list[0]) === "blinds" && h.raises === 0;

  const act = (a: Act) => {
    setH((s) => {
      const seat = s.toAct;
      let live = s.live;
      let acted = [...s.acted.filter((x) => x !== seat), seat];
      let { bet, raises, aggressor } = s;
      if (a === "fold") live = live.filter((x) => x !== seat);
      if (a === "bet" || a === "raise") {
        bet = true;
        raises = s.bet ? s.raises + 1 : 0;
        aggressor = seat;
        acted = [seat];
      }
      const log = [...s.log, { seat, act: a, round: s.round }];
      if (live.length === 1) return { ...s, live, acted, bet, raises, aggressor, log, end: "won" };
      // the round is over when everyone still in has acted since the last bet (preflop that includes the big blind's option)
      const closed = live.every((x) => acted.includes(x));
      if (!closed) return { ...s, live, acted, bet, raises, aggressor, log, toAct: nextLive(seat, s.players.length, live) };
      if (s.round >= list.length - 1) return { ...s, live, acted, bet, raises, aggressor, log, end: "showdown" };
      const next: Hand = { ...s, live, log, round: s.round + 1, acted: [], bet: false, raises: 0, aggressor: null };
      return { ...next, toAct: firstToAct(next, list[s.round + 1]) };
    });
  };
  // who shows first: the last to bet or raise on the final round, else the first player left of the button
  const finalBets = h.log.filter((l) => l.round === h.round && (l.act === "bet" || l.act === "raise"));
  const showsFirst = finalBets.length ? finalBets[finalBets.length - 1].seat : nextLive(h.button, Math.max(n, 1), h.live);
  const facing = h.bet;
  const canCheck = !facing || (bbOption && h.toAct === bb);

  const roleOf = (i: number) => [i === h.button ? "Button" : "", i === sb ? "Small blind" : "", i === bb ? "Big blind" : ""].filter(Boolean);

  return (
    <div className={`mm-bet${enter}`}>
      <RegisterCites cites={[...list, { page, quote }, { page: showPage, quote: showQuote }]} />
      <div className="mm-bet__head">
        <div className="mm-stack mm-stack--sm">
          <h3 className="mm-h3">{title}</h3>
          <span className="mm-meta">
            {playing ? `Hand ${h.hand} · ${n} players` : `${min}–${max} players`}
          </span>
        </div>
        {quote ? (
          <span className="mm-bet__rule">
            <span className="mm-meta">Blinds sit left of the button</span>
            <Cite page={page} quote={quote} register={false} />
          </span>
        ) : null}
      </div>

      <ol className="mm-bet__rounds" aria-label="Betting rounds">
        {list.map((r, i) => (
          <RoundPill key={i} r={r} n={i + 1} state={!playing ? "todo" : h.end ? "done" : i < h.round ? "done" : i === h.round ? "current" : "todo"} />
        ))}
      </ol>

      {n ? (
        <ul className="mm-bet__seats" aria-label="Seats, clockwise from the first player added">
          {h.players.map((p, i) => {
            const roles = playing ? roleOf(i) : [];
            const out = playing && !h.live.includes(i);
            const now = playing && !h.end && i === h.toAct;
            const last = [...h.log].reverse().find((l) => l.seat === i && l.round === h.round);
            return (
              <li key={i} className={`mm-bet__seat${now ? " is-now" : ""}${out ? " is-out" : ""}`} aria-current={now ? "true" : undefined}>
                <span className="mm-player__swatch" style={{ ["--mm-player-color" as string]: `var(--mm-player-${(i % 5) + 1})` }} />
                <span className="mm-bet__name">{p}</span>
                <span className="mm-bet__roles">
                  {roles.map((r) => (
                    <span key={r} className={`mm-bet__chip mm-bet__chip--${r === "Button" ? "d" : r === "Small blind" ? "sb" : "bb"}`} title={r}>
                      {r === "Button" ? "D" : r === "Small blind" ? "SB" : "BB"}
                    </span>
                  ))}
                </span>
                <span className="mm-bet__state">{out ? "Folded" : now ? "To act" : last ? verb(last.act) : ""}</span>
                {!playing ? (
                  <button type="button" className="mm-btn mm-btn--quiet mm-btn--icon mm-btn--sm" aria-label={`Remove ${p}`} onClick={() => setH({ ...NEW, players: h.players.filter((_, k) => k !== i) })}>
                    <Icon name="x" className="mm-icon--sm" />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {!playing ? (
        <>
          {n < max ? (
            <form
              className="mm-turns__add"
              onSubmit={(e) => {
                e.preventDefault();
                setH({ ...NEW, players: [...h.players, name.trim() || `Player ${n + 1}`] });
                setName("");
              }}
            >
              <label className="mm-sr" htmlFor={id}>
                Player name
              </label>
              <input id={id} className="mm-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={`Player ${n + 1}`} autoComplete="off" />
              <button className="mm-btn" type="submit">
                <Icon name="plus" />
                Add player
              </button>
              <span className="mm-meta">{n < min ? `Add players clockwise around the table. ${min - n} more to deal.` : "Ready to deal."}</span>
            </form>
          ) : null}
          <div className="mm-bet__foot">
            <span className="mm-meta">The first player you add holds the button on the first hand.</span>
            <button type="button" className="mm-btn mm-btn--primary mm-btn--lg" disabled={n < min} onClick={() => setH(deal(h.players, 0, 1, list))}>
              Deal the first hand
              <Icon name="right" />
            </button>
          </div>
        </>
      ) : h.end ? (
        <div className="mm-bet__end" role="status">
          {h.end === "won" ? (
            <p className="mm-bet__who">
              <strong>{h.players[h.live[0]]}</strong> wins the pot: everyone else folded.
            </p>
          ) : (
            <div className="mm-stack mm-stack--sm">
              <p className="mm-bet__who">
                Showdown. <strong>{h.players[showsFirst]}</strong> shows first{finalBets.length ? ", the last to bet or raise" : ", the first player left of the button"}.
              </p>
              {showdown || showQuote ? <CiteLine page={showPage} quote={showQuote} register={false}>{showdown}</CiteLine> : null}
            </div>
          )}
          <div className="mm-row">
            <button type="button" className="mm-btn mm-btn--quiet" onClick={() => setH({ ...NEW, players: h.players })}>
              Change players
            </button>
            <button type="button" className="mm-btn mm-btn--primary mm-btn--lg" onClick={() => setH(deal(h.players, (h.button + 1) % n, h.hand + 1, list))}>
              Next hand, button to {h.players[(h.button + 1) % n]}
              <Icon name="right" />
            </button>
          </div>
        </div>
      ) : (
        <div className="mm-bet__turn">
          <div className="mm-bet__now" aria-live="polite">
            <span className="mm-label">{text(round?.name)}{text(round?.dealt) ? ` · ${text(round?.dealt)}` : ""}</span>
            <p className="mm-bet__who">
              <strong>{h.players[h.toAct]}</strong> to act{facing ? (h.toAct === bb && bbOption ? ": the big blind can check or raise" : ": facing a bet") : ": no bet yet"}.
            </p>
            {round ? <CiteLine page={round.page} quote={round.quote} register={false} /> : null}
          </div>
          <div className="mm-bet__acts" role="group" aria-label={`Action for ${h.players[h.toAct]}`}>
            <button type="button" className="mm-btn mm-btn--lg mm-bet__fold" onClick={() => act("fold")}>
              Fold
            </button>
            <button type="button" className="mm-btn mm-btn--lg" onClick={() => act(canCheck ? "check" : "call")}>
              {canCheck ? "Check" : "Call"}
            </button>
            <button type="button" className="mm-btn mm-btn--lg mm-btn--primary" onClick={() => act(facing ? "raise" : "bet")}>
              {facing ? "Raise" : "Bet"}
            </button>
          </div>
          <div className="mm-bet__foot">
            <span className="mm-meta">{h.raises ? `${h.raises} ${h.raises === 1 ? "raise" : "raises"} this round` : ""}</span>
            <button type="button" className="mm-btn mm-btn--quiet" onClick={() => setH(deal(h.players, h.button, h.hand, list))}>
              <Icon name="undo" />
              Redeal this hand
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const verb = (a: Act) => ({ fold: "Folded", check: "Checked", call: "Called", bet: "Bet", raise: "Raised" })[a];

function RoundPill({ r, n, state }: { r: RoundP; n: number; state: "done" | "current" | "todo" }) {
  const weak = useWeak(r.page, r.quote);
  return (
    <li className={`mm-bet__round${state === "done" ? " is-done" : ""}${weak ? " is-unverified" : ""}`} aria-current={state === "current" ? "step" : undefined}>
      <span className="mm-bet__round-n">{state === "done" ? <Icon name="check" className="mm-icon--xs" /> : n}</span>
      <span className="mm-bet__round-name">{text(r.name)}</span>
      <span className="mm-bet__round-first">{firstMode(r) === "blinds" ? "Starts left of the blinds" : "Starts left of the button"}</span>
    </li>
  );
}
