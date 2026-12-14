// OCR for scanned pages in Node, for the scripts: the same engine, data and page assembly as the
// browser (src/lib/ocr.ts → src/lib/ocr-text.ts), with pdf.js rendering through its Node canvas.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createWorker } from "tesseract.js";
import { noTextLayer, ocrScale, ocrToPage, type OcrPage } from "../src/lib/ocr-text";
import { MAX_OCR_PAGES } from "../src/lib/pdf";
import type { EvalPage } from "./eval-pdf.mts";

const require = createRequire(import.meta.url);
/** the English data the site serves from /tesseract/lang (scripts/prepare-assets.mjs) */
export const LANG_DIR = path.join(path.dirname(require.resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int");

type PdfDoc = Awaited<ReturnType<typeof import("pdfjs-dist/legacy/build/pdf.mjs").getDocument>["promise"]>;

/** A page drawn at the OCR scale, as PNG bytes (white behind it, as in the browser). */
export async function renderPng(pdf: PdfDoc, n: number, scale?: number): Promise<{ png: Buffer; scale: number }> {
  const page = await pdf.getPage(n);
  const s = scale ?? ocrScale(page.getViewport({ scale: 1 }).width);
  const vp = page.getViewport({ scale: s });
  const factory = (pdf as unknown as { canvasFactory: { create: (w: number, h: number) => { canvas: { toBuffer: (t: string) => Buffer }; context: CanvasRenderingContext2D } } }).canvasFactory;
  const { canvas, context } = factory.create(Math.ceil(vp.width), Math.ceil(vp.height));
  context.fillStyle = "#fff";
  context.fillRect(0, 0, Math.ceil(vp.width), Math.ceil(vp.height));
  await page.render({ canvasContext: context, viewport: vp, canvas: canvas as unknown as HTMLCanvasElement }).promise;
  page.cleanup();
  return { png: canvas.toBuffer("image/png"), scale: s };
}

export async function ocrWorker() {
  return createWorker("eng", 1, { langPath: LANG_DIR, cachePath: path.join(os.tmpdir(), "mm-tesseract-cache"), gzip: true });
}

/** Read the scanned pages of a PDF from their image (at most MAX_OCR_PAGES, as the app does); other pages are kept. */
export async function withOcr(file: string, pages: EvalPage[]): Promise<{ pages: EvalPage[]; ocrPages: number; ms: number }> {
  const scans = pages.filter((p) => p.scanned).map((p) => p.n).slice(0, MAX_OCR_PAGES);
  if (!scans.length) return { pages, ocrPages: 0, ms: 0 };
  const t0 = Date.now();
  const m = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await m.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  const worker = await ocrWorker();
  let ocrPages = 0;
  const out = pages.map((p) => ({ ...p }));
  try {
    for (const n of scans) {
      const { png, scale } = await renderPng(pdf, n);
      const { data } = await worker.recognize(png, {}, { blocks: true, text: false });
      const r = ocrToPage(data as unknown as OcrPage, scale);
      if (noTextLayer(r.text)) continue;
      const p = out.find((x) => x.n === n)!;
      p.text = r.text;
      p.scanned = false;
      ocrPages++;
    }
  } finally {
    await worker.terminate();
    await pdf.destroy();
  }
  return { pages: out, ocrPages, ms: Date.now() - t0 };
}
