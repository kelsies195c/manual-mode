// Drives the running app in headless Chrome and saves screenshots (dev tool).
// Usage: node scripts/shots.mjs <flow> [KEY=VALUE ...]
//   BASE=http://127.0.0.1:3433  CHROME=/path/to/chrome  OUT=docs/shots  W=1440 H=900  PREFIX=polish
//   PROFILE=/tmp/mm-shots/profile  PROGRAMS=/tmp/mm-shots/programs
// Flows (SAMPLE = w4 | contract | parking | poker):
//   home      home screen (no model call)
//   build     build SAMPLE live (one model call): mid-stream, app, save; writes the program to PROGRAMS
//   replay    build SAMPLE from the recorded program in PROGRAMS (no model call): mid-stream + app
//   reopen    open the saved app for SAMPLE from the shelf (no model call): every tab, drawers
//   step      phone step mode for the first StepWizard of the saved SAMPLE app (no model call)
//   compare   saved SAMPLE app + "Ask a chatbot instead" (one model call); QUESTION=...
//   edit      saved SAMPLE app + one "Change it" (one model call); REQUEST=...
//   upload    choose PDF=<path> through the file picker (one model call unless it has no text); NAME=...
//   drop      drag a non-PDF over the drop zone and drop it (no model call)
//   ready     open the ready-made SAMPLE app from its card (no model call): main tab and its story parts
//   fill      ready-made SAMPLE Interview answered with ANSWERS=Yes,2,1,1200,,50: the filled-PDF done screen, download to PDF_OUT
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const args = Object.fromEntries(process.argv.slice(3).map((a) => a.split(/=(.*)/s).slice(0, 2)));
const flow = process.argv[2] ?? "home";
const BASE = args.BASE ?? "http://127.0.0.1:3433";
const OUT = args.OUT ?? "docs/shots";
const W = Number(args.W ?? 1440);
const H = Number(args.H ?? 900);
const PREFIX = args.PREFIX ?? "polish";
const SAMPLE = args.SAMPLE ?? "w4";
const SCRATCH = args.SCRATCH ?? "/tmp/mm-shots";
const PROGRAMS = args.PROGRAMS ?? path.join(SCRATCH, "programs");
const CHROME =
  args.CHROME ??
  path.join(process.env.HOME ?? "", ".cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell");
const PROFILE = args.PROFILE ?? path.join(SCRATCH, "profile");
const FILES = { w4: "irs-form-w4-2026.pdf", contract: "common-paper-csa-v1.0.pdf", parking: "hmcts-te13-unpaid-penalty-charge.pdf", poker: "roberts-rules-of-poker-holdem.pdf" };
const FILE = FILES[SAMPLE] ?? SAMPLE;
const CARD = { w4: /w-4|tax form/i, contract: /cloud service|contract/i, parking: /te13|parking|court/i, poker: /poker/i };
const phone = W < 700;
const tag = `${SAMPLE}${phone ? "-390" : "-1440"}`;

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(PROGRAMS, { recursive: true });
const ctx = await chromium.launchPersistentContext(PROFILE, {
  executablePath: CHROME,
  headless: true,
  viewport: { width: W, height: H },
  deviceScaleFactor: 1,
  isMobile: phone,
  hasTouch: phone,
  args: ["--mute-audio", "--no-first-run"],
});
// The OpenUI Inspect widget mounts itself in development; screenshots show the app only.
await ctx.addInitScript(() => (globalThis[Symbol.for("openui.devtools.autoMount")] = true));
const page = ctx.pages()[0] ?? (await ctx.newPage());
// PDF_SWAP=<file>: serve another PDF as the sample (e.g. a printed copy with no fillable fields)
if (args.PDF_SWAP) await page.route(`**/samples/${FILE}`, (r) => r.fulfill({ contentType: "application/pdf", body: fs.readFileSync(args.PDF_SWAP) }));
const log = [];
page.on("console", (m) => log.push(`[${m.type()}] ${m.text()}`));
page.on("pageerror", (e) => log.push(`[pageerror] ${e.message}`));
const shot = async (name, full = false) => {
  const file = path.join(OUT, `${PREFIX}-${name}.png`);
  if (!phone) await page.mouse.move(W - 2, H - 2);
  await page.screenshot({ path: file, fullPage: full });
  console.log("saved", file);
};
const wait = (ms) => page.waitForTimeout(ms);
const status = () => page.locator(".mm-status").first().innerText().catch(() => "");

