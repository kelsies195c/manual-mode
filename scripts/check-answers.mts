// Dev tool: the route's answer checks (src/app/api/build/consistency.ts, report only) on the ready-made
// apps in public/prebuilt/, with the PDF's pages and fillable fields as the app sends them. Every
// problem is listed (the prebuild gate shows the first three). No model call.
// Run: scripts/check-answers.sh [w4,contract,parking,poker]
import fs from "node:fs";
import path from "node:path";
import { checkConsistency } from "../src/app/api/build/consistency";
import { splitStatements } from "../src/lib/program-text";
import { fieldsForModel } from "../src/lib/form-fields";
import { readForm, readPages } from "./eval-pdf.mts";

const only = process.argv[2]?.split(",");
for (const f of fs.readdirSync("public/prebuilt").filter((x) => x.endsWith(".json"))) {
  const id = f.replace(/\.json$/, "");
  if (only && !only.includes(id)) continue;
  const j = JSON.parse(fs.readFileSync(path.join("public/prebuilt", f), "utf8")) as { file: string; program: string };
  const file = path.join("samples", j.file);
  const pages = await readPages(file);
  const form = await readForm(file);
  const fields = form.fields.length ? fieldsForModel(form.fields).map((x) => ({ ...x, label: x.label.slice(0, 100) })) : undefined;
  const r = checkConsistency(splitStatements(j.program), { name: j.file, pages, ...(fields ? { fields } : {}) }, { final: true, dry: true });
  console.log(`${id}: ${r.problems.length ? `${r.problems.length} problem(s)` : "every answer passes"}`);
  for (const p of r.problems) console.log(`  ${p}`);
}
