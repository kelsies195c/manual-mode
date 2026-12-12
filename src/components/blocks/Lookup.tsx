"use client";
// CodeLookup (error/status codes as keys, like the panel on the machine) and RuleLookup (rules Q&A):
// searchable, every answer cited.

import { useEffect, useId, useMemo, useState } from "react";
import { normalizeQuote } from "@/lib/verify";
import { keyOf, keysOf, usePersisted } from "@/lib/persist";
import { subs, text } from "@/lib/sub";
import { useChrome, useEnter } from "@/lib/app-chrome";
import { rank } from "@/lib/search";
import { useCite } from "@/lib/doc-context";
import { useFigure } from "@/lib/figures";
import { Icon } from "../Icon";
import { CiteLine, RegisterCites, useWeak } from "./Cite";

interface CodeP {
  code?: unknown;
  meaning?: unknown;
  action?: unknown;
  page?: unknown;
  quote?: unknown;
}
interface RuleP {
  question?: unknown;
  answer?: unknown;
  page?: unknown;
  quote?: unknown;
  topic?: unknown;
}

/**
 * Every typed word found (substring, so "E" finds E1–E9); when that finds nothing, the items that
 * share the most words with what was typed, best first, so a question finds its rule.
 */
function useFilter<T>(items: T[], fields: (t: T) => string[]) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return items;
    const all = items.filter((it) => {
      const hay = fields(it).join(" ").toLowerCase();
      const flat = normalizeQuote(hay);
      return words.every((w) => hay.includes(w) || flat.includes(normalizeQuote(w)));
    });
    if (all.length) return all;
    return rank(
      items.map((it) => {
        const [head, ...rest] = fields(it);
        return { item: it, head: head ?? "", body: rest.join(" ") };
      }),
      q,
    ).map((r) => r.item);
  }, [items, q, fields]);
  return { q, setQ, shown };
}

