// "What changed" on real documents, with the app's own page reader and the app's diff
// (src/lib/versions.ts): the W-4 2026 sample against the IRS's 2027 draft, the W-4 against
// itself, and two unrelated forms. No model call. Run: scripts/check-versions.sh
import { readPages } from "./eval-pdf.mts";
import { diffVersions, findPrevious, SAME_DOCUMENT, similarity } from "../src/lib/versions";

let fails = 0;
const ok = (cond: boolean, what: string) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
  if (!cond) fails++;
};
const w4 = await readPages("samples/irs-form-w4-2026.pdf");
const w4next = await readPages("eval/pdfs/irs-w4-2027-draft.pdf");
const w9 = await readPages("eval/pdfs/irs-w9.pdf");
const te13 = await readPages("samples/hmcts-te13-unpaid-penalty-charge.pdf");

const same = diffVersions(w4, w4);
ok(same.identical && same.top.length === 0, "the W-4 against itself: identical, nothing listed");

const s = similarity(w4, w4next);
ok(s >= SAME_DOCUMENT, `W-4 2026 vs the 2027 draft are one document (similarity ${s.toFixed(2)} >= ${SAME_DOCUMENT})`);
const d = diffVersions(w4, w4next);
console.log(`     ${d.changed} changed, ${d.added} new, ${d.removed} removed lines; first ones:`);
for (const c of d.top) console.log(`     ${c.kind.padEnd(7)} p${c.page} ${c.numbers?.length ? `[${c.numbers.map(([a, b]) => `${a} → ${b}`).join(", ")}] ` : ""}${c.text.slice(0, 110)}`);
ok(!d.identical && d.top.length > 0, "the 2027 draft has changes to show");
const all = diffVersions(w4, w4next, 1000);
ok(all.top.some((c) => c.numbers?.some(([a, b]) => a === "2026" && b === "2027")), "the year moved 2026 → 2027 on a changed line");
ok(d.top[0]?.numbers?.some(([a]) => a.startsWith("$")) ?? false, "the first change shown is an amount that moved");

for (const [name, other] of [["W-9", w9], ["TE13", te13]] as const) {
  const x = similarity(w4, other);
  ok(x < SAME_DOCUMENT, `W-4 vs ${name} are different documents (similarity ${x.toFixed(2)})`);
}
const saved = [
  { id: "te13", doc: { pages: te13 } },
  { id: "w4", doc: { pages: w4 } },
];
ok(findPrevious(w4next, saved)?.app.id === "w4", "a dropped 2027 draft finds the saved W-4");
ok(findPrevious(w9, saved) === null, "a dropped W-9 finds nothing");
console.log(fails ? `${fails} failed` : "all ok");
process.exit(fails ? 1 : 0);
