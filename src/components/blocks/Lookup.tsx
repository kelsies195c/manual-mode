"use client";
// CodeLookup (error/status codes) and RuleLookup (rules Q&A): searchable lists with page cites.

import { useId, useMemo, useState } from "react";
import { normalizeQuote } from "@/lib/verify";
import { subs, text } from "@/lib/sub";
import { Cite, useWeak } from "./Cite";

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

function useFilter<T>(items: T[], fields: (t: T) => string[]) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return items;
    return items.filter((it) => {
      const hay = fields(it).join(" ").toLowerCase();
      const flat = normalizeQuote(hay);
      return words.every((w) => hay.includes(w) || flat.includes(normalizeQuote(w)));
    });
  }, [items, q, fields]);
  return { q, setQ, shown };
}

export function CodeLookupView({ title, codes, placeholder }: { title: string; codes: unknown; placeholder?: string }) {
  const list = subs<CodeP>(codes);
  const id = useId();
  const fields = useMemo(() => (c: CodeP) => [text(c.code), text(c.meaning), text(c.action)], []);
  const { q, setQ, shown } = useFilter(list, fields);
  return (
    <div className="mm-lookup mm-lookup--codes">
      <h3 className="mm-block-title">{title}</h3>
      <label className="mm-sr" htmlFor={id}>
        Search {title}
      </label>
      <input id={id} className="mm-input mm-lookup__search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder || "Type the code you see, e.g. E3"} />
      <p className="mm-sr" aria-live="polite">
        {shown.length} matching
      </p>
      {!shown.length ? <p className="mm-empty">No code matches “{q}”. Check the display again, or browse the full list.</p> : null}
      <ul className="mm-lookup__list">
        {shown.map((c, i) => (
          <CodeRow key={`${text(c.code)}-${i}`} c={c} />
        ))}
      </ul>
    </div>
  );
}

function CodeRow({ c }: { c: CodeP }) {
  const weak = useWeak(c.page, c.quote);
  return (
    <li className={`mm-code${weak ? " is-weak" : ""}`}>
      <span className="mm-code__code">{text(c.code)}</span>
      <div className="mm-code__body">
        <strong>{text(c.meaning)}</strong>
        {text(c.action) ? <p>{text(c.action)}</p> : null}
      </div>
      <Cite page={c.page} quote={c.quote} compact />
    </li>
  );
}

export function RuleLookupView({ title, rules, placeholder }: { title: string; rules: unknown; placeholder?: string }) {
  const list = subs<RuleP>(rules);
  const id = useId();
  const fields = useMemo(() => (r: RuleP) => [text(r.question), text(r.answer), text(r.topic)], []);
  const { q, setQ, shown } = useFilter(list, fields);
  return (
    <div className="mm-lookup mm-lookup--rules">
      <h3 className="mm-block-title">{title}</h3>
      <label className="mm-sr" htmlFor={id}>
        Search {title}
      </label>
      <input id={id} className="mm-input mm-lookup__search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder || "Ask about a rule, e.g. “can I…”"} />
      {!shown.length ? <p className="mm-empty">Nothing in the document matches “{q}”.</p> : null}
      <ul className="mm-lookup__list">
        {shown.map((r, i) => (
          <RuleRow key={i} r={r} open={!!q && shown.length <= 3} />
        ))}
      </ul>
    </div>
  );
}

function RuleRow({ r, open }: { r: RuleP; open: boolean }) {
  const weak = useWeak(r.page, r.quote);
  return (
    <li className={`mm-rule${weak ? " is-weak" : ""}`}>
      <details open={open || undefined}>
        <summary>
          {text(r.topic) ? <span className="mm-rule__topic">{text(r.topic)}</span> : null}
          <span className="mm-rule__q">{text(r.question)}</span>
        </summary>
        <div className="mm-rule__a">
          <p>{text(r.answer)}</p>
          <Cite page={r.page} quote={r.quote} />
        </div>
      </details>
    </li>
  );
}