function SearchBox({ id, label, q, setQ, placeholder, count }: { id: string; label: string; q: string; setQ: (v: string) => void; placeholder: string; count: string }) {
  return (
    <div className="mm-search" role="search">
      <Icon name="search" className="mm-search__icon" />
      <label className="mm-sr" htmlFor={id}>
        {label}
      </label>
      <input id={id} className="mm-input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} autoComplete="off" />
      <span className="mm-search__count" aria-live="polite">
        {count}
      </span>
    </div>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function CodeLookupView({ title, codes, placeholder, sid }: { title: string; codes: unknown; placeholder?: string; sid?: string }) {
  const list = subs<CodeP>(codes);
  const id = useId();
  const enter = useEnter();
  const fields = useMemo(() => (c: CodeP) => [`${text(c.code)} ${text(c.meaning)}`, text(c.action), text(c.quote)], []);
  const { q, setQ, shown } = useFilter(list, fields);
  const [sel, setSel] = usePersisted<string>(keysOf("code", title, sid), undefined, "");
  // The compare view points at a code: select it.
  const { spot } = useChrome();
  useEffect(() => {
    if (spot?.item && spot.type === "Code" && spot.part === sid && list.some((c) => text(c.code) === spot.item)) {
      setQ("");
      setSel(spot.item);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot?.nonce]);
  // Short codes (E1, F07) are keys; long ones (a light pattern, a symbol name) are a list.
  const keys = list.length > 0 && list.every((c) => text(c.code).length <= 6);
  const shownSet = new Set(shown);
  const exact = q ? list.find((c) => text(c.code).toLowerCase() === q.trim().toLowerCase()) : undefined;
  const picked = exact ?? (q && shown.length === 1 ? shown[0] : list.find((c) => text(c.code) === sel && (!q || shownSet.has(c))));

  return (
    <div className={`mm-codes${enter}`}>
      <RegisterCites cites={list} />
      <h3 className="mm-h3">{title}</h3>
      <SearchBox id={id} label={`Find a code in ${title}`} q={q} setQ={setQ} placeholder={placeholder || (keys ? `Type the code you see, e.g. ${text(list[0]?.code) || "E3"}` : `Search, e.g. “${text(list[0]?.code).split(/\s+/).slice(0, 3).join(" ").toLowerCase()}”`)} count={q ? plural(shown.length, "match", "matches") : plural(list.length, keys ? "code" : "entry", keys ? "codes" : "entries")} />
      {keys ? (
        <div className="mm-codes__keys" role="group" aria-label={title}>
          {list.map((c, i) => (
            <CodeKey key={`${text(c.code)}-${i}`} c={c} on={picked === c} dim={!!q && !shownSet.has(c)} onPick={() => setSel(picked === c ? "" : text(c.code))} />
          ))}
        </div>
      ) : (
        <ul className="mm-codes__list" aria-label={title}>
          {shown.map((c, i) => (
            <li key={`${text(c.code)}-${i}`}>
              <CodeRowButton c={c} on={picked === c} onPick={() => setSel(picked === c ? "" : text(c.code))} />
            </li>
          ))}
        </ul>
      )}
      {picked ? (
        <CodeDetail key={text(picked.code)} c={picked} wide={!keys} />
      ) : q && !shown.length ? (
        <p className="mm-codes__empty">
          No code matches “{q}”.{" "}
          {keys && list.length > 1 ? `This document lists ${text(list[0].code)} to ${text(list[list.length - 1].code)}.` : "Check the display again, or clear the search to see every code."}
        </p>
      ) : (
        <p className="mm-codes__empty">{keys ? "Tap the code the display is showing to see what it means and what to do." : "Pick what you see to find out what it means and what to do."}</p>
      )}
    </div>
  );
}

function CodeKey({ c, on, dim, onPick }: { c: CodeP; on: boolean; dim: boolean; onPick: () => void }) {
  const weak = useWeak(c.page, c.quote);
  return (
    <button type="button" className={`mm-codekey${dim ? " is-dim" : ""}${weak ? " is-unverified" : ""}`} aria-pressed={on} onClick={onPick} title={text(c.meaning)}>
      {text(c.code)}
    </button>
  );
}

function CodeRowButton({ c, on, onPick }: { c: CodeP; on: boolean; onPick: () => void }) {
  const weak = useWeak(c.page, c.quote);
  return (
    <button type="button" className={`mm-tree__option${weak ? " is-unverified" : ""}`} aria-pressed={on} onClick={onPick}>
      <span className="mm-codes__opt">
        <span className="mm-codes__optcode">{text(c.code)}</span>
        <span className="mm-meta">{text(c.meaning)}</span>
      </span>
      <Icon name="right" />
    </button>
  );
}

function CodeDetail({ c, wide }: { c: CodeP; wide: boolean }) {
  const weak = useWeak(c.page, c.quote);
  return (
    <div className={`mm-codes__detail${wide ? " mm-codes__detail--wide" : ""}${weak ? " is-unverified" : ""}`} aria-live="polite">
      {!wide ? (
        <div className="mm-codes__code">
          <span className="mm-codes__code-text">{text(c.code)}</span>
        </div>
      ) : null}
      <dl className="mm-codes__rows">
        {wide ? (
          <div className="mm-codes__row">
            <dt>Signal</dt>
            <dd>{text(c.code)}</dd>
          </div>
        ) : null}
        <div className="mm-codes__row">
          <dt>Meaning</dt>
          <dd>{text(c.meaning)}</dd>
        </div>
        {text(c.action) ? (
          <div className="mm-codes__row mm-codes__row--act">
            <dt>What to do</dt>
            <dd>
              <span>{text(c.action)}</span>
              <CiteLine page={c.page} quote={c.quote} register={false} />
            </dd>
          </div>
        ) : (
          <div className="mm-codes__row">
            <dt>Source</dt>
            <dd>
              <CiteLine page={c.page} quote={c.quote} register={false} />
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}

export function RuleLookupView({ title, rules, placeholder, sid }: { title: string; rules: unknown; placeholder?: string; sid?: string }) {
  const list = subs<RuleP>(rules);
  const id = useId();
  const enter = useEnter();
  const fields = useMemo(() => (r: RuleP) => [`${text(r.question)} ${text(r.topic)}`, text(r.answer), text(r.quote)], []);
  const { docKind, spot } = useChrome();
  const example = docKind === "rulebook" ? "the name of an action or a card" : docKind === "procedure" || docKind === "form" ? "an expense, an amount or a form" : docKind === "code" ? "a sign, a road or a vehicle" : "a part, a light or a task";
  const { q, setQ, shown: found } = useFilter(list, fields);
  // Ask (or the compare view) points at one rule: show that rule alone, marked, until the reader asks
  // for all or asks something this list doesn't answer.
  const [pinned, setPinned] = useState<string | null>(null);
  useEffect(() => {
    if (spot?.type === "Rule" && spot.item && spot.part === sid && list.some((r) => text(r.question) === spot.item)) {
      setQ("");
      setPinned(spot.item);
    } else setPinned(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot?.nonce]);
  const pin = pinned && !q ? list.find((r) => text(r.question) === pinned) : undefined;
  const shown = pin ? [pin] : found;
  const suggestions = list.slice(0, 3).map((r) => text(r.question)).filter(Boolean);
  return (
    <div className={`mm-rules${enter}`}>
      <RegisterCites cites={list} />
      <h3 className="mm-h3">{title}</h3>
      <SearchBox
        id={id}
        label={`Search ${title}`}
        q={q}
        setQ={(v) => {
          setPinned(null);
          setQ(v);
        }}
        placeholder={placeholder || "Ask about a rule, e.g. “can I…”"}
        count={pin ? `1 of ${plural(list.length, "rule")}` : plural(shown.length, "rule")}
      />
      {pin ? (
        <p className="mm-rules__pinned mm-meta">
          {spot?.closest ? "The closest rule to your question." : "The rule that answers your question."}{" "}
          <button type="button" className="mm-linkbtn" onClick={() => setPinned(null)}>
            Show all {list.length} rules
          </button>
        </p>
      ) : null}
      {!q && !pin && suggestions.length > 1 ? (
        <div className="mm-suggest" aria-label="Try asking">
          {suggestions.map((s) => (
            <button key={s} type="button" onClick={() => setQ(s)}>
              {s}
            </button>
          ))}
        </div>
      ) : null}
      {!shown.length ? (
        <p className="mm-codes__empty">
          No rule here answers “{q}”. Try one word, like {example}.{" "}
          <button type="button" className="mm-linkbtn" onClick={() => setQ("")}>
            Clear the search
          </button>
        </p>
      ) : (
        <div className="mm-rules__list">
          {shown.map((r, i) => (
            <RuleRow key={`${text(r.question)}-${i}`} r={r} top={(!!q || !!pin) && i === 0} />
          ))}
        </div>
      )}
    </div>
  );
}

function RuleRow({ r, top }: { r: RuleP; top: boolean }) {
  const { weak, match } = useCite(r.page, r.quote, false);
  // The picture the quote captions on its page (a sign above its name), cropped from the page.
  const pic = useFigure(match);
  // An answer that already is the document's sentence isn't repeated as its quote: the chip is enough.
  const q = normalizeQuote(text(r.quote));
  const repeats = !!q && normalizeQuote(text(r.answer)).includes(q);
  return (
    <div className={`mm-rule${top ? " is-top" : ""}${weak ? " is-unverified" : ""}${pic ? " has-pic" : ""}`}>
      {pic ? <img className="mm-rule__pic" src={pic} alt={`What page ${match.page} shows above “${text(r.quote)}”`} /> : null}
      <div className="mm-rule__q">
        <span>{text(r.question)}</span>
        {text(r.topic) ? <span className="mm-tag">{text(r.topic)}</span> : null}
      </div>
      <p className="mm-rule__a">{text(r.answer)}</p>
      <div className="mm-rule__foot">
        <CiteLine page={r.page} quote={r.quote} showQuote={!repeats} register={false} />
      </div>
    </div>
  );
}
