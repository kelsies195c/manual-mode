// Dev tool: re-check every quote of a saved program against a PDF with the same matcher the app uses.
// Usage: node scripts/check-quotes.mts <file.pdf> <program.txt>  (program dumped with `node scripts/shots.mjs dump`)
const m = await import(process.cwd() + "/node_modules/pdfjs-dist/legacy/build/pdf.mjs");
import fs from "node:fs";
import { createMatcher } from "../src/lib/verify.ts";
const [pdfPath, dumpPath] = process.argv.slice(2);
const pdf = await m.getDocument({ data: new Uint8Array(fs.readFileSync(pdfPath)) }).promise;
const pages = [];
for (let n = 1; n <= pdf.numPages; n++) { const c = await (await pdf.getPage(n)).getTextContent(); let t = ""; for (const it of c.items) { if (!("str" in it)) continue; t += it.str; if (it.hasEOL) t += "\n"; } pages.push({ n, text: t }); }
const mt = createMatcher(pages);
const prog = fs.readFileSync(dumpPath, "utf8");
let tot = 0, bad = 0;
for (const line of prog.split("\n")) {
  const mm = [...line.matchAll(/(\d+), "((?:[^"\\]|\\.)*)"/g)];
  for (const x of mm) { if (x[2].split(" ").length < 3) continue; tot++; const r = mt.match(Number(x[1]), x[2]); if (r.status === "not-found") { bad++; console.log("NF p" + x[1] + ": " + x[2]); } }
}
console.log(tot, "checked,", bad, "not found");
