"use client";
// Pictures for lookup entries: when a quote sits right under (or beside) a picture on its page, like
// a road sign above its label, the entry shows that picture, cropped from the rendered page. The
// pictures are the PDF's own raster images, found in the page's drawing operations with pdf.js, so
// nothing is described or guessed: what shows is what the page prints next to the quoted words.

import { useEffect, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useDoc } from "./doc-context";
import { boxesFor, pdfjs, type DocData } from "./pdf";
import type { QuoteMatch } from "./verify";

/** A box in a scale-1 viewport (CSS px), top-left origin, like the text boxes of PageInfo. */
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Matrix = [number, number, number, number, number, number];

const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

const images = new WeakMap<PDFDocumentProxy, Map<number, Promise<Box[]>>>();
const renders = new WeakMap<PDFDocumentProxy, Map<number, Promise<HTMLCanvasElement | null>>>();
const crops = new WeakMap<PDFDocumentProxy, Map<string, Promise<string | null>>>();
const memo = <K, V>(store: WeakMap<PDFDocumentProxy, Map<K, V>>, pdf: PDFDocumentProxy, key: K, make: () => V): V => {
  let m = store.get(pdf);
  if (!m) store.set(pdf, (m = new Map()));
  if (!m.has(key)) m.set(key, make());
  return m.get(key) as V;
};

/** Where the page paints raster images (each image fills the unit square of the current matrix). */
function pageImages(pdf: PDFDocumentProxy, n: number): Promise<Box[]> {
  return memo(images, pdf, n, async () => {
    const { OPS } = await pdfjs();
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const ops = await page.getOperatorList();
    const paints = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject].filter((x) => x != null));
    let ctm: Matrix = [1, 0, 0, 1, 0, 0];
    const stack: Matrix[] = [];
    const out: Box[] = [];
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i] as unknown[];
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      else if (fn === OPS.transform) ctm = mul(ctm, args as Matrix);
      else if (fn === OPS.paintFormXObjectBegin) {
        stack.push(ctm);
        if (Array.isArray(args[0]) && args[0].length === 6) ctm = mul(ctm, args[0] as Matrix);
      } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      else if (paints.has(fn)) {
        const m = mul(vp.transform as Matrix, ctm);
        const pts = [apply(m, 0, 0), apply(m, 1, 0), apply(m, 0, 1), apply(m, 1, 1)];
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
        // Pictures, not hairlines, backgrounds or full-page scans.
        if (box.w >= 14 && box.h >= 14 && box.w < vp.width * 0.6 && box.h < vp.height * 0.5) out.push(box);
      }
    }
    page.cleanup();
    return out;
  });
}

/** The picture a quote is the caption of: right above it (a sign over its label) or right beside it. */
function pictureFor(quote: Box, pics: Box[]): Box | null {
  let best: { box: Box; gap: number } | null = null;
  for (const p of pics) {
    const overlapX = Math.min(p.x + p.w, quote.x + quote.w) - Math.max(p.x, quote.x);
    const overlapY = Math.min(p.y + p.h, quote.y + quote.h) - Math.max(p.y, quote.y);
    let gap = Infinity;
    // above: the caption starts under the picture and shares its column
    if (overlapX > Math.min(p.w, quote.w) * 0.4 && quote.y >= p.y + p.h - 3) gap = quote.y - (p.y + p.h);
    // beside: the text starts right of the picture and shares its rows
    else if (overlapY > Math.min(p.h, quote.h) * 0.5 && quote.x >= p.x + p.w - 3) gap = quote.x - (p.x + p.w);
    if (gap <= Math.max(18, Math.min(p.h, p.w) * 0.3) && (!best || gap < best.gap)) best = { box: p, gap };
  }
  return best?.box ?? null;
}

const SCALE = 2;

function pageCanvas(pdf: PDFDocumentProxy, n: number): Promise<HTMLCanvasElement | null> {
  return memo(renders, pdf, n, async () => {
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale: SCALE });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
    page.cleanup();
    // The crops of one page are cut within moments of each other; the full render isn't kept.
    setTimeout(() => renders.get(pdf)?.delete(n), 5000);
    return canvas;
  });
}

/** A PNG of the picture the quote captions, cropped from its page; null when there is none. */
export function figureFor(pdf: PDFDocumentProxy, doc: DocData, match: QuoteMatch): Promise<string | null> {
  const n = match.page;
  const info = n ? doc.pages.find((p) => p.n === n) : undefined;
  if (!n || !info || (match.status !== "verified" && match.status !== "moved")) return Promise.resolve(null);
  return memo(crops, pdf, `${n}:${match.start}:${match.end}`, async () => {
    const boxes = boxesFor(info, match.start, match.end);
    if (!boxes.length) return null;
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    const quote = { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
    const pic = pictureFor(quote, await pageImages(pdf, n));
    if (!pic) return null;
    const canvas = await pageCanvas(pdf, n);
    if (!canvas) return null;
    const pad = 3;
    const sx = Math.max(0, Math.floor((pic.x - pad) * SCALE));
    const sy = Math.max(0, Math.floor((pic.y - pad) * SCALE));
    const sw = Math.min(canvas.width - sx, Math.ceil((pic.w + pad * 2) * SCALE));
    const sh = Math.min(canvas.height - sy, Math.ceil((pic.h + pad * 2) * SCALE));
    const out = document.createElement("canvas");
    out.width = sw;
    out.height = sh;
    out.getContext("2d")?.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return out.toDataURL("image/png");
  });
}

/** The picture an entry's quote captions on its page (null while looking, or when there is none). */
export function useFigure(match: QuoteMatch | null): string | null {
  const { doc, pdf } = useDoc();
  const [url, setUrl] = useState<{ key: string; url: string | null } | null>(null);
  const ok = !!match && !!match.page && (match.status === "verified" || match.status === "moved");
  const key = ok && match ? `${match.page}:${match.start}:${match.end}` : "";
  useEffect(() => {
    if (!pdf || !doc || !match || !key) return;
    let alive = true;
    figureFor(pdf, doc, match)
      .catch(() => null)
      .then((u) => alive && setUrl({ key, url: u }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf, doc, key]);
  return url && url.key === key ? url.url : null;
}
