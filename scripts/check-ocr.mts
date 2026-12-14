// OCR of a scanned form, with the engine, data and page assembly the app uses (src/lib/ocr-text.ts):
// scripts/fixtures/scanned-starter-checklist.pdf is the HMRC Starter checklist (eval/pdfs, OGL v3)
// drawn at 150 dpi, turned 0.4 degrees and saved as images only (scripts/make-scan.mts).
// Checks: the reader finds no text layer; OCR reads it back; most of the original's words come back;
// quotes copied from the original's text are found in the OCR text by the app's own quote matcher.
// Run: scripts/check-ocr.sh        (make the fixture again: scripts/check-ocr.sh --make)
import fs from "node:fs";
import { readPages } from "./eval-pdf.mts";
import { withOcr } from "./ocr-node.mts";
import { makeScan } from "./make-scan.mts";
import { createMatcher } from "../src/lib/verify";

const ORIGINAL = "eval/pdfs/hmrc-starter-checklist.pdf";
const FIXTURE = "scripts/fixtures/scanned-starter-checklist.pdf";
if (process.argv.includes("--make")) {
  await makeScan(ORIGINAL, FIXTURE, [1, 2]);
  console.log(`wrote ${FIXTURE} (${fs.statSync(FIXTURE).size} bytes)`);
}

let fails = 0;
const ok = (cond: boolean, what: string) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
  if (!cond) fails++;
};
const scan = await readPages(FIXTURE);
ok(scan.length === 2 && scan.every((p) => p.scanned), "the scan has 2 pages and no text layer (the reader marks both scanned)");
const t0 = Date.now();
const o = await withOcr(FIXTURE, scan);
ok(o.ocrPages === 2 && o.pages.every((p) => !p.scanned), `OCR read both pages (${((Date.now() - t0) / 1000).toFixed(1)} s)`);

const orig = (await readPages(ORIGINAL)).slice(0, 2);
const words = (t: string) => (t.toLowerCase().match(/[a-z]{3,}/g) ?? []);
for (const p of orig) {
  const got = new Set(words(o.pages[p.n - 1].text));
  const want = words(p.text);
  const recall = want.filter((w) => got.has(w)).length / Math.max(1, want.length);
  ok(recall >= 0.85, `page ${p.n}: ${(recall * 100).toFixed(0)}% of the original's words read back (>= 85%)`);
}
// quotes the model would copy: sentences of the original's text, checked against the OCR text
const m = createMatcher(o.pages);
const sentences = orig.flatMap((p) => p.text.split(/(?<=[.:])\s+|\n/).map((s) => ({ n: p.n, s: s.replace(/\s+/g, " ").trim() }))).filter((x) => x.s.split(" ").length >= 6 && x.s.split(" ").length <= 14);
const found = sentences.filter((x) => ["verified", "moved"].includes(m.match(x.n, x.s).status));
ok(sentences.length >= 10 && found.length / sentences.length >= 0.8, `${found.length} of ${sentences.length} sentences of the original are found as quotes in the OCR text (>= 80%)`);
const first = o.pages[0].text.split("\n").slice(0, 3).join(" | ");
console.log(`     page 1 begins: ${first.slice(0, 120)}`);
console.log(fails ? `${fails} failed` : "all ok");
process.exit(fails ? 1 : 0);
