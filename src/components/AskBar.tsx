"use client";
// "Ask": type a question (or tap one of the app's own), and the app opens the screen that answers
// it, marked "Answers your question", with its page chip. No chat bubble and no model call: the
// question is matched against the app's parts (lib/ask.ts). When nothing in the app answers, it
// says so, and the chatbot comparison is offered as the second option.

import { useState } from "react";
import type { AskHit } from "@/lib/ask";
import { plainTitle } from "@/lib/format";
import { Cite } from "./blocks/Cite";
import { Icon } from "./Icon";

export interface Asked {
  question: string;
  hit: AskHit | null;
}

const KIND_NAME: Record<string, string> = { form: "form", manual: "manual", procedure: "procedure", rulebook: "rulebook", code: "code" };

export function AskBar({ examples, asked, onAsk, onClear, onCompare, docKind }: { examples: string[]; asked: Asked | null; onAsk: (q: string) => void; onClear: () => void; onCompare?: (q: string) => void; docKind: string }) {
  const [q, setQ] = useState("");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const question = q.trim();
    if (question) onAsk(question);
  };
  const hit = asked?.hit ?? null;
  const where = hit ? (hit.tab && plainTitle(hit.tab) !== hit.label ? `${plainTitle(hit.tab)} › ` : "") : "";
  const compare = onCompare && asked ? (
    <button type="button" className="mm-linkbtn mm-ask__compare" onClick={() => onCompare(asked.question)}>
      <Icon name="chat" className="mm-icon--sm" />
      Compare with a chatbot answer
    </button>
  ) : null;
  return (
    <section className="mm-ask" aria-label={`Ask this ${KIND_NAME[docKind] ?? "document"}`}>
      <form className="mm-ask__box" onSubmit={submit} role="search">
        <label className="mm-ask__label" htmlFor="mm-ask-q">
          <Icon name="search" className="mm-icon--sm" />
          Ask
        </label>
        <input
          id="mm-ask-q"
          className="mm-ask__input"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={examples[0] ? `e.g. ${examples[0]}` : "Ask a question about this document"}
          autoComplete="off"
          enterKeyHint="search"
        />
        <button type="submit" className="mm-btn mm-btn--ink mm-btn--sm" disabled={!q.trim()}>
          Find it
        </button>
      </form>
      {asked ? (
        <div className={`mm-ask__result${hit ? (hit.strength === "answer" ? " is-answer" : " is-closest") : " is-none"}`} role="status" aria-live="polite">
          {hit ? (
            <>
              <span className={`mm-ask__tag${hit.strength === "answer" ? "" : " is-closest"}`}>{hit.strength === "answer" ? "Answers your question" : "Closest part"}</span>
              <span className="mm-ask__where">
                {hit.strength === "closest" ? <span className="mm-ask__honest">Nothing here answers “{asked.question}” for sure. Opened the closest: </span> : null}
                {where}
                <strong>{hit.option ? `${hit.label} → ${hit.option}` : hit.label}</strong>
              </span>
              {hit.page ? <Cite page={hit.page} quote={hit.quote} register={false} /> : null}
            </>
          ) : (
            <span className="mm-ask__where">
              Nothing in this app answers “{asked.question}”. Try other words{onCompare ? ", or ask a chatbot:" : "."}
            </span>
          )}
          {compare}
          <button type="button" className="mm-btn mm-btn--quiet mm-btn--sm mm-btn--icon mm-ask__clear" onClick={onClear} aria-label="Clear the question">
            <Icon name="x" className="mm-icon--sm" />
          </button>
        </div>
      ) : null}
      {examples.length ? (
        <div className="mm-ask__examples" aria-label="Questions to try">
          <span className="mm-ask__try">Try</span>
          {examples.map((x) => (
            <button
              key={x}
              type="button"
              className={asked?.question === x ? "is-on" : undefined}
              aria-pressed={asked?.question === x}
              onClick={() => {
                setQ("");
                onAsk(x);
              }}
            >
              {x}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
