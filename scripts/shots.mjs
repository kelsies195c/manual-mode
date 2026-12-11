// Drives the running app in headless Chrome and saves screenshots (dev tool).
// Usage: node scripts/shots.mjs <flow> [KEY=VALUE ...]
//   BASE=http://127.0.0.1:3433  CHROME=/path/to/chrome  OUT=docs/shots  W=1440 H=900  PREFIX=polish
//   PROFILE=/tmp/mm-shots/profile  PROGRAMS=/tmp/mm-shots/programs
// Flows (SAMPLE = brewline | northwind | lantern):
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
const SAMPLE = args.SAMPLE ?? "brewline";
const SCRATCH = args.SCRATCH ?? "/tmp/mm-shots";
const PROGRAMS = args.PROGRAMS ?? path.join(SCRATCH, "programs");
const CHROME =
  args.CHROME ??
  path.join(process.env.HOME ?? "", ".cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell");
const PROFILE = args.PROFILE ?? path.join(SCRATCH, "profile");
const FILES = { brewline: "brewline-c3-manual.pdf", northwind: "northwind-expense-procedure.pdf", lantern: "lantern-harbor-rules.pdf" };
const FILE = FILES[SAMPLE] ?? SAMPLE;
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
  const title = { brewline: /brewline/i, northwind: /northwind|expense/i, lantern: /lantern/i }[SAMPLE] ?? new RegExp(SAMPLE, "i");
  await page.locator(".mm-shelf__item", { hasText: title }).first().click();
  await page.waitForSelector(".mm-app", { timeout: 20_000 });
  await wait(900);
}

async function startSample() {
  await page.waitForSelector(".mm-sample, .mm-rail__item", { timeout: 15_000 });
  await page.locator(".mm-sample, .mm-rail__item", { hasText: { brewline: /espresso|appliance/i, northwind: /expense|procedure/i, lantern: /lantern|board/i }[SAMPLE] }).first().click();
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
    const card = page.locator(".mm-sample, .mm-rail__cell", { hasText: { brewline: /espresso|appliance/i, northwind: /expense|procedure/i, lantern: /lantern|board/i }[SAMPLE] }).first();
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
    if (SAMPLE === "brewline") {
      await openTab(/fix/i);
      const search = page.locator(".mm-codes input, input[type=search]").first();
      await search.fill("descale light");
      await wait(500);
      const hit = page.locator(".mm-codes__item, .mm-codes li").filter({ hasText: /descale/i }).first();
      if (await hit.count()) await hit.click().catch(() => {});
      await wait(500);
      await show(search, `ready-${tag}-descale-light`);
      await openTab(/care/i);
      const calc = page.locator(".mm-calc", { hasText: /descal|hard/i }).filter({ hasText: /brews/i }).first();
      const hard = calc.getByRole("radio", { name: /^Hard/ }).first();
      if (await hard.count()) await hard.click();
      else await calc.locator("select").first().selectOption({ index: 2 }).catch(() => {});
      await wait(400);
      console.log("calculator:", (await calc.locator(".mm-calc__result").innerText()).replace(/\s+/g, " "));
      await show(calc, `ready-${tag}-hardness`);
    } else if (SAMPLE === "northwind") {
      const form = page.locator(".mm-form").first();
      const fill = async (re, v) => {
        const f = form.getByLabel(re).first();
        if (await f.count()) await f.fill(v);
      };
      await fill(/name/i, "Ana Ruiz");
      const tier = form.getByLabel(/tier/i).first();
      if (await tier.count()) {
        if ((await tier.evaluate((el) => el.tagName)) === "SELECT") await tier.selectOption({ label: "Tier 2" });
        else await form.getByRole("radio", { name: "Tier 2" }).first().click();
      } else await form.getByRole("radio", { name: "Tier 2" }).first().click().catch(() => {});
      await fill(/night/i, "2");
      await fill(/per night|room|lodging/i, "210");
      await fill(/per day|meal/i, "112");
      await fill(/total/i, "720");
      await fill(/days since/i, "5");
      await wait(400);
      await show(form, `ready-${tag}-meal-form`, 70);
      const review = form.getByRole("button", { name: /review|next|check/i }).last();
      if (await review.count()) {
        await review.click();
        await wait(600);
        await show(form.getByText(/what applies/i).first(), `ready-${tag}-meal-review`, phone ? 60 : 420);
      }
    } else if (SAMPLE === "lantern") {
      await openTab(/setup/i);
      // The player-count setup: a picker over a table by player count, or a Checklist grouped by count.
      const pick = page.locator(".mm-playerpick").first();
      if (await pick.count()) {
        await pick.getByRole("radio", { name: "3" }).click();
        await wait(500);
        await show(pick, `ready-${tag}-players`);
      } else {
        const head = page.getByText(/for your player count|by player count/i).first();
        if (await head.count()) await show(head, `ready-${tag}-players`, 110);
      }
      await openTab(/play|turn/i);
      const tracker = page.locator(".mm-turns").first();
      for (const n of ["Ana", "Ben", "Cy"]) {
        await tracker.locator("input").first().fill(n);
        await tracker.locator("input").first().press("Enter");
      }
      await wait(300);
      for (let i = 0; i < 80; i++) {
        if (await page.locator(".mm-turns.is-over, .mm-turns__over").count()) break;
        const next = tracker.locator(".mm-turns__foot .mm-btn--primary").first();
        if (!(await next.count()) || !(await next.isEnabled())) break;
        await next.click();
        await wait(60);
      }
      await wait(500);
      if (phone) await show(tracker.locator(".mm-turns__foot"), `ready-${tag}-game-end`, 420);
      else await show(tracker, `ready-${tag}-game-end`, 70);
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
  }
} catch (e) {
  console.error("FAILED:", e.message);
  await shot(`failure-${flow}-${tag}`).catch(() => {});
} finally {
  fs.mkdirSync(SCRATCH, { recursive: true });
  fs.writeFileSync(path.join(SCRATCH, `console-${flow}-${tag}.log`), log.join("\n"));
  await ctx.close();
}
