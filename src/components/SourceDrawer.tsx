"use client";
// The source drawer: the cited page rendered from the PDF with the quoted passage highlighted (from
// pdf.js text boxes), the quote, and whether it was found. A side panel on desktop, a bottom sheet
// on phones. Zoom re-renders the page sharper; the highlight is placed in % so it follows.

import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { boxesFor, renderPage, type DocData, type TextItemBox } from "@/lib/pdf";
import type { QuoteMatch } from "@/lib/verify";
import { Icon } from "./Icon";

const ZOOMS = [1, 1.5, 2, 3];

/** One box per printed line: pdf.js splits lines into many items. */
function lineBoxes(items: TextItemBox[]): TextItemBox[] {
  const lines: TextItemBox[] = [];
  for (const b of [...items].sort((a, c) => a.y - c.y || a.x - c.x)) {
    const line = lines.find((l) => Math.abs(l.y - b.y) < Math.max(2, b.h * 0.5));
    if (line) {
      const x2 = Math.max(line.x + line.w, b.x + b.w);
      line.x = Math.min(line.x, b.x);
      line.w = x2 - line.x;
      line.h = Math.max(line.h, b.h);
    } else lines.push({ ...b });
  }
  return lines;
}

export function SourceDrawer({
  doc,
  pdf,
  pdfUrl,
  page,
  quote,
  match,
  onPage,
  onClose,
}: {
  doc: DocData;
  pdf: PDFDocumentProxy | null;
  pdfUrl: string | null;
  page: number;
  quote?: string;
  match?: QuoteMatch;
  onPage: (n: number) => void;
  onClose: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [drawn, setDrawn] = useState(0);
  const [zoom, setZoom] = useState(1);
  const info = doc.pages.find((p) => p.n === page);
  const ok = !!match && (match.status === "verified" || match.status === "moved");
  const closeMatch = ok && match.level === "close";
  const found = ok && match.page === page;
  // Not found: the passage on this page that shares the most words with the quote, outlined.
  const near = !ok && match?.nearest && match.nearest.page === page ? match.nearest : null;
  const ranges: [number, number][] = found ? (match.parts ?? [[match.start, match.end]]) : near ? [[near.start, near.end]] : [];
  const boxes = info ? lineBoxes(ranges.flatMap(([a, b]) => boxesFor(info, a, b))) : [];
  // What the page itself says, shown next to the quote when the wording differs.
  const pageWords = (closeMatch && found) || near ? passage(info?.text ?? "", ranges) : null;

  // Focus in, Escape out, Tab stays inside, focus goes back to the chip on close.
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab" && box.current) {
        const f = box.current.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], [tabindex='0']");
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus());
        else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, [onClose]);

  useEffect(() => {
    if (!pdf || !canvas.current || !scroller.current) return;
    let alive = true;
    const pad = parseFloat(getComputedStyle(scroller.current).paddingLeft) * 2 || 0;
    const width = Math.max(200, (scroller.current.clientWidth - pad) * zoom);
    setDrawn(0);
    renderPage(pdf, page, canvas.current, width).then(
      () => alive && setDrawn(width),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [pdf, page, zoom]);

  // Bring the highlight into view once the page is drawn.
  useEffect(() => {
    if (!drawn || !boxes.length) return;
    const hl = scroller.current?.querySelector<HTMLElement>(".mm-hl");
    const sc = scroller.current;
    if (!hl || !sc) return;
    const r = hl.getBoundingClientRect();
    const s = sc.getBoundingClientRect();
    sc.scrollBy({ top: r.top - s.top - s.height / 3, left: zoom > 1 ? r.left - s.left - s.width / 4 : 0, behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawn, boxes.length]);

  const status: { ok: boolean; close?: boolean; text: string; detail: string } | null = !match
    ? null
    : ok && closeMatch
      ? {
          ok: true,
          close: true,
          text: `Close match on page ${match.page}`,
          detail: match.status === "moved" ? `The app cited page ${match.cited}; the closest wording is on page ${match.page}, highlighted.` : "The page says it in slightly different words, highlighted above.",
        }
      : match.status === "verified"
        ? { ok: true, text: `Word for word on page ${page}`, detail: match.parts ? "Every sentence is on the page as quoted." : "The quote is on the page exactly as written." }
        : match.status === "moved"
          ? { ok: true, text: `Word for word on page ${match.page}`, detail: `The app cited page ${match.cited}; the words are on page ${match.page}.` }
          : match.status === "missing"
            ? { ok: false, text: "No quote to check", detail: "This item gives a page but no quote, so it can’t be checked. Treat it with care." }
            : near
              ? { ok: false, text: `Not in the document as quoted`, detail: "The closest passage on this page is outlined. Check it before you rely on this item." }
              : { ok: false, text: `Not in the document`, detail: `Page ${match.cited ?? page} doesn’t say this. The item stays in the app, greyed out, so you know to check it.` };

  const zi = ZOOMS.indexOf(zoom);
  return (
    <>
      <div className="mm-scrim" onClick={onClose} aria-hidden="true" />
      <aside ref={box} className="mm-drawer" role="dialog" aria-modal="true" aria-labelledby="mm-drawer-title">
        <span className="mm-drawer__grab" aria-hidden="true" />
        <header className="mm-drawer__head">
          <h2 id="mm-drawer-title" className="mm-drawer__title">
            Page {page} <span>of {doc.pageCount}</span>
          </h2>
          <div className="mm-drawer__zoom" role="group" aria-label="Zoom">
            <button type="button" className="mm-btn mm-btn--quiet mm-btn--icon mm-btn--sm" disabled={zi <= 0} onClick={() => setZoom(ZOOMS[zi - 1])} aria-label="Zoom out">
              <Icon name="minus" />
            </button>
            <span className="mm-meta mm-num" aria-live="polite">
              {Math.round(zoom * 100)}%
            </span>
            <button type="button" className="mm-btn mm-btn--quiet mm-btn--icon mm-btn--sm" disabled={zi >= ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[zi + 1])} aria-label="Zoom in">
              <Icon name="plus" />
            </button>
          </div>
          <button type="button" className="mm-btn mm-btn--quiet mm-btn--icon mm-btn--sm" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">
            <Icon name="left" />
          </button>
          <button type="button" className="mm-btn mm-btn--quiet mm-btn--icon mm-btn--sm" disabled={page >= doc.pageCount} onClick={() => onPage(page + 1)} aria-label="Next page">
            <Icon name="right" />
          </button>
          <button ref={close} type="button" className="mm-btn mm-btn--quiet mm-btn--icon mm-btn--sm" onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </header>
        <div className="mm-drawer__scroll" ref={scroller} tabIndex={0} aria-label={`Page ${page} of the PDF`}>
          {info?.scanned ? <p className="mm-codes__empty">This page is a scan: its text can’t be read, so quotes on it can’t be checked.</p> : info?.ocr ? <p className="mm-codes__empty">This page is a scan. Its text was read from the image in your browser (OCR), and quotes are checked against that reading.</p> : null}
          <div className={`mm-drawer__pagewrap${drawn ? " is-drawn" : ""}`} style={zoom > 1 ? { width: `${zoom * 100}%` } : undefined}>
            <canvas ref={canvas} role="img" aria-label={`Page ${page}${found && quote ? `, with the quote highlighted: ${quote}` : ""}`} />
            {drawn && info
              ? boxes.map((b, i) => (
                  <span
                    key={`${page}-${i}`}
                    className={`mm-hl${near ? " mm-hl--near" : ""}`}
                    style={{
                      ["--x" as string]: `${(b.x / info.width) * 100 - 0.4}%`,
                      ["--y" as string]: `${(b.y / info.height) * 100 - 0.2}%`,
                      ["--w" as string]: `${(b.w / info.width) * 100 + 0.8}%`,
                      ["--h" as string]: `${(b.h / info.height) * 100 * 1.25 + 0.3}%`,
                    }}
                  />
                ))
              : null}
            {!drawn ? <span className="mm-drawer__loading mm-skel mm-skel--block" aria-hidden="true" /> : null}
          </div>
        </div>
        <footer className="mm-drawer__foot">
          {status ? (
            <div className={`mm-drawer__status${status.ok ? "" : " is-unverified"}${status.close ? " is-close" : ""}`}>
              {status.close ? <span className="mm-drawer__approx" aria-hidden="true">≈</span> : <Icon name={status.ok ? "check" : "x"} />}
              {status.text}
            </div>
          ) : null}
          {quote && pageWords ? (
            <dl className="mm-drawer__compare">
              <div>
                <dt>The app quoted</dt>
                <dd className={`mm-drawer__quote${ok ? "" : " is-unverified"}`}>{quote}</dd>
              </div>
              <div>
                <dt>{near ? "Closest on this page" : "The page says"}</dt>
                <dd className="mm-drawer__quote mm-drawer__quote--page">{pageWords}</dd>
              </div>
            </dl>
          ) : quote ? (
            <blockquote className={`mm-drawer__quote${ok ? "" : " is-unverified"}`}>{quote}</blockquote>
          ) : null}
          <div className="mm-drawer__nav">
            <span className="mm-meta">{status ? status.detail : `${doc.name}, page ${page}`}</span>
            {pdfUrl ? (
              <a className="mm-btn mm-btn--sm" href={`${pdfUrl}#page=${page}`} target="_blank" rel="noopener noreferrer">
                <Icon name="open" className="mm-icon--sm" />
                Open the PDF here
              </a>
            ) : null}
          </div>
        </footer>
      </aside>
    </>
  );
}

/** The page's own words for the highlighted ranges, on one line, cut to a readable length. */
function passage(text: string, ranges: [number, number][]): string | null {
  if (!ranges.length) return null;
  const words = ranges
    .map(([a, b]) => text.slice(a, b))
    .join(" … ")
    .replace(/\s+/g, " ")
    .trim();
  return words.length > 360 ? `${words.slice(0, 357).trimEnd()}…` : words || null;
}
