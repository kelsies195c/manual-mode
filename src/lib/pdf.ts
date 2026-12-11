"use client";
// PDF ingest in the browser with pdf.js: per-page text (with item boxes, for highlighting quotes),
// small thumbnails, and full page renders for the source drawer. Nothing is sent anywhere.

import type { PDFDocumentProxy } from "pdfjs-dist";
import { readFormFields, type FormField } from "./form-fields";

export interface TextItemBox {
  /** start/end offsets of this item in the page text */
  a: number;
  b: number;
  /** box in a scale-1 viewport (CSS px), top-left origin */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PageInfo {
  n: number;
  text: string;
  items: TextItemBox[];
  width: number;
  height: number;
  thumb: string | null;
  /** no readable text on this page (likely a scan or an image) */
  scanned: boolean;
}

export interface DocData {
  name: string;
  size: number;
  pageCount: number;
  pages: PageInfo[];
  chars: number;
  /** fillable form fields (AcroForm); absent in apps saved before forms were read */
  fields?: FormField[];
}

type PdfJs = typeof import("pdfjs-dist");
let lib: Promise<PdfJs> | null = null;

export function pdfjs(): Promise<PdfJs> {
  if (!lib) {
    // Legacy build: polyfills newer JS APIs (Map.getOrInsertComputed etc.) so older Chromium (e.g. Thorium 138) can open PDFs.
    lib = import("pdfjs-dist/legacy/build/pdf.mjs").then((m) => {
      m.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return m;
    });
  }
  return lib;
}

export async function openPdf(bytes: ArrayBuffer): Promise<PDFDocumentProxy> {
  const m = await pdfjs();
  // pdf.js transfers the buffer to its worker: give it a copy so the caller keeps the original.
  // Standard fonts: for PDFs that don't embed them, and for the appearance of filled form fields.
  return m.getDocument({ data: new Uint8Array(bytes.slice(0)), standardFontDataUrl: "/pdf-fonts/" }).promise;
}

const THUMB_W = 132;
const MAX_THUMBS = 120;

/** Read every page: text with boxes, size, a small JPEG thumbnail. */
export async function ingestPdf(
  bytes: ArrayBuffer,
  name: string,
  onProgress?: (done: number, total: number, page: PageInfo) => void,
  /** pages that get a thumbnail (the build view shows them all; an app that is already built needs only the cover) */
  thumbs = MAX_THUMBS,
): Promise<{ doc: DocData; pdf: PDFDocumentProxy }> {
  const m = await pdfjs();
  const pdf = await openPdf(bytes);
  const pages: PageInfo[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const { text, items, width, height } = await readPage(m, page);
    const scanned = text.replace(/[^A-Za-z0-9]/g, "").length < 12;
    let thumb: string | null = null;
    if (n <= thumbs) thumb = await renderToDataUrl(page, THUMB_W);
    const info: PageInfo = { n, text, items, width, height, thumb, scanned };
    pages.push(info);
    page.cleanup();
    onProgress?.(n, pdf.numPages, info);
  }
  // A fillable form's fields, so its app can hand back the filled PDF (none for most documents).
  const fields = await readFormFields(pdf, pages).catch(() => []);
  const doc: DocData = { name, size: bytes.byteLength, pageCount: pdf.numPages, pages, chars: pages.reduce((s, p) => s + p.text.length, 0), fields };
  return { doc, pdf };
}

type PdfPage = Awaited<ReturnType<PDFDocumentProxy["getPage"]>>;

/** One page's text, with the box of each text item (no DOM needed, so scripts can use it too). */
export async function readPage(m: Pick<PdfJs, "Util">, page: PdfPage): Promise<{ text: string; items: TextItemBox[]; width: number; height: number }> {
  const vp = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  let text = "";
  const items: TextItemBox[] = [];
  for (const it of content.items) {
    if (!("str" in it)) continue;
    const a = text.length;
    text += it.str;
    const tx = m.Util.transform(vp.transform, it.transform);
    const h = Math.hypot(tx[2], tx[3]);
    if (it.str.trim()) items.push({ a, b: text.length, x: tx[4], y: tx[5] - h, w: it.width, h });
    if (it.hasEOL) text += "\n";
    else if (it.str && !/\s$/.test(it.str)) {
      // pdf.js usually emits separate space items; this keeps words apart when it doesn't.
      const next = content.items[content.items.indexOf(it) + 1];
      if (next && "str" in next && next.str && !/^\s/.test(next.str)) {
        const nx = m.Util.transform(vp.transform, next.transform)[4];
        if (nx - (tx[4] + it.width) > h * 0.15) text += " ";
      }
    }
  }
  // Item offsets point into this text, so it is only trimmed at the end.
  return { text: text.trimEnd(), items, width: vp.width, height: vp.height };
}

async function renderToDataUrl(page: PdfPage, width: number) {
  const base = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: width / base.width });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
  return canvas.toDataURL("image/jpeg", 0.72);
}

/** Render one page into a canvas at a CSS width; returns the scale used. */
export async function renderPage(pdf: PDFDocumentProxy, n: number, canvas: HTMLCanvasElement, cssWidth: number): Promise<number> {
  const page = await pdf.getPage(n);
  const base = page.getViewport({ scale: 1 });
  const scale = cssWidth / base.width;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const vp = page.getViewport({ scale: scale * dpr });
  running.get(canvas)?.cancel();
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${(base.height * scale).toFixed(1)}px`;
  const ctx = canvas.getContext("2d");
  if (!ctx) return scale;
  // One render per canvas at a time: a newer request cancels the one still drawing.
  running.get(canvas)?.cancel();
  const task = page.render({ canvas, canvasContext: ctx, viewport: vp });
  running.set(canvas, task);
  try {
    await task.promise;
  } finally {
    if (running.get(canvas) === task) running.delete(canvas);
  }
  return scale;
}

const running = new WeakMap<HTMLCanvasElement, { cancel(): void }>();

/** Render page 1 of a PDF to a JPEG data URL (sample covers on the home screen). */
export async function renderCover(bytes: ArrayBuffer, width: number): Promise<{ url: string | null; pages: number }> {
  const pdf = await openPdf(bytes);
  try {
    const page = await pdf.getPage(1);
    const url = await renderToDataUrl(page, width);
    page.cleanup();
    return { url, pages: pdf.numPages };
  } finally {
    void pdf.destroy();
  }
}

/** Boxes (scale 1) of the text items that overlap a character range of the page text. */
export function boxesFor(page: PageInfo, start: number, end: number): TextItemBox[] {
  return page.items.filter((it) => it.b > start && it.a < end);
}

/** A copy of a PDF form with these field values set. pdf.js writes each value and its appearance,
 * the other fields stay fillable. Runs in the browser; nothing is uploaded. */
export async function fillForm(bytes: ArrayBuffer, values: { ids: string[]; value: string | boolean }[]): Promise<Uint8Array> {
  const pdf = await openPdf(bytes);
  try {
    for (const v of values) for (const id of v.ids) pdf.annotationStorage.setValue(id, { value: v.value });
    return await pdf.saveDocument();
  } finally {
    void pdf.destroy();
  }
}
