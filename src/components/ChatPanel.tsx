"use client";
// "Compare with a chatbot": the same model, answering in plain Markdown, set next to the app so the
// difference is real, not mocked. Opened from Ask with a question, it asks that question at once.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { askChat } from "@/lib/build-client";
import type { DocData } from "@/lib/pdf";
import { Icon } from "./Icon";

export function ChatPanel({ doc, hint: given, initial, onAsk }: { doc: DocData; hint?: string; initial?: string; onAsk?: (question: string) => void }) {
  const [q, setQ] = useState("");
  const [asked, setAsked] = useState("");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const hint = given || "What is this document about?";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!busy) void send(q.trim() || hint);
  };
  // A question brought from Ask is asked once, when the panel opens.
  const sent = useRef(false);
  useEffect(() => {
    if (initial && !sent.current) {
      sent.current = true;
      void send(initial);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);

  const send = async (question: string) => {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setBusy(true);
    setError(null);
    setAsked(question);
    onAsk?.(question);
    setAnswer("");
    setQ("");
    try {
      await askChat(doc, question, setAnswer, ctrl.signal);
    } catch (err) {
      if (!ctrl.signal.aborted) setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const words = answer.trim() ? answer.trim().split(/\s+/).length : 0;
  const refs = (answer.match(/\bp(?:p|age)?\.?\s*\d+/gi) ?? []).length;

  return (
    <>
      <div className="mm-compare__ask">
        <h1 className="mm-compare__q">{asked || "Ask both of them the same thing."}</h1>
        <form className="mm-compare__form" onSubmit={submit}>
          <label className="mm-sr" htmlFor="mm-chat-q">
            Question for the chatbot
          </label>
          <input id="mm-chat-q" className="mm-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={hint} autoComplete="off" />
          <button className="mm-btn mm-btn--ink" type="submit" disabled={busy}>
            <Icon name="chat" />
            {busy ? "Answering…" : "Ask the chatbot"}
          </button>
        </form>
      </div>
      <section className="mm-compare__chat" aria-label="Chatbot answer">
        <div className="mm-compare__colhead">
          <h2>Chatbot</h2>
          <p>Same model, same document, plain text</p>
        </div>
        <div className="mm-chatanswer" aria-live="polite" aria-busy={busy}>
          {error ? (
            <p className="mm-field__error">{error}</p>
          ) : answer ? (
            markdown(answer)
          ) : busy ? (
            <span className="mm-streamline">The chatbot is writing</span>
          ) : (
            <p className="mm-chatanswer__empty">The answer arrives here the usual way: a paragraph you still have to read, remember and follow by hand.</p>
          )}
          {answer && !busy ? (
            <div className="mm-chatanswer__tally">
              <span>{refs ? `${refs} page mention${refs === 1 ? "" : "s"}, none checked` : "No page references"}</span>
              <span>Nothing to tick off</span>
              <span>{words} words to read</span>
            </div>
          ) : null}
        </div>
      </section>
    </>
  );
}

/** A small Markdown subset (headings, lists, bold, italic, code, paragraphs) rendered as React elements. */
function markdown(src: string): ReactNode[] {
  const out: ReactNode[] = [];
  const lines = src.replace(/\r/g, "").split("\n");
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      out.push(
        <p key={key++}>
          <strong>{inline(h[2])}</strong>
        </p>,
      );
      i++;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(<blockquote key={key++}>{inline(quote.join(" "))}</blockquote>);
      continue;
    }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) {
        items.push(<li key={items.length}>{inline(lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/, ""))}</li>);
        i++;
      }
      out.push(ordered ? <ol key={key++}>{items}</ol> : <ul key={key++}>{items}</ul>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4})\s|^\s*([-*•]|\d+[.)])\s+|^\s*>/.test(lines[i])) para.push(lines[i++]);
    out.push(<p key={key++}>{inline(para.join(" "))}</p>);
  }
  return out;
}

function inline(s: string): ReactNode[] {
  const parts = s.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g);
  return parts.map((p, i) =>
    p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : p.startsWith("`") && p.endsWith("`") ? <code key={i}>{p.slice(1, -1)}</code> : p.startsWith("*") && p.endsWith("*") && p.length > 2 ? <em key={i}>{p.slice(1, -1)}</em> : p,
  );
}
