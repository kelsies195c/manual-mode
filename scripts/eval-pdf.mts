// Page text extraction for the eval, in Node: the app's own reader (src/lib/pdf.ts readPage and
// stripRunning), so quotes are checked against the same text the app shows.
import fs from "node:fs";

export interface EvalPage {
  n: number;
  text: string;
  scanned?: boolean;
}

export async function readPages(file: string): Promise<EvalPage[]> {
  if (file.endsWith(".txt")) return textPages(fs.readFileSync(file, "utf8"));
  // the app's own page reader (src/lib/pdf.ts), running headers and footers taken out the same way
  const m = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { readPage, stripRunning } = await import("../src/lib/pdf");
  const pdf = await m.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  const read = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    read.push({ n, ...(await readPage(m, page)) });
    page.cleanup();
  }
  await pdf.destroy();
  return stripRunning(read).map((p) => ({ n: p.n, text: p.text, scanned: p.text.replace(/[^A-Za-z0-9]/g, "").length < 12 }));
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
  const { readPage, stripRunning } = await import("../src/lib/pdf");
  const { readFormFields, fieldsForModel } = await import("../src/lib/form-fields");
  const pdf = await m.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  try {
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) pages.push({ n, ...(await readPage(m, await pdf.getPage(n))), thumb: null, scanned: false });
    return fieldsForModel(await readFormFields(pdf, stripRunning(pages)));
  } finally {
    await pdf.destroy();
  }
}

/** A fillable PDF's pages (with text boxes) and fields, as the app reads them (to place lines in it). */
export async function readForm(file: string) {
  const m = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { readPage, stripRunning } = await import("../src/lib/pdf");
  const { readFormFields } = await import("../src/lib/form-fields");
  const pdf = await m.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  try {
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) pages.push({ n, ...(await readPage(m, await pdf.getPage(n))), thumb: null, scanned: false });
    stripRunning(pages);
    return { pages, fields: await readFormFields(pdf, pages) };
  } finally {
    await pdf.destroy();
  }
}
