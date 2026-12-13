// Live building on a server with the public demo's limits, end to end in headless Chrome (one real
// model call). Start the server first, with a model key and one build per visitor per hour so the
// limit is reached after one build:
//   npm run build && MM_BUILDS_PER_IP_HOUR=1 npm start
// then: node scripts/live-shots.mjs [BASE=http://127.0.0.1:3000] [OUT=docs/shots/live] [CHROME=…]
// Steps, at 1440 then 390:
//   1. home says what is left ("60 of 60 builds left today, 1 of 1 for you this hour");
//   2. a 100-page PDF is refused before anything is sent (the page limit, default 60);
//   3. (1440 only) a sample PDF dropped in builds live, streamed part by part, to a finished app;
//   4. home again: this visitor's builds are used up, the ready-made apps still open;
//   5. the server refuses a build (429 with Retry-After), and the build screen says so. For the
//      screenshot, /api/status is answered as before the build (one left), so the page tries and
//      the real server's refusal is what shows.
// Playwright comes from PLAYWRIGHT_MODULE (a path) or the playwright-core dev dependency.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright-core");
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split(/=(.*)/s).slice(0, 2)));
const BASE = args.BASE ?? "http://127.0.0.1:3000";
const OUT = args.OUT ?? "docs/shots/live";
const CHROME = args.CHROME ?? path.join(process.env.HOME ?? "", ".cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell");
const SAMPLE = "samples/hmcts-te13-unpaid-penalty-charge.pdf";
const LONG = "eval/docs/lulzbot-sidekick-user-guide.pdf";

fs.mkdirSync(OUT, { recursive: true });
let failed = 0;
const expect = (what, ok) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};
const browser = await chromium.launch({ executablePath: fs.existsSync(CHROME) ? CHROME : undefined, headless: true, args: ["--mute-audio", "--no-first-run"] });

async function run(W, H) {
  const phone = W < 700;
  const size = phone ? "390" : "1440";
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log(`[${size}] pageerror ${e.message}`));
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}-${size}.png`) });
  const quota = async () => (await page.locator(".mm-drop__quota").first().innerText()).trim();

  // 1. what is left
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForSelector(".mm-drop__quota", { timeout: 30_000 });
  const before = await quota();
  console.log(`[${size}] home: ${before}`);
  if (!phone) expect("home shows the builds left today and for this visitor", /Live building is on: \d+ of \d+ builds left today, 1 of 1 for you this hour/.test(before));
  await page.waitForTimeout(600);
  await shot(phone ? "live-home-used" : "live-home");

  // 2. the page limit, before anything is sent
  let sent = 0;
  page.on("request", (r) => r.url().endsWith("/api/build") && sent++);
  await page.locator('input[type="file"]').first().setInputFiles(LONG);
  await page.waitForSelector(".mm-drop__error", { timeout: 30_000 });
  const tooLong = await page.locator(".mm-drop__error").first().innerText();
  expect(`a 100-page PDF is refused on the page, nothing sent (${tooLong.trim().slice(0, 60)}…)`, /100 pages; live building here takes up to \d+/.test(tooLong) && sent === 0);
  await shot("live-too-long");

  if (!phone) {
    // 3. one real live build
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.waitForSelector(".mm-drop__quota");
    await page.locator('input[type="file"]').first().setInputFiles(SAMPLE);
    await page.waitForSelector(".mm-renderer", { timeout: 120_000 });
    await page.waitForTimeout(2500);
    await shot("live-building");
    const t0 = Date.now();
    await page.waitForSelector(".mm-status.is-done, .mm-app-note.is-error", { timeout: 300_000 });
    const done = await page.locator(".mm-status.is-done").count();
    expect(`the live build finished (${Math.round((Date.now() - t0) / 1000)} s after the first part)`, done === 1);
    await page.waitForTimeout(1500);
    await shot("live-built");

    // 4. home again: this visitor's builds are used up
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.waitForSelector(".mm-drop__quota.is-out", { timeout: 30_000 });
    const after = await quota();
    console.log(`[${size}] home after: ${after}`);
    expect("home says this visitor's builds are used up and offers the ready-made apps", /You’ve built 1 app this hour/.test(after) && /ready-made apps/.test(after));
    expect("Build it live is hidden; Open the ready-made app stays", (await page.locator(".mm-sample__live, .mm-rail__live").count()) === 0 && (await page.getByRole("button", { name: /Open the ready-made app/ }).count()) > 0);
    await page.waitForTimeout(600);
    await shot("live-home-used");

    // 5a. the server's own answer
    const res = await page.request.post(`${BASE}/api/build`, { data: { doc: { name: "t.pdf", pages: [{ n: 1, text: "A short test page." }] } } });
    const body = await res.json().catch(() => ({}));
    expect(`the server refuses with 429, Retry-After ${res.headers()["retry-after"]} s: “${body.error}”`, res.status() === 429 && Number(res.headers()["retry-after"]) > 0 && body.limit?.scope === "ip");
  }

  // 5b. the build screen when the server refuses (status answered as if one build were left)
  await page.route("**/api/status", async (r) => {
    const real = await (await r.fetch()).json();
    await r.fulfill({ json: { ...real, left: real.left ? { ...real.left, you: 1, day: Math.max(1, real.left.day) } : real.left } });
  });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForSelector(".mm-drop__quota");
  await page.locator('input[type="file"]').first().setInputFiles(SAMPLE);
  await page.waitForSelector(".mm-app-note.is-error", { timeout: 60_000 });
  const note = await page.locator(".mm-app-note.is-error").innerText();
  expect(`the build screen says the limit and offers the ready-made apps`, /Live building has a limit on this demo/.test(note) && /Open a ready-made app/.test(note) && !/Try again\n/.test(note));
  await page.waitForTimeout(800);
  await shot("live-limit");
  await page.unroute("**/api/status");
  await ctx.close();
}

try {
  await run(1440, 900);
  await run(390, 844);
} finally {
  await browser.close();
}
console.log(failed ? `\n${failed} failed` : "\nall live checks passed");
process.exit(failed ? 1 : 0);
