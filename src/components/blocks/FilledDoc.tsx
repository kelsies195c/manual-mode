"use client";
// The end of a form: the real document, filled in. The app's lines go into the PDF's own fields
// (lib/fill.ts says which line goes where), pdf.js writes them into a copy of the file in the
// browser, and the person downloads it, opens it, or looks at the filled page right here. What the
// app can't know (a name, an ID number, a signature) is listed in the form's own words.
// A PDF with no fillable fields shows nothing: there is no document to hand back.

import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useDoc } from "@/lib/doc-context";
import { leftForYou, placeLines, type FillLine } from "@/lib/fill";
import { fillForm, openPdf, renderPage } from "@/lib/pdf";
import { devNote } from "@/lib/format";
import { Icon } from "../Icon";

/** "Form W-4 2026: Employee’s Withholding Certificate" -> "Form W-4 2026" */
function docName(title: string, file: string): string {
  const head = title.split(/:|\s[–—]\s/)[0].trim();
  if (head && head.length <= 40 && head.length < title.length) return head;
  if (title && title.length <= 32) return title;
  return file.replace(/\.pdf$/i, "") || "document";
}

export function FilledDoc({ title, lines }: { title: string; lines: FillLine[] }) {
  const { doc, fields, matcher, pdfBytes } = useDoc();
  const placed = useMemo(() => (doc && fields.length ? placeLines(lines, fields, doc.pages, matcher) : []), [doc, fields, lines, matcher]);
  const left = useMemo(() => (doc && placed.length ? leftForYou(fields, placed, doc.pages) : { items: [], headline: "" }), [doc, fields, placed]);
  const inPdf = placed.filter((p) => p.field);
  const values = inPdf.filter((p) => p.value != null && p.value !== "");
  // a line with no box to write in by hand (a yes/no that points at no box is a question, not a line)
  const missed = placed.filter((p) => !p.field && p.line.value != null && p.line.value !== 0 && p.line.value !== false && p.line.value !== "" && !(p.line.value === true && !p.line.field && !p.line.choice));
  const previewPage = values[0]?.field?.page ?? inPdf[0]?.field?.page ?? 1;
  const key = JSON.stringify(values.map((p) => [p.field?.key, p.value]));
  const [out, setOut] = useState<{ url: string; bytes: Uint8Array } | null>(null);
  const [failed, setFailed] = useState(false);

  // Fill a fresh copy of the PDF whenever the values change (nothing leaves the browser).
  useEffect(() => {
    const src = pdfBytes();
    if (!src || !inPdf.length) return;
    let alive = true;
    let url = "";
    const t = setTimeout(() => {
      fillForm(
        src,
        values.map((p) => ({ ids: p.field!.ids, value: p.value as string | boolean })),
      )
        .then((bytes) => {
          if (!alive) return;
          url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
          setOut({ url, bytes });
          setFailed(false);
        })
        .catch((err) => {
          devNote("Filling the PDF failed", err);
          if (alive) setFailed(true);
        });
    }, 120);
    return () => {
      alive = false;
      clearTimeout(t);
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, pdfBytes, inPdf.length]);

  if (!doc || !fields.length || !inPdf.length) return null;
  const name = docName(title, doc.name);
  const file = `${doc.name.replace(/\.pdf$/i, "")}-filled.pdf`;
  return (
    <section className="mm-filled" aria-label={`Your filled ${name}`}>
      <div className="mm-filled__main">
        <span className="mm-label">The real document</span>
        <h4 className="mm-filled__title">Your {name}, filled in</h4>
        <p className="mm-filled__sub">
          {values.length} {values.length === 1 ? "box" : "boxes"} filled on {pagesText(values.map((p) => p.field!.page))} of the PDF itself
          {inPdf.length > values.length ? `, ${inPdf.length - values.length} left blank with nothing to enter` : ""}. The other fields stay fillable.
        </p>
        <div className="mm-filled__actions">
          {out ? (
            <a className="mm-btn mm-btn--primary mm-btn--lg" href={out.url} download={file}>
              <Icon name="download" />
              Download your filled {name}
            </a>
          ) : (
            <span className="mm-btn mm-btn--primary mm-btn--lg is-busy" aria-disabled="true">
              <Icon name="download" />
              {failed ? "Couldn’t fill this PDF" : "Filling in the PDF…"}
            </span>
          )}
          {out ? (
            <a className="mm-btn mm-btn--lg" href={out.url} target="_blank" rel="noopener noreferrer">
              <Icon name="open" />
              Open the PDF here
            </a>
          ) : null}
        </div>
        <p className="mm-filled__private">
          <Icon name="lock" className="mm-icon--sm" />
          Filled in your browser — nothing is uploaded.
        </p>
        {left.items.length ? (
          <div className="mm-filled__left">
            <span className="mm-label">Left for you</span>
            {left.headline ? <p className="mm-filled__headline">{left.headline}</p> : null}
            <ul className="mm-filled__todo">
              {left.items.map((i) => (
                <li key={i.where} className={i.optional ? "is-optional" : undefined}>
                  <Icon name={i.sign ? "pen" : i.optional ? "info" : "right"} className="mm-icon--sm" />
                  <span>
                    <strong>{i.where}:</strong> {i.what}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {missed.length ? (
          <p className="mm-filled__missed">
            <Icon name="warn" className="mm-icon--sm" />
            No box found in the PDF for {missed.map((p) => p.line.label).join(", ")}: write {missed.length === 1 ? "it" : "them"} in by hand.
          </p>
        ) : null}
        <Preview
          bytes={out?.bytes ?? null}
          url={out?.url ?? null}
          page={previewPage}
          marks={values.filter((p) => p.field?.page === previewPage).map((p) => p.field!)}
          pageWidth={doc.pages[previewPage - 1]?.width ?? 612}
          pageHeight={doc.pages[previewPage - 1]?.height ?? 792}
          name={name}
        />
      </div>
    </section>
  );
}

function pagesText(ns: number[]): string {
  const u = [...new Set(ns)].sort((a, b) => a - b);
  if (!u.length) return "no values yet";
  return u.length === 1 ? `page ${u[0]}` : `pages ${u.slice(0, -1).join(", ")} and ${u[u.length - 1]}`;
}

/** Page N of the filled PDF, drawn by pdf.js from the saved file, with the filled boxes marked.
 * It opens on the band of the page where the answers went (readable at the panel's width), and can
 * show the whole page. */
function Preview({
  bytes,
  url,
  page,
  marks,
  pageWidth,
  pageHeight,
  name,
}: {
  bytes: Uint8Array | null;
  url: string | null;
  page: number;
  marks: { x: number; y: number; w: number; h: number }[];
  pageWidth: number;
  pageHeight: number;
  name: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const [width, setWidth] = useState(0);
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!bytes || !canvas.current || width < 50) return;
    let alive = true;
    let pdf: PDFDocumentProxy | null = null;
    void (async () => {
      try {
        pdf = await openPdf(bytes.slice().buffer as ArrayBuffer);
        if (!alive || !canvas.current) return;
        await renderPage(pdf, page, canvas.current, width);
        if (alive) setReady(true);
      } catch (err) {
        if (alive) devNote("Preview of the filled PDF failed", err);
      }
    })();
    return () => {
      alive = false;
      void pdf?.destroy();
    };
  }, [bytes, page, width]);
  const s = width ? width / pageWidth : 0;
  // the band from a little above the first filled box to a little below the last one
  const top = marks.length ? Math.max(0, Math.min(...marks.map((m) => m.y)) - 56) : 0;
  const bottom = marks.length ? Math.min(pageHeight, Math.max(...marks.map((m) => m.y + m.h)) + 24) : pageHeight;
  const band = !whole && marks.length > 0 && bottom - top < pageHeight * 0.7;
  return (
    <figure className="mm-filled__preview">
      <div
        ref={wrap}
        className={`mm-filled__sheet${ready ? " is-ready" : ""}`}
        style={s ? { height: Math.round((band ? bottom - top : pageHeight) * s) } : undefined}
      >
        <div className="mm-filled__page" style={band && s ? { transform: `translateY(${-Math.round(top * s)}px)` } : undefined}>
          <canvas ref={canvas} aria-label={`Page ${page} of your filled ${name}`} role="img" />
          {ready && s
            ? marks.map((m, i) => <span key={i} className="mm-filled__mark" style={{ left: m.x * s - 1, top: m.y * s - 1, width: m.w * s + 2, height: m.h * s + 2 }} aria-hidden="true" />)
            : null}
        </div>
      </div>
      <figcaption className="mm-filled__cap">
        <span className="mm-meta">
          Page {page} of the filled PDF{band ? ", where your answers went" : ""}. Filled boxes are outlined here, not in the file.
        </span>
        <span className="mm-row">
          {marks.length ? (
            <button type="button" className="mm-btn mm-btn--sm mm-btn--quiet" onClick={() => setWhole((w) => !w)} aria-expanded={whole}>
              <Icon name="expand" className="mm-icon--sm" />
              {whole ? "Show only your lines" : "Show the whole page"}
            </button>
          ) : null}
          {url ? (
            <a className="mm-btn mm-btn--sm" href={url} target="_blank" rel="noopener noreferrer">
              <Icon name="open" className="mm-icon--sm" />
              Full size
            </a>
          ) : null}
        </span>
      </figcaption>
    </figure>
  );
}
