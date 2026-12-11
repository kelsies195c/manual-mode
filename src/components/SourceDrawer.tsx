"use client";
// The source drawer: the cited page rendered from the PDF, with the quoted passage highlighted
// over the page (from pdf.js text boxes) and as a text snippet underneath.

import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { boxesFor, renderPage, type DocData, type TextItemBox } from "@/lib/pdf";
import type { QuoteMatch } from "@/lib/verify";

export function SourceDrawer({
  doc,
  pdf,
  page,
  quote,
  match,
  onPage,
  onClose,
}: {
  doc: DocData;
  pdf: PDFDocumentProxy | null;
  page: number;
  quote?: string;
  match?: QuoteMatch;
  onPage: (n: number) => void;
  onClose: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [scale, setScale] = useState(0);
  const info = doc.pages.find((p) => p.n === page);
  const found = match && (match.status === "verified" || match.status === "moved") && match.page === page;
  const ranges: [number, number][] = found ? (match.parts ?? [[match.start, match.end]]) : [];
  const boxes: TextItemBox[] = info ? ranges.flatMap(([a, b]) => boxesFor(info, a, b)) : [];

  useEffect(() => {
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!pdf || !canvas.current || !wrap.current) return;
    let alive = true;
    const width = Math.min(wrap.current.clientWidth, 720);
    setScale(0);
    renderPage(pdf, page, canvas.current, width).then((s) => alive && setScale(s), () => {});
    return () => {
      alive = false;
    };
  }, [pdf, page]);

  // Scroll the highlight into view once the page is drawn.
  useEffect(() => {
    if (!scale || !boxes.length) return;
    wrap.current?.querySelector(".mm-drawer__mark")?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [scale, boxes.length]);

  const status = !match
    ? null
    : match.status === "verified"
      ? { cls: "ok", text: match.parts ? "Quote found on this page, in parts (each sentence is on the page)." : match.fuzzy ? "Quote found on this page (small differences in wording)." : "Quote found on this page, word for word." }
      : match.status === "moved"
        ? { cls: "ok", text: `Quote found on page ${match.page}. The app cited page ${match.cited}.` }
        : match.status === "missing"
          ? { cls: "weak", text: "This item has no quote, so it can’t be checked. Treat it with care." }
          : { cls: "weak", text: "This quote was not found anywhere in the document. Treat this item with care." };

  const snippet = found && info ? { before: info.text.slice(Math.max(0, match.start - 160), match.start), hit: info.text.slice(match.start, match.end), after: info.text.slice(match.end, match.end + 160) } : null;

  return (
    <div className="mm-drawer" role="dialog" aria-modal="false" aria-label={`Source: page ${page}`}>
      <div className="mm-drawer__head">
        <strong>Page {page}</strong>
        <span className="mm-muted"> of {doc.pageCount}</span>
        <div className="mm-drawer__nav">
          <button type="button" className="mm-btn mm-btn--ghost" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">
            ‹
          </button>
          <button type="button" className="mm-btn mm-btn--ghost" disabled={page >= doc.pageCount} onClick={() => onPage(page + 1)} aria-label="Next page">
            ›
          </button>
          <button ref={close} type="button" className="mm-btn mm-btn--ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      {status ? <p className={`mm-drawer__status mm-drawer__status--${status.cls}`}>{status.text}</p> : null}
      {quote ? <blockquote className="mm-drawer__quote">“{quote}”</blockquote> : null}
      <div className="mm-drawer__page" ref={wrap}>
        {info?.scanned ? <p className="mm-scanned">Scanned page: its text is not readable, so quotes on it can’t be checked.</p> : null}
        <div className="mm-drawer__canvas">
          <canvas ref={canvas} aria-label={`Page ${page} of the PDF`} />
          {scale
            ? boxes.map((b, i) => (
                <span
                  key={i}
                  className="mm-drawer__mark"
                  style={{ left: b.x * scale - 2, top: b.y * scale - 1, width: b.w * scale + 4, height: b.h * scale * 1.25 + 2 }}
                />
              ))
            : null}
          {!pdf ? <p className="mm-muted">Loading page…</p> : null}
        </div>
      </div>
      {snippet ? (
        <p className="mm-drawer__snippet">
          …{snippet.before}
          <mark>{snippet.hit}</mark>
          {snippet.after}…
        </p>
      ) : null}
    </div>
  );
}
