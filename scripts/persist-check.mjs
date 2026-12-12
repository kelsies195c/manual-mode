// Answers survive a reload (or Back) right after the last one: the ready-made W-4 and TE13 apps are
// answered to the end at a quick tapping pace (faster than the 800 ms autosave), the page is
// reloaded (or Back is pressed) 200 ms after the last click, and every answer must still be there:
// in the reopened app and on the desk. Runs in Chrome and Thorium; no model call.
// Usage: node scripts/persist-check.mjs [BASE=http://127.0.0.1:3000] [BROWSERS=chrome,thorium]
//        [CHROME=/opt/google/chrome/chrome] [THORIUM=/opt/chromium.org/thorium/thorium] [SAMPLES=w4,parking]
// Exit code 1 when any answer is lost.
import { chromium } from "playwright-core";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split(/=(.*)/s).slice(0, 2)));
const BASE = args.BASE ?? "http://127.0.0.1:3000";
const PATHS = { chrome: args.CHROME ?? "/opt/google/chrome/chrome", thorium: args.THORIUM ?? "/opt/chromium.org/thorium/thorium" };
const BROWSERS = (args.BROWSERS ?? "chrome,thorium").split(",");
const SAMPLES = (args.SAMPLES ?? "w4,parking").split(",");
const PACE = 120; // ms between taps
const AFTER = 200; // ms from the last click to the reload / Back

const wait = (page, ms) => page.waitForTimeout(ms);

/** Answers the interview on screen to the end, as a quick person would. Returns the time of the last click. */
async function answerAll(page) {
  const iv = page.locator(".mm-interview").first();
  let last = 0;
  for (let i = 0; i < 60; i++) {
    if (await iv.locator(".mm-interview__answers").count()) return last;
    const card = iv.locator(".mm-interview__card").first();
    if (await card.locator(".mm-interview__fields").count()) {
      // a step of several boxes: fill each, then Next
      const fields = card.locator(".mm-interview__field");
      for (let k = 0; k < (await fields.count()); k++) {
        const f = fields.nth(k);
        const opts = f.locator(".mm-interview__opt");
        if (await opts.count()) {
          if (!(await f.locator('.mm-interview__opt[aria-pressed="true"]').count())) await opts.first().click();
          continue;
        }
        const date = f.locator(".mm-date__in");
        if (await date.count()) {
          const parts = await date.evaluateAll((els) => els.map((e) => e.getAttribute("placeholder")));
          for (let d = 0; d < parts.length; d++) await date.nth(d).fill(parts[d] === "YYYY" ? "2026" : parts[d] === "MM" ? "11" : "20");
          continue;
        }
        const input = f.locator("input").first();
        if (await input.count()) await input.fill((await input.getAttribute("type")) === "number" ? "1" : "Example");
      }
      await card.locator('button[type="submit"]').click();
      last = Date.now();
    } else {
      const opts = card.locator(".mm-interview__opt");
      if (await opts.count()) {
        // yes/no: "No" (the W-4's first question is the exemption: "No" keeps every step); a choice: the first
        const two = await card.locator(".mm-interview__opts--two").count();
        await (two ? opts.last() : opts.first()).click();
        last = Date.now();
      } else {
        const date = card.locator(".mm-date__in");
        if (await date.count()) {
          const parts = await date.evaluateAll((els) => els.map((e) => e.getAttribute("placeholder")));
          for (let d = 0; d < parts.length; d++) await date.nth(d).fill(parts[d] === "YYYY" ? "2026" : parts[d] === "MM" ? "11" : "20");
          await card.locator('button[type="submit"]').click();
        } else {
          const input = card.locator(".mm-interview__num-in input").first();
          await input.fill((await input.getAttribute("type")) === "number" ? "1" : "Example");
          await input.press("Enter");
        }
        last = Date.now();
      }
    }
    await wait(page, PACE);
  }
  return 0;
}

