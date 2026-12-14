// Copies runtime assets into public/: the pdf.js worker and its standard fonts (non-embedded fonts and
// the appearance of filled form fields), the OCR engine and data, and the sample PDFs from samples/ (if present).
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const pub = path.join(root, "public");

const worker = path.join(root, "node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs");
fs.copyFileSync(worker, path.join(pub, "pdf.worker.min.mjs"));
fs.cpSync(path.join(root, "node_modules/pdfjs-dist/standard_fonts"), path.join(pub, "pdf-fonts"), { recursive: true });

// OCR for scanned pages (loaded by the browser only when a page has no text layer): the tesseract.js
// worker, its WebAssembly engine (the LSTM builds; the app uses the LSTM engine only) and the English data.
const tess = path.join(pub, "tesseract");
fs.mkdirSync(path.join(tess, "core"), { recursive: true });
fs.mkdirSync(path.join(tess, "lang"), { recursive: true });
fs.copyFileSync(path.join(root, "node_modules/tesseract.js/dist/worker.min.js"), path.join(tess, "worker.min.js"));
const core = path.join(root, "node_modules/tesseract.js-core");
let engines = 0;
for (const f of fs.readdirSync(core)) {
  if (!/^tesseract-core.*lstm.*\.(wasm\.js|wasm)$/.test(f)) continue;
  fs.copyFileSync(path.join(core, f), path.join(tess, "core", f));
  engines++;
}
fs.copyFileSync(path.join(root, "node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"), path.join(tess, "lang", "eng.traineddata.gz"));

const samples = path.join(root, "samples");
const out = path.join(pub, "samples");
fs.mkdirSync(out, { recursive: true });
let copied = 0;
if (fs.existsSync(samples)) {
  for (const f of fs.readdirSync(samples)) {
    if (!f.endsWith(".pdf")) continue;
    fs.copyFileSync(path.join(samples, f), path.join(out, f));
    copied++;
  }
}
console.log(`[assets] pdf worker ready, OCR ready (${engines} engine files), ${copied} sample PDF(s) copied`);