async function openSaved() {
  await page.waitForSelector(".mm-shelf__item", { timeout: 15_000 });
  const title = { w4: /w-4/i, contract: /cloud service|contract/i, parking: /penalty|te13|challenge/i, poker: /poker|hold/i }[SAMPLE] ?? new RegExp(SAMPLE, "i");
  await page.locator(".mm-shelf__item", { hasText: title }).first().click();
  await page.waitForSelector(".mm-app", { timeout: 20_000 });
  await wait(900);
}

async function startSample() {
  await page.waitForSelector(".mm-sample, .mm-rail__item", { timeout: 15_000 });
  const card = page.locator(".mm-sample, .mm-rail__item", { hasText: CARD[SAMPLE] }).first();
  // cards with a ready-made app build live from their "Build it live" button
  const live = card.getByRole("button", { name: /build it live/i });
  if (await live.count()) await live.first().click();
  else await card.click();
}

async function midstream(minParts = 2) {
  await page.waitForSelector(".mm-app:not(.mm-app--skel)", { timeout: 120_000 });
  for (let i = 0; i < 240; i++) {
    const s = await status();
    const m = s.match(/Part (\d+) of (\d+)/);
    if (!/Building|Trying/.test(s) || (m && Number(m[1]) >= minParts && (await page.locator(".mm-page.is-lit").count()))) break;
    await wait(250);
  }
  if (await page.locator(".mm-work--build .mm-status:not(.is-error)").count()) await shot(`build-${tag}`);
}

async function waitApp() {
  await page.waitForSelector(".mm-work--app, .mm-app-note.is-error", { timeout: 220_000 });
  await wait(1200);
}

/** Fill a date box (Day/Month/Year parts in the document's order) with "YYYY-MM-DD". */
async function fillDate(scope, iso) {
  const [y, m, d] = (iso ?? "").split("-");
  for (const [k, v] of [["d", d], ["m", m], ["y", y]]) {
    const el = scope.locator(`.mm-date__part--${k} input`).first();
    if (await el.count()) await el.fill(v ?? "");
  }
}

/**
 * Answer the Interview's current card from a plan ([[regex, answer], ...] matched against the question,
 * or for a step of several boxes against "<step question> <box label>"), then move on. A step of several
 * boxes is filled box by box and sent with its Next button. Returns what was answered, for the log.
 */