/** What the interview holds now: finished or not, the answer count, the answers list. */
async function readInterview(page, settle = 600) {
  const iv = page.locator(".mm-interview").first();
  await iv.waitFor({ timeout: 30_000 });
  if (settle) await wait(page, settle);
  const done = (await iv.locator(".mm-interview__answers").count()) > 0;
  const meta = (await iv.locator(".mm-interview__head .mm-meta").first().innerText()).trim();
  const list = done ? (await iv.locator(".mm-interview__answers").innerText()).replace(/\s+/g, " ").trim() : "";
  return { done, meta, list };
}

async function deskCount(page, title) {
  await page.waitForSelector(".mm-doccard", { timeout: 15_000 });
  await wait(page, 500);
  const cards = await page.locator(".mm-doccard").allInnerTexts();
  const card = cards.find((c) => c.includes(title)) ?? "";
  return (card.match(/Questions[\s\S]*?(\d+ answered|\d+ of \d+)/) ?? [])[1] ?? "(no card)";
}

const results = [];
for (const name of BROWSERS) {
  const browser = await chromium.launch({ executablePath: PATHS[name], headless: true, args: ["--mute-audio", "--no-first-run", "--no-default-browser-check"] });
  const version = browser.version();
  for (const sample of SAMPLES) {
    for (const mode of ["reload", "back"]) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      let row = { browser: `${name} ${version}`, sample, mode, ok: false };
      try {
        // Start from the desk, as a person does, so Back has somewhere to go.
        await page.goto(BASE, { waitUntil: "networkidle" });
        await page.goto(`${BASE}/#app=sample:${sample}`);
        await page.waitForSelector(".mm-work--app .mm-interview", { timeout: 30_000 });
        await wait(page, 800);
        const title = (await page.locator(".mm-app__head .mm-h1").first().innerText()).trim();
        const t0 = Date.now();
        const lastClick = await answerAll(page);
        if (!lastClick) throw new Error("the interview didn't reach its end");
        // what the person sees at the end (read at once, no waiting)
        const before = await readInterview(page, 0);
        const gap = AFTER - (Date.now() - lastClick);
        if (gap > 0) await wait(page, gap);
        const at = Date.now() - lastClick;
        let desk;
        if (mode === "reload") {
          await page.reload({ waitUntil: "domcontentloaded" });
        } else {
          await page.goBack();
          desk = await deskCount(page, title);
          await page.goForward();
        }
        await page.waitForSelector(".mm-work--app .mm-interview", { timeout: 30_000 });
        const after = await readInterview(page);
        if (mode === "reload") {
          await page.goto(BASE);
          desk = await deskCount(page, title);
        }
        const kept = after.done === before.done && after.meta === before.meta && after.list === before.list;
        const deskOk = desk === before.meta.replace(/answers?$/, "answered").trim();
        row = { ...row, ok: kept && deskOk, answered: `${(Date.now() - t0) / 1000 | 0}s to answer`, before: before.meta, after: `${after.meta}${after.done ? ", finished" : ", NOT finished"}`, desk, reloadAfterMs: at, ...(kept ? {} : { lost: { before: before.list, after: after.list } }), ...(errors.length ? { errors } : {}) };
      } catch (e) {
        row.error = e.message;
      }
      results.push(row);
      await ctx.close();
    }
  }
  await browser.close();
}
for (const r of results)
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.browser.padEnd(24)} ${r.sample.padEnd(8)} ${r.mode.padEnd(6)} ${r.error ? `error: ${r.error}` : `${r.mode} ${r.reloadAfterMs} ms after the last click · before: ${r.before} · after: ${r.after} · desk: ${r.desk}`}${r.lost ? `\n      lost: ${JSON.stringify(r.lost)}` : ""}${r.errors ? `\n      page errors: ${r.errors.join(" | ")}` : ""}`);
const bad = results.filter((r) => !r.ok).length;
console.log(bad ? `${bad} of ${results.length} runs lost answers` : `all ${results.length} runs kept every answer`);
process.exit(bad ? 1 : 0);
