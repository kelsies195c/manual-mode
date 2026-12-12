"use client";
// The end of a form: the real document, filled in. The app's lines go into the PDF's own fields
// (lib/fill.ts says which line goes where), pdf.js writes them into a copy of the file in the
// browser, and the person downloads it, opens it, or looks at the filled page right here. What the
// app can't know (a name, an ID number, a signature) is listed in the form's own words.
// A PDF with no fillable fields shows nothing: there is no document to hand back.
// Boxes that ask for the person's own details (name, address…) are filled from "Your details"
// (lib/profile.ts, kept in this browser) and listed as such. What the desk needs to know (is there
// a filled PDF, was it downloaded, what is left to do on it) is kept in the app's state.

import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useDoc } from "@/lib/doc-context";
import { leftForYou, offFields, placeLines, type FillLine } from "@/lib/fill";
import type { FormField } from "@/lib/form-fields";
import { fillForm, openPdf, renderPage } from "@/lib/pdf";
import { devNote, formatAmount } from "@/lib/format";
import { keyOf, usePersisted } from "@/lib/persist";
import { hasProfile, profileFills, useProfile, WANTS_WORD } from "@/lib/profile";
import type { FilledState } from "@/lib/desk";
import { docTitle } from "@/lib/locale";
import { Icon } from "../Icon";
import { ProfileDialog } from "../Profile";

