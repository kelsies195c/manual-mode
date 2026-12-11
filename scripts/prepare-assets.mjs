// Copies runtime assets into public/: the pdf.js worker, and the sample PDFs from samples/ (if present).
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const pub = path.join(root, "public");

const worker = path.join(root, "node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs");
fs.copyFileSync(worker, path.join(pub, "pdf.worker.min.mjs"));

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
console.log(`[assets] pdf worker ready, ${copied} sample PDF(s) copied`);
