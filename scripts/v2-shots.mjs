// Round-2 features end to end in headless, muted Chrome, with checks and screenshots:
//   same    the W-4 dropped again while it is on the desk: "already on your desk", open the saved app (no model call)
//   version the IRS's 2027 W-4 draft dropped: "What changed since …" with the amounts that moved (build mocked)
//   ocr     a scanned form (scripts/fixtures/scanned-starter-checklist.pdf): read in the browser by OCR, and
//           the text the build request carries is checked (build mocked)
//   desk    a TE13 app with two dates (fixture program, build mocked), then "Add all … due dates" on the desk:
//           one .ics with one event per deadline
//   live    (LIVE=1) one real build of a real PDF with the model: the named stages, and the time to the first
//           usable screen measured in the page
// Usage: node scripts/v2-shots.mjs [BASE=http://127.0.0.1:3100] [W=1440] [H=900] [OUT=docs/shots/v2]
//        [ONLY=same,version,ocr,desk,live] [LIVE=1 LIVE_PDF=eval/pdfs/hmcts-n244-application-notice.pdf]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split(/=(.*)/s).slice(0, 2)));
const BASE = args.BASE ?? "http://127.0.0.1:3100";
const OUT = args.OUT ?? "docs/shots/v2";
const W = Number(args.W ?? 1440);
const H = Number(args.H ?? 900);
const ONLY = (args.ONLY ?? "same,version,ocr,desk" + (args.LIVE ? ",live" : "")).split(",");
const LIVE_PDF = args.LIVE_PDF ?? "eval/pdfs/hmcts-n244-application-notice.pdf";
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "mm-v2-"));
const CHROME = args.CHROME ?? path.join(process.env.HOME ?? "", ".cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell");
const phone = W < 700;
const size = phone ? "390" : "1440";
const W4 = "samples/irs-form-w4-2026.pdf";
const W4_NEXT = "eval/pdfs/irs-w4-2027-draft.pdf";
const SCAN = "scripts/fixtures/scanned-starter-checklist.pdf";
const TE13 = "samples/hmcts-te13-unpaid-penalty-charge.pdf";
const W4_PROGRAM = JSON.parse(fs.readFileSync("public/prebuilt/w4.json", "utf8")).program;
const TE13_PROGRAM = fs.readFileSync("scripts/fixtures/te13-desk.oui", "utf8");
const SCAN_PROGRAM = `root = ManualApp("Starter checklist", "From the HMRC Starter checklist", "form", [s1])
s1 = Section("What it asks", [c1])
c1 = Callout("note", "Give it to your employer", 1, "Do not send this form to HM Revenue and Customs", "The checklist goes to your employer, not to HMRC.")
`;

fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (ok, what) => {
  results.push({ ok, what });
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};
const ctx = await chromium.launchPersistentContext(path.join(SCRATCH, "profile"), {
  executablePath: CHROME,
  headless: true,
  viewport: { width: W, height: H },
  deviceScaleFactor: 1,
  isMobile: phone,
  hasTouch: phone,
  acceptDownloads: true,
  args: ["--mute-audio", "--no-first-run"],
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
const log = [];
page.on("console", (m) => log.push(`[${m.type()}] ${m.text()}`));
page.on("pageerror", (e) => log.push(`[pageerror] ${e.message}`));
const wait = (ms) => page.waitForTimeout(ms);
const shot = async (name, full = false) => {
  const file = path.join(OUT, `v2-${name}-${size}.png`);
  await page.screenshot({ path: file, fullPage: full });
  console.log("shot", file);
};
const home = async () => {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await wait(500);
};
const drop = (file) => page.locator("input[type=file]").first().setInputFiles(file);
/** a mocked build: the server says it is live and the build answers with a fixed program (no model call) */
const mock = async (program, onBody) => {
  await page.route("**/api/status", (r) => r.fulfill({ json: { live: true } }));
  await page.route("**/api/build", (r) => {
    onBody?.(r.request().postDataJSON());
    return r.fulfill({ contentType: "text/plain; charset=utf-8", body: program });
  });
};
const unmock = async () => {
  await page.unroute("**/api/status");
  await page.unroute("**/api/build");
};
const noToast = () => page.waitForSelector(".mm-toast", { state: "detached", timeout: 10_000 }).catch(() => {});

try {
  // The ready-made W-4 saved to the desk (no model call): the document the next two flows find.
  await home();
  await page.getByRole("button", { name: /ready-made app: .*W-4/i }).first().click();
  await page.waitForSelector(".mm-work--app .mm-interview", { timeout: 20_000 });
  await page.getByRole("button", { name: /Save to desk|^Save$/ }).first().click();
  await wait(1200);

  if (ONLY.includes("same")) {
    await home();
    let built = 0;
    await mock(W4_PROGRAM, () => built++);
    await drop(W4);
    await page.waitForSelector(".mm-app-note", { timeout: 30_000 });
    await wait(400);
    const note = await page.locator(".mm-app-note").innerText();
    check(/already on your desk/i.test(note) && built === 0, "the same W-4 again: 'already on your desk', and no build request");
    await shot("same");
    await page.getByRole("button", { name: "Open your saved app" }).click();
    await page.waitForSelector(".mm-work--app .mm-interview", { timeout: 20_000 });
    check(built === 0, "Open your saved app: the saved W-4 opens with no build request");
    await unmock();
  }

  if (ONLY.includes("version")) {
    await home();
    await mock(W4_PROGRAM);
    await drop(W4_NEXT);
    await page.waitForSelector(".mm-version", { timeout: 30_000 });
    await wait(300);
    const v = await page.locator(".mm-version").innerText();
    check(/What changed since/.test(v) && /\$16,100 → \$16,600|\$32,200 → \$33,200|\$24,150 → \$24,925/.test(v), "the 2027 draft: 'What changed since …' lists amounts that moved");
    await page.waitForSelector(".mm-work--app .mm-interview", { timeout: 30_000 });
    await noToast();
    await page.evaluate(() => window.scrollTo(0, 0));
    await wait(400);
    await shot("version");
    await page.locator(".mm-version .mm-chip").first().click();
    await wait(1200);
    await shot("version-page");
    await page.keyboard.press("Escape");
    await unmock();
  }

  if (ONLY.includes("ocr")) {
    await home();
    let body = null;
    await mock(SCAN_PROGRAM, (b) => (body = b));
    await drop(SCAN);
    const reading = await page.waitForSelector(".mm-stages__item.is-active >> text=/Reading scanned page/", { timeout: 60_000 }).catch(() => null);
    check(!!reading, "a scanned PDF: the stage reads 'Reading scanned page …'");
    if (reading) await shot("ocr-reading");
    await page.waitForSelector(".mm-work--app .mm-callout", { timeout: 120_000 });
    const sent = body?.doc?.pages ?? [];
    check(sent.length === 2 && /Starter checklist/i.test(sent[0]?.text ?? "") && /employer/i.test(sent[0]?.text ?? ""), `the build request carries the OCR text (page 1: ${JSON.stringify((sent[0]?.text ?? "").slice(0, 60))})`);
    const chip = page.locator(".mm-callout .mm-chip").first();
    const chipText = await chip.innerText().catch(() => "");
    check(!/not found/i.test(chipText), "the quote on the scanned page is found in the OCR text (solid chip)");
    await noToast();
    await shot("ocr-app");
    await chip.click();
    await wait(1500);
    await shot("ocr-page");
    await page.keyboard.press("Escape");
    await unmock();
  }

  if (ONLY.includes("desk")) {
    await home();
    await mock(TE13_PROGRAM);
    await drop(TE13);
    await page.waitForSelector(".mm-work--app .mm-interview", { timeout: 30_000 });
    await wait(1500);
    await page.locator(phone ? ".mm-tabs" : ".mm-contents").getByRole("tab", { name: /Dates/ }).first().click();
    await wait(500);
    await page.locator(".mm-form input[type=date]").first().fill("2026-12-14");
    await page.getByRole("button", { name: "Save the date" }).click();
    await wait(400);
    await page.locator(".mm-deadline", { hasText: "Send the witness statement" }).locator("input[type=date]").fill("2026-12-30");
    await wait(1500);
    await unmock();
    await home();
    await page.waitForSelector(".mm-nextup__cal", { timeout: 10_000 });
    const label = await page.locator(".mm-nextup__cal").innerText();
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 10_000 }), page.locator(".mm-nextup__cal").click()]);
    const file = path.join(SCRATCH, "desk.ics");
    await dl.saveAs(file);
    const ics = fs.readFileSync(file, "utf8");
    const events = (ics.match(/BEGIN:VEVENT/g) ?? []).length;
    const m = label.match(/(\d+)/);
    check(events >= 2 && (!m || Number(m[1]) === events) && /X-WR-CALNAME:Manual Mode deadlines/.test(ics), `the desk's calendar file: ${events} events, one per due date ("${label.trim()}")`);
    const uids = [...ics.matchAll(/^UID:(.*)$/gm)].map((x) => x[1].trim());
    check(new Set(uids).size === uids.length, "every event has its own stable UID");
    await page.locator(".mm-nextup").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.evaluate(() => window.scrollBy(0, -80));
    await wait(300);
    await shot("desk-calendar");
    fs.copyFileSync(file, path.join(OUT, `v2-desk-${size}.ics`));
  }

  if (ONLY.includes("live")) {
    // one real build with the model (the server must have a key): the stages, and the first usable screen
    await home();
    const t0 = Date.now();
    await drop(LIVE_PDF);
    const marks = {};
    const at = (k) => (marks[k] ??= (Date.now() - t0) / 1000);
    let shots = 0;
    for (;;) {
      const s = await page.evaluate(() => {
        const items = [...document.querySelectorAll(".mm-stages__item")];
        return {
          stages: items.map((li) => `${li.classList.contains("is-done") ? "✓" : li.classList.contains("is-active") ? "▶" : "·"} ${li.textContent}`),
          // the app's own rule (src/lib/first-screen.ts): the first tab's tool has its first items
          usable: items.some((li) => /ready to use/.test(li.textContent ?? "")) || !!items[2]?.classList.contains("is-done"),
          ready: !!document.querySelector(".mm-work--app"),
          error: document.querySelector(".mm-app-note.is-error")?.textContent ?? null,
        };
      });
      if (s.stages.length) at("stages");
      if (s.stages.some((x) => x.startsWith("✓ Planned"))) at("planned");
      if (s.usable) at("firstScreen");
      if (s.ready || s.error) {
        at("done");
        break;
      }
      if ((shots === 0 && marks.planned) || (shots === 1 && marks.firstScreen) || (shots === 2 && Date.now() - t0 > (marks.firstScreen ?? 0) * 1000 + 6000)) {
        console.log(`  ${((Date.now() - t0) / 1000).toFixed(1)} s: ${s.stages.join("  ")}`);
        // the build follows the part being written; for the shot, back to the top (the stages and the first tab)
        if (shots === 1)
          await page.evaluate(() => {
            const st = document.querySelector(".mm-stage");
            if (st) st.scrollTop = 0;
            window.scrollTo(0, 0);
          });
        await shot(`live-${["planned", "first", "writing"][shots]}`);
        shots++;
      }
      if (Date.now() - t0 > 200_000) break;
      await wait(250);
    }
    console.log("live marks (s):", JSON.stringify(marks));
    check(marks.firstScreen != null && marks.firstScreen <= 10, `live build of ${path.basename(LIVE_PDF)}: first usable screen in ${marks.firstScreen?.toFixed(1)} s (<= 10 s)`);
    await noToast();
    await shot("live-done");
    fs.writeFileSync(path.join(OUT, `v2-live-${size}.json`), JSON.stringify({ pdf: path.basename(LIVE_PDF), marks }, null, 1));
  }
} catch (e) {
  check(false, `FAILED: ${e.message}`);
  await shot("failure").catch(() => {});
} finally {
  fs.writeFileSync(path.join(SCRATCH, `console-${size}.log`), log.join("\n"));
  await ctx.close();
  console.log(`${results.filter((r) => r.ok).length}/${results.length} ok (console log: ${path.join(SCRATCH, `console-${size}.log`)})`);
  if (!process.env.KEEP) fs.rmSync(SCRATCH, { recursive: true, force: true });
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}