export function FilledDoc({ title, lines }: { title: string; lines: FillLine[] }) {
  // `pdf` is set once the file is open: a saved app reads its PDF after the first render, so the
  // fill below runs again when it arrives (pdfBytes() is null until then)
  const { doc, fields, matcher, pdfBytes, pdf } = useDoc();
  const profile = useProfile();
  const placed = useMemo(() => (doc && fields.length ? placeLines(lines, fields, doc.pages, matcher) : []), [doc, fields, lines, matcher]);
  // Boxes no answer took that ask for one of the person's details.
  const mine = useMemo(() => {
    if (!doc || !placed.length) return { fills: [], askable: [] };
    return profileFills(fields, new Set(placed.filter((p) => p.field).map((p) => p.field as FormField)), profile, doc.pages);
  }, [doc, fields, placed, profile]);
  const mineFields = useMemo(() => new Set(mine.fills.map((m) => m.field)), [mine]);
  const off = useMemo(() => offFields(lines, fields), [lines, fields]);
  // What is left for the person: the profile's boxes count as filled.
  const left = useMemo(() => {
    if (!doc || !placed.length) return { items: [], headline: "" };
    const asPlaced = mine.fills.map((m) => ({ line: { label: m.wants, value: m.value }, field: m.field, how: "label" as const, value: m.value }));
    return leftForYou(
      fields.filter((f) => !mineFields.has(f) && !off.has(f)),
      [...placed, ...asPlaced],
      doc.pages,
    );
  }, [doc, fields, placed, mine, mineFields, off]);
  const inPdf = placed.filter((p) => p.field);
  const values = inPdf.filter((p) => p.value != null && p.value !== "");
  // a line with no box to write in by hand (a yes/no that points at no box is a question, not a line)
  // (a value that did go into a box, asked twice as two lines, is not missed: it is in the PDF)
  const norm = (v: unknown) => String(v ?? "").toLowerCase().replace(/[\s-]+/g, "");
  const inBoxes = new Set([...placed.filter((p) => p.field && p.line.value != null).map((p) => norm(p.line.value)), ...mine.fills.map((m) => norm(m.value))]);
  const missed = placed.filter((p) => !p.field && !(typeof p.line.value === "string" && inBoxes.has(norm(p.line.value))) && p.line.value != null && p.line.value !== 0 && p.line.value !== false && p.line.value !== "" && !(p.line.value === true && !p.line.field && !p.line.choice) && !/^signature$/i.test(p.line.label.replace(/^[\d.\s]+/, "").trim()));
  const previewPage = values[0]?.field?.page ?? inPdf[0]?.field?.page ?? mine.fills[0]?.field.page ?? 1;
  const writes = [...values.map((p) => ({ ids: p.field!.ids, value: p.value as string | boolean })), ...mine.fills.map((m) => ({ ids: m.field.ids, value: m.value }))];
  const key = JSON.stringify(writes);
  const [out, setOut] = useState<{ url: string; bytes: Uint8Array } | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [printing, setPrinting] = useState(false);
  // what the document calls itself ("TE13 witness statement", "Form W-4"), not the file name
  const name = doc ? docTitle(doc.title, doc.pages[0]?.text, doc.name) : "";

  // For the desk: there is a filled PDF, whether it was downloaded, and what is left to do on it.
  const [rec, setRec] = usePersisted<FilledState>([keyOf("filled", title)], undefined, {});
  const fillable = !!doc && fields.length > 0 && inPdf.length > 0;
  useEffect(() => {
    if (!fillable) return;
    if (rec.fillable && rec.left === left.headline && rec.name === name) return;
    setRec((r) => ({ ...r, fillable: true, left: left.headline, name }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fillable, left.headline, name]);

  // Fill a fresh copy of the PDF whenever the values change (nothing leaves the browser).
  useEffect(() => {
    const src = pdfBytes();
    if (!src || !inPdf.length) return;
    let alive = true;
    let url = "";
    const t = setTimeout(() => {
      fillForm(src, writes)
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
  }, [key, pdfBytes, pdf, inPdf.length]);

  if (!doc || !fields.length || !inPdf.length) return null;
  const file = `${doc.name.replace(/\.pdf$/i, "")}-filled.pdf`;
  const boxes = values.length + mine.fills.length;
  const markOf = (f: FormField, fromMe: boolean) => ({ x: f.x, y: f.y, w: f.w, h: f.h, mine: fromMe });
  const marks = [...values.filter((p) => p.field?.page === previewPage).map((p) => markOf(p.field!, !!p.line.mine)), ...mine.fills.filter((m) => m.field.page === previewPage).map((m) => markOf(m.field, true))];
  // what Your details filled: answers the interview took from them, and boxes no answer took
  const fromAnswers = values.filter((p, i) => p.line.mine && values.findIndex((q) => q.line === p.line) === i);
  const mineList = [...fromAnswers.map((p) => ({ key: p.field!.key, label: p.field!.label || p.line.label, value: String(p.line.value) })), ...mine.fills.map((m) => ({ key: m.field.key, label: m.field.label, value: m.value }))];
  const askable = mine.askable.filter((a) => !mineFields.has(a.field));
  const askWords = [...new Set(askable.map((a) => WANTS_WORD[a.wants]))];
  return (
    <section className="mm-filled" aria-label={`Your filled ${name}`}>
      <div className="mm-filled__main">
        <span className="mm-label">The real document</span>
        <h4 className="mm-filled__title">Your {name}, filled in</h4>
        <p className="mm-filled__sub">
          {boxes} {boxes === 1 ? "box" : "boxes"} filled on {pagesText([...values.map((p) => p.field!.page), ...mine.fills.map((m) => m.field.page)])} of the PDF itself
          {inPdf.length > values.length ? `, ${inPdf.length - values.length} left blank with nothing to enter` : ""}. The other fields stay fillable.
        </p>
        <div className="mm-filled__actions">
          {out ? (
            <a className="mm-btn mm-btn--primary mm-btn--lg" href={out.url} download={file} onClick={() => !rec.downloaded && setRec((r) => ({ ...r, downloaded: true }))}>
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
          {out ? (
            <button
              type="button"
              className="mm-btn mm-btn--quiet mm-btn--lg mm-filled__print"
              disabled={printing}
              onClick={() => {
                setPrinting(true);
                void printPdf(out.bytes, `Your filled ${name}`).finally(() => setPrinting(false));
              }}
            >
              <Icon name="print" />
              {printing ? "Preparing…" : "Print"}
            </button>
          ) : null}
        </div>
        <p className="mm-filled__private">
          <Icon name="lock" className="mm-icon--sm" />
          Filled in your browser — nothing is uploaded.
        </p>
        {mineList.length ? (
          <div className="mm-filled__mine">
            <span className="mm-label">From your details</span>
            <ul className="mm-filled__minelist">
              {mineList.map((m) => (
                <li key={m.key}>
                  <span className="mm-filled__minebox" aria-hidden="true" />
                  <span className="mm-filled__minelabel">{m.label}</span>
                  <strong className="mm-filled__minevalue">{m.value}</strong>
                </li>
              ))}
            </ul>
            <button type="button" className="mm-linkbtn" onClick={() => setEditing(true)}>
              <Icon name="user" className="mm-icon--sm" />
              Edit your details
            </button>
          </div>
        ) : askable.length ? (
          <p className="mm-filled__ask">
            <Icon name="user" className="mm-icon--sm" />
            <span>
              {askable.length === 1 ? "1 box asks" : `${askable.length} boxes ask`} for your {list(askWords)}.{" "}
              {hasProfile(profile) ? "Add the missing details once and they are filled on every form." : "Add your details once and Manual Mode fills them on every form."}
              <button type="button" className="mm-linkbtn" onClick={() => setEditing(true)}>
                {hasProfile(profile) ? "Edit your details" : "Add your details"}
              </button>
            </span>
          </p>
        ) : null}
        {left.items.length ? (
          <div className="mm-filled__left">
            <span className="mm-label">Left for you</span>
            {left.headline ? <p className="mm-filled__headline">{left.headline}</p> : null}
            <ul className="mm-filled__todo">
              {left.items.map((i) => (
                <li key={`${i.where}|${i.what}`} className={i.optional ? "is-optional" : undefined}>
                  <Icon name={i.sign ? "pen" : i.optional ? "info" : "right"} className="mm-icon--sm" />
                  <span>
                    {i.what}
                    {i.page ? <span className="mm-filled__where">{i.where && !/^page \d+$/.test(i.where) ? `${i.where}, page ${i.page}` : `page ${i.page}`}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {missed.length ? (
          <div className="mm-filled__missed">
            <Icon name="pen" className="mm-icon--sm" />
            <div>
              <p>{missed.length === 1 ? "One answer has no box of its own in this PDF. Write it in by hand:" : `${missed.length} answers have no box of their own in this PDF. Write them in by hand:`}</p>
              <ul>
                {missed.map((p) => (
                  <li key={p.line.label}>
                    <strong>{p.line.label.replace(/[\s:]+$/, "")}</strong>
                    {typeof p.line.value === "string" || typeof p.line.value === "number" ? <> “{typeof p.line.value === "number" ? formatAmount(p.line.value, p.line.unit) : p.line.value}”</> : p.line.value === true ? " (tick it)" : null}
                    {p.line.page ? <span className="mm-filled__where">next to its label on page {p.line.page}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}
        <Preview
          bytes={out?.bytes ?? null}
          url={out?.url ?? null}
          page={previewPage}
          marks={marks}
          pageWidth={doc.pages[previewPage - 1]?.width ?? 612}
          pageHeight={doc.pages[previewPage - 1]?.height ?? 792}
          name={name}
        />
      </div>
      <ProfileDialog open={editing} onClose={() => setEditing(false)} intro="Boxes on your forms that ask for these are filled from here. Change or delete them any time." />
    </section>
  );
}

/**
 * Print the filled PDF: every page drawn by pdf.js into a print-only sheet (the print stylesheet
 * hides the app while html has .mm-printing-doc), then the browser's print dialog.
 */
async function printPdf(bytes: Uint8Array, label: string) {
  const pdf = await openPdf(bytes.slice().buffer as ArrayBuffer);
  const box = document.createElement("div");
  box.id = "mm-printout";
  box.setAttribute("aria-hidden", "true");
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const c = document.createElement("canvas");
      await renderPage(pdf, n, c, 1100);
      const img = new Image();
      img.alt = `${label}, page ${n}`;
      img.src = c.toDataURL("image/jpeg", 0.92);
      await img.decode().catch(() => undefined);
      box.appendChild(img);
    }
  } finally {
    void pdf.destroy();
  }
  document.body.appendChild(box);
  document.documentElement.classList.add("mm-printing-doc");
  const done = () => {
    document.documentElement.classList.remove("mm-printing-doc");
    box.remove();
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  window.print();
  // Browsers that print without blocking still fire afterprint; this is the fallback.
  setTimeout(() => document.documentElement.classList.contains("mm-printing-doc") && !matchMedia("print").matches && done(), 60_000);
}

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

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
  marks: { x: number; y: number; w: number; h: number; mine?: boolean }[];
  pageWidth: number;
  pageHeight: number;
  name: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const [width, setWidth] = useState(0);
  const [whole, setWhole] = useState(false);
  // the same page as a picture, for printing the app (a canvas can print as a blank box)
  const [snap, setSnap] = useState("");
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
        if (!alive) return;
        setReady(true);
        // print resolution, drawn off screen
        const big = document.createElement("canvas");
        await renderPage(pdf, page, big, 1100);
        if (alive) setSnap(big.toDataURL("image/jpeg", 0.9));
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
          {snap ? <img className="mm-filled__printimg" src={snap} alt="" aria-hidden="true" /> : null}
          {ready && s
            ? marks.map((m, i) => <span key={i} className={`mm-filled__mark${m.mine ? " mm-filled__mark--mine" : ""}`} style={{ left: m.x * s - 1, top: m.y * s - 1, width: m.w * s + 2, height: m.h * s + 2 }} aria-hidden="true" />)
            : null}
        </div>
      </div>
      <figcaption className="mm-filled__cap">
        <span className="mm-meta">
          Page {page} of the filled PDF{band ? ", where your answers went" : ""}. Filled boxes are outlined here, not in the file{marks.some((m) => m.mine) ? "; dashed ones came from your details" : ""}.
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
