// Dev check: two live builds the judges saw go wrong, saved as the app received them
// (scripts/fixtures/live-*.txt), through the route's checks (src/app/api/build/consistency.ts).
// No model call. Fails (exit 1) if a repair stops working.
// - W-4: the exempt question left out of the interview's list, filing status asked last with no step,
//   no exempt box line. Expect: exempt asked first and ticking its box, Steps 1(c)-4 skipped when exempt.
// - TE13: the Deadline in no tab, due "by the date shown on the order" but reading the signing date.
//   Expect: shown beside the Interview, reading a question that asks the order's date.
// Run: scripts/check-live.sh
import fs from "node:fs";
import { checkConsistency } from "../src/app/api/build/consistency";
import { splitStatements } from "../src/lib/program-text";
import { fieldsForModel } from "../src/lib/form-fields";
import { readForm, readPages } from "./eval-pdf.mts";

let failed = 0;
const expect = (what: string, ok: boolean) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};
async function run(fixture: string, pdf: string) {
  const file = `samples/${pdf}`;
  const form = await readForm(file);
  const fields = fieldsForModel(form.fields).map((x) => ({ ...x, label: x.label.slice(0, 100) }));
  const r = checkConsistency(splitStatements(fs.readFileSync(`scripts/fixtures/${fixture}`, "utf8")), { name: pdf, pages: await readPages(file), fields }, { final: false });
  const last = new Map<string, string>();
  for (const l of [...splitStatements(fs.readFileSync(`scripts/fixtures/${fixture}`, "utf8")), ...r.statements]) {
    const m = l.match(/^(\w+) = /);
    if (m) last.set(m[1], l);
  }
  return last;
}

const w4 = await run("live-w4-2026-12-12.txt", "irs-form-w4-2026.pdf");
const form = w4.get("form") ?? "";
const order = form.match(/Interview\("[^"]*", \[([^\]]*)\]/)?.[1].split(/,\s*/) ?? [];
const gated = (n: string) => (w4.get(n) ?? "").includes("!(exempt == true)");
expect("W-4: the exempt question is asked first", order[0] === "p13");
expect("W-4: its answer ticks the exempt box (c1_3)", [...w4.values()].some((l) => /= Outcome\(.*"exempt", .*"c1_3"\)$/.test(l)) && /p13_box/.test(form));
expect("W-4: filing status (Step 1(c)) is skipped when exempt", gated("p6"));
expect("W-4: Steps 2-4 questions are skipped when exempt", ["p7", "p8", "p9", "p10", "p11", "p12"].every(gated));
expect("W-4: name and address are still asked when exempt", ["p1", "p2", "p3", "p4"].every((n) => !gated(n)));

const te = await run("live-te13-2026-12-12.txt", "hmcts-te13-unpaid-penalty-charge.pdf");
const dl = te.get("deadline") ?? "";
const from = dl.match(/, null, "(\w+)", \d+, /)?.[1] ?? "";
expect("TE13: the Deadline is shown beside the Interview", /Section\("Fill it in", \[[^\]]*\bdeadline\b/.test(te.get("fill") ?? ""));
expect("TE13: it reads the date shown on the order, not the signing date", from !== "signDate" && /order for recovery/i.test(te.get(from) ?? [...te.values()].find((l) => l.includes(`Ask("${from}"`)) ?? ""));
process.exit(failed ? 1 : 0);
