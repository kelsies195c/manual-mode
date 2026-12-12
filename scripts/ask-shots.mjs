// Ask → the right screen, in headless Chrome, for the four ready-made sample apps (dev tool, no model
// call): the Ask box with the app's example questions, then one example asked and the screen it
// opened. Also a question nothing in the app answers.
// Usage: node scripts/ask-shots.mjs [BASE=http://127.0.0.1:3000] [OUT=docs/shots] [W=1440 H=900] [CHROME=…]
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split(/=(.*)/s).slice(0, 2)));
const BASE = args.BASE ?? "http://127.0.0.1:3000";
const OUT = args.OUT ?? "docs/shots";
const W = Number(args.W ?? 1440);
const H = Number(args.H ?? 900);
const CHROME = args.CHROME ?? path.join(process.env.HOME ?? "", ".cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell");
const phone = W < 700;
const size = phone ? "390" : "1440";
// the example each sample's answered screenshot taps
const SAMPLES = [
  ["w4", "What if I have two jobs?"],
  ["contract", "Does it renew automatically?"],
  ["parking", "What if I paid already?"],
  ["parking", "Can I still challenge this?", "deadline"],
  ["poker", "Who shows first?"],
];

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--mute-audio", "--no-first-run"] });
const log = [];
let failed = 0;
for (const [sample, question, tag] of SAMPLES) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => log.push(`[${sample}] pageerror ${e.message}`));
  try {
    await page.goto(`${BASE}/#app=sample:${sample}`, { waitUntil: "networkidle" });
    await page.waitForSelector(".mm-ask", { timeout: 30_000 });
    await page.waitForTimeout(800);
    const examples = await page.locator(".mm-ask__examples button").allInnerTexts();
    console.log(`${sample}: examples ${JSON.stringify(examples)}`);
    if (!tag) await page.screenshot({ path: path.join(OUT, `a8-${sample}-ask-${size}.png`) });
    await page.locator(".mm-ask__examples button", { hasText: question }).first().click();
    if (!phone) await page.mouse.move(W - 4, H / 2);
    await page.waitForSelector(".mm-ask__result", { timeout: 5_000 });
    await page.waitForTimeout(1600);
    const result = (await page.locator(".mm-ask__result").innerText()).replace(/\n+/g, " | ");
    const marked = await page.locator(".mm-part.is-spot").count();
    const visible = await page.locator(".mm-part.is-spot").first().isVisible().catch(() => false);
    console.log(`  “${question}” -> ${result}  (marked parts: ${marked}, visible: ${visible})`);
    if (!marked || !visible) failed++;
    await page.screenshot({ path: path.join(OUT, `a8-${sample}-${tag ?? "answer"}-${size}.png`) });
    if (sample === "poker" && !tag) {
      // a question nothing in the app answers
      await page.locator("#mm-ask-q").fill("Can I bring my dog?");
      await page.locator("#mm-ask-q").press("Enter");
      await page.waitForTimeout(1200);
      console.log(`  “Can I bring my dog?” -> ${(await page.locator(".mm-ask__result").innerText()).replace(/\n+/g, " | ")}`);
      await page.locator("#mm-ask-q").fill("What is the capital of France?");
      await page.locator("#mm-ask-q").press("Enter");
      await page.waitForTimeout(800);
      console.log(`  “What is the capital of France?” -> ${(await page.locator(".mm-ask__result").innerText()).replace(/\n+/g, " | ")}`);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.locator(".mm-stage").evaluate((el) => el.scrollTo(0, 0));
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(OUT, `a8-poker-nothing-${size}.png`) });
    }
  } catch (e) {
    failed++;
    console.error(`${sample}: FAILED ${e.message}`);
    await page.screenshot({ path: path.join(OUT, `a8-${sample}-failure-${size}.png`) }).catch(() => {});
  }
  await ctx.close();
}
await browser.close();
if (log.length) console.log(log.join("\n"));
console.log(failed ? `${failed} problem(s)` : "all asked questions opened a marked part");
process.exit(failed ? 1 : 0);
