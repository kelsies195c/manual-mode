"use client";
// OCR for scanned pages, in the browser. Tesseract (tesseract.js, WebAssembly) is loaded only when a
// page has no text layer: its code, engine and English data come from this site (/tesseract/, copied
// there by scripts/prepare-assets.mjs), and the page image never leaves the browser.

import type { PDFDocumentProxy } from "pdfjs-dist";
import { ocrScale, ocrToPage, type OcrPage } from "./ocr-text";
import type { TextItemBox } from "./pdf";

type Worker = { recognize: (image: HTMLCanvasElement, options?: object, output?: object) => Promise<{ data: OcrPage }>; terminate: () => Promise<unknown> };

async function startWorker(): Promise<Worker> {
  const T = await import("tesseract.js");
  return (await T.createWorker("eng", 1, {
    workerPath: "/tesseract/worker.min.js",
    corePath: "/tesseract/core",
    langPath: "/tesseract/lang",
    // the trained data is cached in IndexedDB after the first scan
    cacheMethod: "write",
  })) as unknown as Worker;
}

export interface OcrResult {
  n: number;
  text: string;
  items: TextItemBox[];
  confidence: number;
}

/**
 * Read the given pages' images. `onPage` is called before each page (for "Reading the image of page
 * 3"). Pages are read one at a time with one worker, so a long scan doesn't take the machine.
 */
export async function ocrPages(pdf: PDFDocumentProxy, pages: number[], onPage?: (n: number, done: number, total: number) => void, signal?: AbortSignal): Promise<OcrResult[]> {
  if (!pages.length) return [];
  const worker = await startWorker();
  const out: OcrResult[] = [];
  try {
    for (const [i, n] of pages.entries()) {
      if (signal?.aborted) break;
      onPage?.(n, i, pages.length);
      const page = await pdf.getPage(n);
      const scale = ocrScale(page.getViewport({ scale: 1 }).width);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
      page.cleanup();
      const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
      const r = ocrToPage(data, scale);
      out.push({ n, text: r.text, items: r.items, confidence: r.confidence });
      canvas.width = canvas.height = 0;
    }
  } finally {
    await worker.terminate().catch(() => undefined);
  }
  return out;
}