async function answerCard(iv, plan, beforeSend = async () => {}) {
  const card = iv.locator(".mm-interview__card").first();
  const head = (await card.locator(".mm-interview__q").first().innerText()).replace(/\s+/g, " ").trim();
  const pick = (t) => plan.find(([re]) => re.test(t))?.[1];
  if (await card.evaluate((el) => el.classList.contains("mm-interview__card--step"))) {
    const said = [];
    const fields = card.locator(".mm-interview__field");
    for (let k = 0; k < (await fields.count()); k++) {
      const f = fields.nth(k);
      const label = (await f.locator(".mm-interview__field-label").innerText()).replace(/\s+/g, " ").trim();
      const a = pick(label) ?? pick(`${head} ${label}`);
      said.push(`${label}=${a ?? "-"}`);
      if (a == null) continue;
      if (await f.locator(".mm-date").count()) await fillDate(f, a);
      else if (await f.locator("input").count()) await f.locator("input").first().fill(a);
      else if (await f.locator(".mm-interview__opt").count()) {
        const yes = /^yes$/i.test(a) ? "Yes" : /^no$/i.test(a) ? "No" : null;
        await (yes ? f.locator(".mm-interview__opt", { hasText: new RegExp(`^${yes}$`) }) : f.locator(".mm-interview__opt", { hasText: a })).first().click();
      }
    }
    await beforeSend();
    await card.locator("button[type=submit]").first().evaluate((b) => b.click());
    return `${head} [${said.join("; ")}]`;
  }
  const a = pick(head);
  const date = card.locator(".mm-date");
  const input = card.locator(".mm-interview__num-in input").first();
  const opts = card.locator(".mm-interview__opt");
  if (await date.count()) {
    if (a) await fillDate(card, a);
    await beforeSend();
    await card.locator("button[type=submit]").first().evaluate((b) => b.click());
  } else if (await input.count()) {
    await input.fill(a ?? "");
    await input.press("Enter");
  } else if ((await opts.count()) === 2 && /^(yes|no)$/i.test(await opts.first().innerText())) await opts.filter({ hasText: new RegExp(`^${a && /^yes$/i.test(a) ? "Yes" : "No"}$`) }).first().click();
  else await (a ? opts.filter({ hasText: a }).first() : opts.first()).click();
  return `${head} -> ${a ?? "(default)"}`;
}

async function tabs() {
  const sel = phone ? ".mm-tabs__tab" : ".mm-contents__item[role=tab]";
  return page.locator(sel);
}

