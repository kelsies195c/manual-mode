"use client";
// "Ask a chatbot instead": the same model, answering in plain Markdown. Shown for contrast.

import { useRef, useState, type ReactNode } from "react";
import { askChat } from "@/lib/build-client";
import type { DocData } from "@/lib/pdf";

export function ChatPanel({ doc }: { doc: DocData }) {
  const [q, setQ] = useState("");
  const [asked, setAsked] = useState("");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  const onAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const question = q.trim();
    if (!question || busy) return;
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setBusy(true);
    setError(null);
    setAsked(question);
    setAnswer("");
    try {
      await askChat(doc, question, setAnswer, ctrl.signal);
    } catch (err) {
      if (!ctrl.signal.aborted) setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mm-chat" aria-label="Chatbot answer">
      <p className="mm-chat__note">The same model, answering the usual way: a paragraph you still have to read and follow.</p>
      <form className="mm-chat__form" onSubmit={onAsk}>
        <label className="mm-sr" htmlFor="mm-chat-q">
          Question
        </label>
        <input id="mm-chat-q" className="mm-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask the document anything" />
        <button className="mm-btn" type="submit" disabled={busy || !q.trim()}>
          {busy ? "Answering…" : "Ask"}
        </button>
      </form>
      {asked ? <p className="mm-chat__q">{asked}</p> : null}
      {error ? <p className="mm-error">{error}</p> : null}
      {answer ? <div className="mm-chat__a">{markdown(answer)}</div> : null}
    </section>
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
      const Tag = (`h${Math.min(6, h[1].length + 2)}`) as "h3";
      out.push(<Tag key={key++}>{inline(h[2])}</Tag>);
      i++;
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
    while (i < lines.length && lines[i].trim() && !/^(#{1,4})\s|^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) para.push(lines[i++]);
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
