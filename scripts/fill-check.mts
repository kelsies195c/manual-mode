// Dev tool: the filled-PDF path without a browser, with the same code the app runs.
// Usage (bundled by scripts/fill-check.sh):
//   fields <file.pdf>                                   the form's fields as the app reads them
//   fill <file.pdf> <prebuilt.json> <answers.json> <out.pdf>   answer the program's Interview, place its lines, save
//   values <file.pdf>                                   every field that has a value (e.g. a downloaded PDF)
//   text <file.pdf>                                     each page's text as the app reads it (running headers and footers out)
import fs from "node:fs";
import * as m from "pdfjs-dist/legacy/build/pdf.mjs";
import { readFormFields } from "../src/lib/form-fields";
import { leftForYou, placeLines, type FillLine } from "../src/lib/fill";
import { readPage, stripRunning, type PageInfo } from "../src/lib/pdf";
import { createMatcher } from "../src/lib/verify";
import { tryEvaluate, type Value } from "../src/lib/expr";

const [cmd, file, ...rest] = process.argv.slice(2);
const open = (f: string) => m.getDocument({ data: new Uint8Array(fs.readFileSync(f)), verbosity: 0 }).promise;

async function read(f: string) {
  const pdf = await open(f);
  const pages: PageInfo[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const r = await readPage(m, await pdf.getPage(n));
    pages.push({ n, ...r, thumb: null, scanned: false });
  }
  stripRunning(pages);
  return { pdf, pages, fields: await readFormFields(pdf, pages) };
}

/** name = Component(args) statements of a program whose arguments are JSON literals */
function calls(program: string, type: string): { name: string; args: unknown[] }[] {
  const out: { name: string; args: unknown[] }[] = [];
  for (const line of program.split("\n")) {
    const mm = line.match(new RegExp(`^\\s*(\\w+)\\s*=\\s*${type}\\((.*)\\)\\s*$`));
    if (!mm) continue;
    try {
      out.push({ name: mm[1], args: JSON.parse(`[${mm[2]}]`) });
    } catch {
      console.warn(`skipped ${mm[1]}: arguments are not plain literals`);
    }
  }
  return out;
}

if (cmd === "fields") {
  const { fields } = await read(file);
  for (const f of fields) console.log(`${f.key.padEnd(10)} p${f.page} ${f.type.padEnd(8)} ${(f.tag ?? "").padEnd(5)} [${f.section ?? ""}] ${f.label}${f.on ? ` (on: ${f.on})` : ""}`);
  console.log(`${fields.length} fields`);
} else if (cmd === "fill") {
  const [prebuiltPath, answersPath, outPath] = rest;
  const { pdf, pages, fields } = await read(file);
  // NOTAG=1: place by the quotes' positions only (checks the "near" path on its own)
  if (process.env.NOTAG) for (const f of fields) f.tag = undefined;
  const program: string = JSON.parse(fs.readFileSync(prebuiltPath, "utf8")).program;
  const answers: Record<string, Value> = JSON.parse(fs.readFileSync(answersPath, "utf8"));
  // Outcome(label, formula, page, quote, unit?, showIf?, field?), worked out in order like the Interview does
  const vars: Record<string, Value> = { ...answers };
  const lines: FillLine[] = [];
  for (const o of calls(program, "Outcome")) {
    const [label, formula, page, quote, , showIf, field] = o.args as [string, string, number, string, string?, string?, string?];
    const v = tryEvaluate(formula, vars).value;
    if (v != null) vars[o.name] = v;
    if (showIf && tryEvaluate(showIf, vars).value !== true) continue;
    lines.push({ label, value: v, page, quote, field: field ?? undefined });
  }
  const placed = placeLines(lines, fields, pages, createMatcher(pages));
  for (const p of placed) console.log(`${p.line.label.padEnd(42)} ${String(p.line.value).padEnd(7)} -> ${p.field ? `${p.field.key} p${p.field.page} (${p.how})` : "not placed"} = ${JSON.stringify(p.value)}`);
  const left = leftForYou(fields, placed, pages);
  console.log(`left for you: ${left.headline}`);
  for (const i of left.items) console.log(`  - ${i.where}: ${i.what}${i.optional ? " (optional)" : ""}`);
  for (const p of placed) if (p.field && p.value != null && p.value !== "") for (const id of p.field.ids) pdf.annotationStorage.setValue(id, { value: p.value });
  fs.writeFileSync(outPath, await pdf.saveDocument());
  console.log(`saved ${outPath}`);
} else if (cmd === "values") {
  const pdf = await open(file);
  const fo = (await pdf.getFieldObjects()) ?? {};
  for (const [name, ws] of Object.entries(fo))
    for (const w of ws as { type?: string; value?: unknown; exportValues?: string }[])
      if (w.type && w.value && w.value !== "Off") console.log(`${name}: ${JSON.stringify(w.value)}`);
} else if (cmd === "text") {
  const { pages } = await read(file);
  for (const p of pages) console.log(`[[p${p.n}]]\n${p.text}\n`);
} else console.log("usage: fields|fill|values|text <file.pdf> …");