try {
  await page.goto(BASE, { waitUntil: "networkidle" });
  if (flow === "home") {
    await page.waitForFunction(() => document.querySelectorAll(".mm-sample__cover img").length >= 3, null, { timeout: 30_000 }).catch(() => {});
    await wait(600);
    await shot(`home${phone ? "-390" : "-1440"}${args.SUFFIX ?? ""}`);
    if (args.FULL) await shot(`home${phone ? "-390" : "-1440"}-full`, true);
  } else if (flow === "build" || flow === "replay") {
    if (flow === "replay") {
      const program = fs.readFileSync(path.join(PROGRAMS, `${FILE}.txt`), "utf8");
      await page.evaluate(([f, p, cps]) => (localStorage.setItem(`mm-replay:${f}`, p), localStorage.setItem("mm-replay-cps", cps)), [FILE, program, args.CPS ?? "900"]);
    } else await page.evaluate((f) => localStorage.removeItem(`mm-replay:${f}`), FILE);
    await startSample();
    if (args.READING) {
      await page.waitForSelector(".mm-page.is-reading", { timeout: 20_000 }).catch(() => {});
      await shot(`reading-${tag}`);
    }
    await midstream(Number(args.PARTS ?? 2));
    await waitApp();
    console.log("status:", await page.locator(".mm-trust__line").innerText().catch(() => "?"));
    await shot(`app-${tag}`);
    if (flow === "build") {
      await page.getByRole("button", { name: /Save app/ }).click();
      await page.waitForSelector("button:has-text('Saved')", { timeout: 10_000 });
      await wait(400);
      await shot(`saved-toast-${tag}`);
      const dump = await page.evaluate(
        (f) =>
          new Promise((resolve) => {
            const req = indexedDB.open("manual-mode", 1);
            req.onsuccess = () => {
              const g = req.result.transaction("apps").objectStore("apps").getAll();
              g.onsuccess = () => resolve(g.result.filter((a) => a.docName === f).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.program ?? null);
            };
          }),
        FILE,
      );
      if (dump) fs.writeFileSync(path.join(PROGRAMS, `${FILE}.txt`), dump);
      console.log("program saved:", !!dump);
    } else await page.evaluate((f) => localStorage.removeItem(`mm-replay:${f}`), FILE);
  } else if (flow === "reopen") {
    await page.waitForSelector(".mm-shelf__item", { timeout: 15_000 });
    await page.waitForFunction(() => document.querySelectorAll(".mm-sample__cover img").length >= 3, null, { timeout: 30_000 }).catch(() => {});
    await wait(300);
    await shot(`home-shelf${phone ? "-390" : "-1440"}`);
    await openSaved();
    const t = await tabs();
    const n = await t.count();
    for (let i = 0; i < Math.max(1, n); i++) {
      if (n) {
        await t.nth(i).click();
        await wait(500);
        await page.evaluate(() => window.scrollTo(0, 0));
        await wait(200);
      }
      await shot(`app-${tag}-tab${i + 1}`);
      if (args.FULL) await shot(`app-${tag}-tab${i + 1}-full`, true);
    }
    if (n) await t.nth(Number(args.CHIPTAB ?? 0)).click();
    await wait(300);
    const chip = page.locator(".mm-app__panel:not([hidden]) .mm-chip:not(.is-unverified):not(.mm-chip--range), .mm-app__body > .mm-section .mm-chip:not(.is-unverified):not(.mm-chip--range)").nth(Number(args.CHIP ?? 0));
    if (await chip.count()) {
      await chip.scrollIntoViewIfNeeded();
      await chip.click();
      await page.waitForSelector(".mm-drawer__pagewrap.is-drawn", { timeout: 15_000 });
      await wait(1100);
      console.log("highlight boxes:", await page.locator(".mm-hl").count());
      await shot(`drawer-${tag}`);
      if (!phone) {
        await page.getByRole("button", { name: "Zoom in" }).click();
        await page.waitForSelector(".mm-drawer__pagewrap.is-drawn", { timeout: 15_000 });
        await wait(1100);
        await shot(`drawer-zoom-${tag}`);
      }
      await page.keyboard.press("Escape");
    }
    // A quote that wasn't found, if this app has one.
    for (let i = 0; i < Math.max(1, n); i++) {
      if (n) await t.nth(i).click();
      await wait(250);
      const weak = page.locator(".mm-chip.is-unverified:visible").first();
      if (await weak.count()) {
        await weak.scrollIntoViewIfNeeded();
        await wait(200);
        await shot(`unverified-${tag}`);
        await weak.click();
        await wait(1200);
        await shot(`drawer-notfound-${tag}`);
        await page.keyboard.press("Escape");
        break;
      }
    }
  } else if (flow === "step") {
    await openSaved();
    const t = await tabs();
    const n = await t.count();
    for (let i = 0; i < n; i++) {
      await t.nth(i).click();
      await wait(250);
      if (await page.locator(".mm-wizard__focusbtn:visible").count()) break;
    }
    const btn = page.locator(".mm-wizard__focusbtn:visible").first();
    await btn.scrollIntoViewIfNeeded();
    await wait(300);
    await shot(`wizard-inline-${tag}`);
    await btn.click();
    await wait(500);
    for (let k = 0; k < Number(args.STEPS ?? 2); k++) {
      await page.locator(".mm-stepmode .mm-actionbar .mm-btn--primary").click();
      await wait(350);
    }
    await shot(`stepmode-${tag}`);
  } else if (flow === "compare") {
    await openSaved();
    await page.getByRole("switch", { name: "Ask a chatbot instead" }).click();
    await wait(400);
    if (args.QUESTION) await page.fill("#mm-chat-q", args.QUESTION);
    await page.getByRole("button", { name: /Ask the chatbot/ }).click();
    await page.waitForFunction(() => !document.querySelector(".mm-compare__form button")?.textContent?.includes("Answering"), null, { timeout: 120_000 });
    await wait(600);
    await shot(`compare-${tag}`);
  } else if (flow === "upload") {
    await page.locator("input[type=file]").setInputFiles(args.PDF);
    await page.waitForSelector(".mm-work--app, .mm-app-note.is-error", { timeout: 220_000 });
    await wait(1500);
    await shot(`state-${args.NAME ?? "upload"}${phone ? "-390" : "-1440"}`);
  } else if (flow === "drop") {
    await page.locator("input[type=file]").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
    await wait(500);
    await shot(`state-notpdf${phone ? "-390" : "-1440"}`);
  } else if (flow === "ready") {
    await page.waitForSelector(".mm-sample, .mm-rail__item", { timeout: 15_000 });
    const t0 = Date.now();
    const card = page.locator(".mm-sample, .mm-rail__cell", { hasText: CARD[SAMPLE] }).first();
    await card.getByRole("button", { name: /ready-made/i }).first().click();
    await page.waitForSelector(".mm-work--app .mm-app:not(.mm-app--skel)", { timeout: 20_000 });
    console.log(`ready-made app on screen in ${Date.now() - t0} ms`);
    await page.waitForFunction(() => /quotes found/.test(document.querySelector(".mm-trust__line")?.textContent ?? "") || innerWidth < 700, null, { timeout: 10_000 }).catch(() => {});
    await wait(900);
    console.log("trust:", await page.locator(".mm-trust__line").innerText().catch(() => "(rail hidden)"), "| label:", await page.locator(".mm-builtby").innerText().catch(() => "none"), "| skipped:", await page.locator(".mm-skipped").count());
    await shot(`ready-${tag}-main`);
    const openTab = async (re) => {
      const t = page.locator(phone ? ".mm-tabs__tab" : ".mm-contents__item[role=tab]", { hasText: re }).first();
      if (await t.count()) await t.click();
      await wait(500);
    };
    const show = async (loc, name, pad = 90) => {
      if (phone) pad = Math.max(pad, 140); // the sticky bar and tab strip
      await loc.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await page.evaluate((y) => window.scrollBy(0, -y), pad);
      const main = page.locator(".mm-stage");
      await main.evaluate((el, y) => el.scrollBy(0, -y), pad).catch(() => {});
      await wait(400);
      await shot(name);
    };
    if (SAMPLE === "w4") {
      // Answer the interview: yes to the first yes/no, 2 children, 1 other dependent, then skip the rest.
      const iv = page.locator(".mm-interview").first();
      await show(iv, `ready-${tag}-hero`, 70);
      const answers = ["Yes", "2", "1", "1200", "", "50"];
      for (const a of answers) {
        const yes = iv.locator(".mm-interview__opt", { hasText: /^Yes$/ });
        const num = iv.locator(".mm-interview__num-in input, input[type=number], input[inputmode]").first();
        if (await num.count()) {
          if (a && /^\d+$/.test(a)) await num.fill(a);
          await num.press("Enter");
        } else if (await yes.count()) await yes.first().click();
        else await iv.locator(".mm-interview__opt").first().click().catch(() => {});
        await wait(350);
      }
      await show(iv, `ready-${tag}-lines`, 70);
      for (let i = 0; i < 6 && !(await iv.locator(".mm-interview__answers").count()); i++) {
        const num = iv.locator("input").first();
        if (await num.count()) await num.press("Enter");
        else await iv.locator(".mm-interview__opt").first().click().catch(() => {});
        await wait(300);
      }
      await show(iv, `ready-${tag}-done`, 70);
      await openTab(/worksheet/i);
      const calc = page.locator(".mm-calc").first();
      if (await calc.count()) await show(calc, `ready-${tag}-worksheet`);
    } else if (SAMPLE === "contract" || SAMPLE === "parking") {
      const iv = page.locator(".mm-interview").first();
      if (await iv.count()) await show(iv, `ready-${tag}-hero`, 70);
      const due = page.locator(".mm-deadline").first();
      if (await due.count()) await show(due, `ready-${tag}-deadline`);
      // the contract's "what does it say about …?" lookup
      await openTab(/rules|contract says|terms/i);
      const search = page.locator(".mm-rules input, input[type=search]").first();
      if (await search.count()) {
        await search.fill(args.SEARCH ?? "terminat");
        await wait(500);
        const hit = page.locator(".mm-rules button, .mm-rule button").first();
        if (await hit.count()) await hit.click().catch(() => {});
        await wait(400);
        await show(search, `ready-${tag}-rules`);
      }
    } else if (SAMPLE === "poker") {
      const bet = page.locator(".mm-bet").first();
      for (const n of ["Ana", "Ben", "Cy", "Dee"]) {
        await bet.locator("input").first().fill(n);
        await bet.locator("input").first().press("Enter");
      }
      await bet.getByRole("button", { name: /deal/i }).first().click();
      await wait(400);
      await show(bet, `ready-${tag}-hero`, 70);
      // Preflop: call, call, raise, call ... then check through the flop
      const acts = ["call", "call", "raise", "call", "call", "call"];
      for (const a of acts) {
        const b = bet.locator(".mm-bet__acts button", { hasText: new RegExp(`^${a}`, "i") }).first();
        if (await b.count()) await b.click();
        else await bet.locator(".mm-bet__acts button").nth(1).click().catch(() => {});
        await wait(200);
      }
      await show(bet, `ready-${tag}-flop`, 70);
      await openTab(/rules/i);
      const search = page.locator(".mm-rules input, input[type=search]").first();
      if (await search.count()) {
        await search.fill("string");
        await wait(500);
        const hit = page.getByRole("button", { name: /string/i }).first();
        if (await hit.count()) await hit.click().catch(() => {});
        await wait(400);
        await show(search, `ready-${tag}-legal`);
      }
    }
  } else if (flow === "edit") {
    await openSaved();
    if (args.TAB) await page.getByRole("tab", { name: new RegExp(args.TAB, "i") }).first().click();
    const box = page.locator(".mm-check__btn:visible").first();
    if (await box.count()) await box.click();
    await page.fill("#mm-change", args.REQUEST ?? "add a checklist for daily cleaning");
    await page.getByRole("button", { name: "Apply the change" }).click();
    await page.waitForSelector(".mm-change.is-applying", { timeout: 10_000 });
    await wait(1500);
    await shot(`applying-${tag}`);
    await page.waitForSelector(".mm-change:not(.is-applying)", { timeout: 200_000 });
    await wait(700);
    await shot(`edited-${tag}`);
    const rev = page.locator(".mm-revised:visible").first();
    if (await rev.count()) {
      await rev.scrollIntoViewIfNeeded();
      await wait(300);
      await shot(`revised-${tag}`);
    }
  } else if (flow === "fill") {
    // The ready-made SAMPLE app's Interview answered with ANSWERS (comma separated, in question order:
    // Yes/No for a yes/no, a number, or empty to skip), then the done screen with the filled PDF:
    // screenshots, and the downloaded file saved to PDF_OUT.
    const answers = (args.ANSWERS ?? "Yes,2,1,1200,,50").split(",");
    const card = page.locator(".mm-sample, .mm-rail__cell", { hasText: CARD[SAMPLE] }).first();
    await card.getByRole("button", { name: /ready-made/i }).first().click();
    await page.waitForSelector(".mm-work--app .mm-app:not(.mm-app--skel)", { timeout: 20_000 });
    const iv = page.locator(".mm-interview").first();
    await iv.waitFor({ timeout: 10_000 });
    // PLAN=<file.json>: [[regex, answer], ...] matched against each question's text, for interviews whose
    // order depends on the build. Unmatched: yes/no -> No, a choice -> its first option, others skipped.
    const plan = args.PLAN ? JSON.parse(fs.readFileSync(args.PLAN, "utf8")).map(([re, v]) => [new RegExp(re, "i"), v]) : null;
    // STEPS=<n>: a screenshot of each of the first n steps, filled in before it is sent
    const stepShots = Number(args.STEPS ?? 0);
    for (let i = 0; plan && i < 90 && !(await iv.locator(".mm-interview__answers").count()); i++) {
      // the step filled in, just before it is sent (a one-click choice is shot before it is clicked)
      const snap = async () => {
        if (i >= stepShots) return;
        await iv.evaluate((el) => el.scrollIntoView({ block: "start" }));
        await page.evaluate((y) => window.scrollBy(0, -y), phone ? 140 : 90);
        await page.locator(".mm-stage").evaluate((el, y) => el.scrollBy(0, -y), phone ? 140 : 90).catch(() => {});
        await page.locator(".mm-toast").evaluate((el) => (el.style.display = "none")).catch(() => {});
        await wait(450);
        await shot(`step${i + 1}-${tag}`);
      };
      const card = iv.locator(".mm-interview__card").first();
      const sent = (await card.evaluate((el) => el.classList.contains("mm-interview__card--step"))) || (await card.locator(".mm-date").count());
      if (!sent) await snap();
      const q = await answerCard(iv, plan, sent ? snap : undefined);
      console.log(`Step ${i + 1}: ${q}`);
      await wait(250);
    }
    for (const a of plan ? [] : answers) {
      if (await iv.locator(".mm-interview__answers").count()) break;
      const num = iv.locator(".mm-interview__num-in input").first();
      if (await num.count()) {
        await num.fill(a);
        await num.press("Enter");
      } else if (/^(yes|no)$/i.test(a)) await iv.locator(".mm-interview__opt", { hasText: new RegExp(`^${a}$`, "i") }).first().click();
      else await iv.locator(".mm-interview__opt", { hasText: a }).first().click();
      await wait(300);
    }
    if (args.PDF_SWAP) {
      await page.waitForSelector(".mm-interview__answers", { timeout: 10_000 });
      await wait(1500);
      console.log("filled-PDF panels:", await page.locator(".mm-filled").count(), "| download buttons:", await page.locator("a[download]").count());
      await iv.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await page.locator(".mm-stage").evaluate((el, y) => el.scrollBy(0, -y), 90).catch(() => {});
      await wait(300);
      await shot(`done${args.SUFFIX ?? ""}`);
      throw Object.assign(new Error("done (no fillable fields)"), { quiet: true });
    }
    await page.waitForSelector(".mm-filled__sheet.is-ready", { timeout: 20_000 });
    await wait(600);
    const filled = page.locator(".mm-filled").first();
    await filled.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.evaluate((y) => window.scrollBy(0, -y), phone ? 140 : 90);
    await page.locator(".mm-stage").evaluate((el, y) => el.scrollBy(0, -y), phone ? 140 : 90).catch(() => {});
    await page.locator(".mm-toast").evaluate((el) => (el.style.display = "none")).catch(() => {});
    await wait(400);
    await shot(`done${args.SUFFIX ?? ""}`);
    if (phone) {
      await page.locator(".mm-filled__preview").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
      await wait(300);
      await shot(`done${args.SUFFIX ?? ""}-preview`);
    }
    console.log("left for you:", await page.locator(".mm-filled__left").innerText().catch(() => "(none)"));
    // a time limit next to the form: its due date, from the date the Interview asked
    if (await page.locator(".mm-deadline").count()) {
      await page.locator(".mm-deadline").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
      await wait(400);
      await shot(`deadline${args.SUFFIX ?? ""}`);
      console.log("deadline:", (await page.locator(".mm-deadline").first().innerText()).replace(/\s+/g, " "));
    }
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 15_000 }), page.locator(".mm-filled__actions a[download]").first().click()]);
    const outPdf = args.PDF_OUT ?? path.join(SCRATCH, `filled-${tag}.pdf`);
    await dl.saveAs(outPdf);
    console.log("downloaded", dl.suggestedFilename(), "->", outPdf);
  }
} catch (e) {
  if (e.quiet) console.log(e.message);
  else {
    console.error("FAILED:", e.message);
    await shot(`failure-${flow}-${tag}`).catch(() => {});
  }
} finally {
  fs.mkdirSync(SCRATCH, { recursive: true });
  fs.writeFileSync(path.join(SCRATCH, `console-${flow}-${tag}.log`), log.join("\n"));
  await ctx.close();
}
