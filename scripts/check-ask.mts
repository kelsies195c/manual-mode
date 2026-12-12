// Ask → the right screen, with no model call: for each ready-made sample app, its example questions
// (askExamples) and where each question lands (routeQuestion), plus questions nothing answers.
// Run: scripts/check-ask.sh   (exit code 1 when an example misses its expected screen)

import fs from "node:fs";
import path from "node:path";
import { askExamples, routeQuestion } from "../src/lib/ask";

const want: Record<string, [string, RegExp][]> = {
  parking: [
    ["Can I still challenge this?", /^Deadline .*Send the witness statement/],
    ["What if I paid already?", /^Ask .*ground.* option=D\./],
  ],
  w4: [["What if I have two jobs?", /^Ask .*twoJobs/], ["How much do I get per child?", /^Ask kids/]],
  contract: [["Does it renew automatically?", /^Rule .*non-renewal/], ["Will they delete our data?", /^Rule .*Customer Content after termination/]],
  poker: [["Who shows first?", /^Rule .*Who shows first/]],
};
const nothing = ["What is the capital of France?", "Can I bring my dog?"];
let bad = 0;
for (const name of ["w4", "contract", "parking", "poker"]) {
  const pre = JSON.parse(fs.readFileSync(path.join("public/prebuilt", `${name}.json`), "utf8")) as { program: string; file: string };
  const examples = askExamples(pre.program, pre.file);
  console.log(`\n== ${name} (${pre.file})\nexamples: ${examples.map((q) => `“${q}”`).join("  ")}`);
  if (examples.length < 2) {
    bad++;
    console.log("  FAIL fewer than 2 examples");
  }
  const show = (q: string) => {
    const h = routeQuestion(pre.program, q);
    const s = h ? `${h.type} ${h.item ?? ""} [${h.label.slice(0, 70)}]${h.option ? ` option=${h.option.slice(0, 40)}` : ""} tab=${h.tab} p.${h.page ?? "-"} ${h.strength}` : "nothing";
    return s;
  };
  for (const q of examples) console.log(`  ${q}\n    -> ${show(q)}`);
  for (const [q, re] of want[name] ?? []) {
    const s = show(q);
    const ok = re.test(s);
    if (!ok) bad++;
    console.log(`  ${ok ? "ok  " : "FAIL"} ${q}\n    -> ${s}`);
  }
  for (const q of nothing) {
    const h = routeQuestion(pre.program, q);
    const ok = !h || h.strength === "closest";
    if (!ok) bad++;
    console.log(`  ${ok ? "ok  " : "FAIL"} (no answer expected) ${q}\n    -> ${show(q)}`);
  }
}
console.log(bad ? `\n${bad} problem(s)` : "\nall good");
process.exit(bad ? 1 : 0);
