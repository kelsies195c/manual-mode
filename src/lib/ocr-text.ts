// A scanned page's text from OCR: Tesseract's lines and words become the page text (one text line per
// OCR line) and the word boxes the source drawer highlights quotes with. Pure (no DOM), so the
// browser (src/lib/ocr.ts) and the scripts (scripts/ocr-node.mts) read a scan the same way.

import type { TextItemBox } from "./pdf";

export interface OcrBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface OcrWord {
  text: string;
  confidence: number;
  bbox: OcrBox;
}
export interface OcrLine {
  words: OcrWord[];
}
/** Tesseract's page result, as far as it is read here (blocks → paragraphs → lines → words). */
export interface OcrPage {
  blocks: { paragraphs: { lines: OcrLine[] }[] }[] | null;
}

/** The render scale OCR reads a page at (pdf.js scale 1 = 72 dpi): about 200 dpi, enough for form print. */
export const OCR_SCALE = 2.8;
/** The widest render, so a poster-sized page doesn't take the browser's memory. */
export const OCR_MAX_PX = 2600;

export function ocrScale(widthAt1: number): number {
  return Math.min(OCR_SCALE, OCR_MAX_PX / Math.max(1, widthAt1));
}

/** Words Tesseract is unsure of that are only marks (a box edge read as "|", a dot read as "»") are left out. */
const noise = (w: OcrWord) => w.confidence < 45 && !/[A-Za-z0-9]{2,}/.test(w.text);

/** Page text and word boxes (in the page's scale-1 coordinates) from an OCR result read at `scale`. */
export function ocrToPage(result: OcrPage, scale: number): { text: string; items: TextItemBox[]; words: number; confidence: number } {
  let text = "";
  const items: TextItemBox[] = [];
  let conf = 0;
  let n = 0;
  for (const block of result.blocks ?? [])
    for (const para of block.paragraphs)
      for (const line of para.lines) {
        const words = line.words.filter((w) => w.text.trim() && !noise(w));
        if (!words.length) continue;
        words.forEach((w, i) => {
          if (i) text += " ";
          const a = text.length;
          text += w.text.trim();
          items.push({ a, b: text.length, x: w.bbox.x0 / scale, y: w.bbox.y0 / scale, w: (w.bbox.x1 - w.bbox.x0) / scale, h: (w.bbox.y1 - w.bbox.y0) / scale });
          conf += w.confidence;
          n++;
        });
        text += "\n";
      }
  return { text: text.trimEnd(), items, words: n, confidence: n ? Math.round(conf / n) : 0 };
}

/** Is a page's text layer empty (a scan or an image)? The same rule the reader has always used. */
export const noTextLayer = (text: string) => text.replace(/[^A-Za-z0-9]/g, "").length < 12;
