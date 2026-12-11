// Page text extraction for the eval, in Node: the same pdf.js text joining as src/lib/pdf.ts
// (items joined, newline on hasEOL, a space between items that are visibly apart).
import fs from "node:fs";

export interface EvalPage {
  n: number;
  text: string;
  scanned?: boolean;
}

export async function readPages(file: string): Promise<EvalPage[]> {
  if (file.endsWith(".txt")) return textPages(fs.readFileSync(file, "utf8"));
  const m = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await m.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  const pages: EvalPage[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items = content.items;
    let text = "";
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!("str" in it)) continue;
      text += it.str;
      if (it.hasEOL) text += "\n";
      else if (it.str && !/\s$/.test(it.str)) {
        const next = items[i + 1];
        if (next && "str" in next && next.str && !/^\s/.test(next.str)) {
          const tx = m.Util.transform(vp.transform, it.transform);
          const h = Math.hypot(tx[2], tx[3]);
          const nx = m.Util.transform(vp.transform, next.transform)[4];
          if (nx - (tx[4] + it.width) > h * 0.15) text += " ";
        }
      }
    }
    text = text.trimEnd();
    pages.push({ n, text, scanned: text.replace(/[^A-Za-z0-9]/g, "").length < 12 });
    page.cleanup();
  }
  await pdf.destroy();
  return pages;
}

/** Plain text documents (the non-manual check) are cut into ~2,500-character "pages" at paragraph breaks. */
function textPages(raw: string): EvalPage[] {
  const paras = raw.replace(/\r\n/g, "\n").split(/\n{2,}/);
  const pages: EvalPage[] = [];
  let cur = "";
  for (const p of paras) {
    if (cur && cur.length + p.length > 2500) {
      pages.push({ n: pages.length + 1, text: cur.trim() });
      cur = "";
    }
    cur += p + "\n\n";
  }
  if (cur.trim()) pages.push({ n: pages.length + 1, text: cur.trim() });
  return pages;
}

/** A fillable PDF's fields as the app sends them to the model (same reader as the app); [] for other PDFs. */
export async function readFieldsForModel(file: string): Promise<{ key: string; page: number; type: string; label: string }[]> {
  if (!file.endsWith(".pdf")) return [];
  const m = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { readPage } = await import("../src/lib/pdf");
  const { readFormFields, fieldsForModel } = await import("../src/lib/form-fields");
  const pdf = await m.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  try {
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) pages.push({ n, ...(await readPage(m, await pdf.getPage(n))), thumb: null, scanned: false });
    return fieldsForModel(await readFormFields(pdf, pages));
  } finally {
    await pdf.destroy();
  }
}
