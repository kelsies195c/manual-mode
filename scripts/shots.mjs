// Drives the running app in headless Chrome and saves screenshots (dev tool).
// Usage: node scripts/shots.mjs <flow> [options as KEY=VALUE]
//   BASE=http://127.0.0.1:3417  CHROME=/path/to/chrome  OUT=docs/shots  W=1440 H=900  SAMPLE=brewline  PREFIX=core
// Flows:
//   home    – home screen only (no model call)
//   build   – build a sample (one model call): mid-stream, finished app, source drawer, save, reopen from shelf
//   reopen  – open the first saved app from the shelf (no model call), plus the drawer
//   edit    – reopen the first saved app and run one "Change it" edit (one model call); REQUEST=...
//   chat    – reopen the first saved app and ask the chatbot (one model call); QUESTION=...
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const args = Object.fromEntries(process.argv.slice(3).map((a) => a.split(/=(.*)/s).slice(0, 2)));
const flow = process.argv[2] ?? "home";
const BASE = args.BASE ?? "http://127.0.0.1:3417";
const OUT = args.OUT ?? "docs/shots";
const W = Number(args.W ?? 1440);
const H = Number(args.H ?? 900);
const PREFIX = args.PREFIX ?? "core";
const SAMPLE = args.SAMPLE ?? "brewline";
const CHROME =
  args.CHROME ??
  path.join(process.env.HOME ?? "", ".cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell");
const PROFILE = args.PROFILE ?? "/tmp/mm-core-scratch/profile";

fs.mkdirSync(OUT, { recursive: true });
const ctx = await chromium.launchPersistentContext(PROFILE, {
  executablePath: CHROME,
  headless: true,
  viewport: { width: W, height: H },
  deviceScaleFactor: 1,
  args: ["--mute-audio", "--no-first-run"],
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
const log = [];
page.on("console", (m) => log.push(`[${m.type()}] ${m.text()}`));
page.on("pageerror", (e) => log.push(`[pageerror] ${e.message}`));
const shot = async (name, full = false) => {
  const file = path.join(OUT, `${PREFIX}-${name}.png`);
  await page.screenshot({ path: file, fullPage: full });
  console.log("saved", file);
};
const status = () => page.locator(".mm-status").innerText().catch(() => "");
const waitReady = async (ms = 200_000) => {
  await page.waitForSelector(".mm-status--ready, .mm-status--error", { timeout: ms });
  console.log("status:", await status());
};

try {
  await page.goto(BASE, { waitUntil: "networkidle" });
  if (flow === "dump") {
    // Write the saved apps' programs and state to OUT/dump-*.txt (no model call).
    const apps = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const req = indexedDB.open("manual-mode", 1);
          req.onsuccess = () => {
            const g = req.result.transaction("apps").objectStore("apps").getAll();
            g.onsuccess = () => resolve(g.result.map((a) => ({ id: a.id, title: a.title, program: a.program, state: a.state })));
          };
        }),
    );
    for (const a of apps) fs.writeFileSync(path.join(OUT, `dump-${a.id}.txt`), `${a.title}\n${JSON.stringify(a.state)}\n\n${a.program}\n`);
    console.log(apps.map((a) => `${a.id} ${a.title} (${a.program.split("\n").length} lines)`).join("\n"));
  } else if (flow === "home") {
    await page.waitForSelector(".mm-card:not([disabled])", { timeout: 15_000 });
    await shot("home");
  } else if (flow === "build") {
    await page.waitForSelector(".mm-card:not([disabled])", { timeout: 15_000 });
    if (args.FOCUS) await page.fill(".mm-drop__focus input", args.FOCUS);
    const t0 = Date.now();
    if (args.TEST) await page.evaluate((t) => localStorage.setItem("mm-test", t), args.TEST);
    else await page.evaluate(() => localStorage.removeItem("mm-test"));
    if (args.FILE) await page.setInputFiles("input[type=file]", args.FILE);
    else await page.locator(".mm-card", { hasText: new RegExp(SAMPLE, "i") }).first().click();
    await page.waitForSelector(".mm-status--building", { timeout: 60_000 });
    console.log("reading done after", Date.now() - t0, "ms");
    await page.waitForSelector(".mm-app", { timeout: 120_000 });
    // Mid-stream: wait until a few citations exist, if the build is still running.
    for (let i = 0; i < 40; i++) {
      const s = await status();
      if (!/Building/.test(s) || /(\d+) citations so far/.test(s) && Number(s.match(/(\d+) citations so far/)[1]) >= Number(args.MIDCITES ?? 8)) break;
      await page.waitForTimeout(500);
    }
    if (await page.locator(".mm-status--building").count()) await shot("build-midstream");
    await waitReady();
    await page.waitForTimeout(600);
    await shot("app");
    await shot("app-full", true);
    await page.getByRole("button", { name: "Save app" }).click();
    await page.waitForSelector("button:has-text('Saved')", { timeout: 10_000 });
    console.log("saved app");
    const chip = page.locator(".mm-chip--verified:visible").first();
    if (await chip.count()) {
      await chip.click();
      await page.waitForSelector(".mm-drawer canvas", { timeout: 15_000 });
      await page.waitForTimeout(1200);
      console.log("highlight boxes:", await page.locator(".mm-drawer__mark").count(), await page.locator(".mm-drawer__mark").first().getAttribute("style").catch(() => null));
      await shot("drawer");
      await page.keyboard.press("Escape");
    }
    const weak = page.locator(".mm-chip--not-found:visible, .mm-chip--missing:visible").first();
    if (await weak.count()) {
      await weak.scrollIntoViewIfNeeded();
      await weak.click();
      await page.waitForTimeout(1200);
      await shot("drawer-notfound");
      await page.keyboard.press("Escape");
    }
  } else if (flow === "reopen" || flow === "edit" || flow === "chat") {
    await page.waitForSelector(".mm-shelf__open", { timeout: 15_000 });
    await shot("home-shelf");
    await page.locator(".mm-shelf__open", args.APP ? { hasText: new RegExp(args.APP, "i") } : {}).first().click();
    await page.waitForSelector(".mm-app", { timeout: 20_000 });
    await page.waitForTimeout(800);
    if (flow === "reopen") {
      await shot("reopened");
      const chip = page.locator(".mm-chip--verified:visible").nth(Number(args.CHIP ?? 0));
      if (await chip.count()) {
        await chip.click();
        await page.waitForSelector(".mm-drawer canvas", { timeout: 15_000 });
        await page.waitForTimeout(1500);
        console.log("highlight boxes:", await page.locator(".mm-drawer__mark").count());
        await shot("reopened-drawer");
        await page.keyboard.press("Escape");
      }
      if (args.SEARCH) {
        await page.getByRole("tab", { name: "Search" }).click();
        await page.fill("#mm-doc-search", args.SEARCH);
        await page.getByRole("button", { name: "Search", exact: true }).click();
        await page.waitForSelector(".mm-search__hit", { timeout: 10_000 }).catch(() => {});
        console.log("search hits:", await page.locator(".mm-search__hit").count());
        await shot("search");
      }
      if (args.PAGE) {
        await page.getByRole("button", { name: "Pages", exact: true }).click();
        await page.locator(`.mm-pages__page[data-page="${args.PAGE}"] button`).click();
        await page.waitForTimeout(1200);
        await shot(`page-${args.PAGE}`);
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Pages", exact: true }).click();
      }
      const tabs = page.locator(".mm-tabs__tab");
      const n = await tabs.count();
      let weakShot = false;
      for (let i = 1; i < n; i++) {
        await tabs.nth(i).click();
        await page.waitForTimeout(300);
        await shot(`tab-${i + 1}`);
        if (await page.locator(".mm-turns__add:visible").count()) {
          for (const name of ["Ada", "Bo", "Cy"]) {
            await page.fill("#mm-turns-name", name);
            await page.getByRole("button", { name: "Add player" }).click();
          }
          await page.locator(".mm-turns .mm-btn", { hasText: "Next" }).first().click();
          await page.waitForTimeout(300);
          await shot(`tab-${i + 1}-turns`);
        }
        const weak = page.locator(".mm-chip--not-found:visible").first();
        if (!weakShot && (await weak.count())) {
          weakShot = true;
          await weak.scrollIntoViewIfNeeded();
          await weak.click();
          await page.waitForTimeout(1200);
          await shot("drawer-notfound");
          await page.keyboard.press("Escape");
        }
      }
    } else if (flow === "edit") {
      if (args.TAB) await page.getByRole("tab", { name: args.TAB }).click();
      // Tick the first visible checkbox, to show that state survives the edit.
      const box = page.locator(".mm-checklist input[type=checkbox]:visible").first();
      const hasBox = (await box.count()) > 0;
      if (hasBox) await box.check();
      await shot("before-edit");
      await page.fill("#mm-change", args.REQUEST ?? "add a checklist for daily cleaning");
      await page.getByRole("button", { name: "Change it" }).click();
      await page.waitForSelector(".mm-status--building", { timeout: 10_000 });
      await waitReady();
      await page.waitForTimeout(600);
      if (hasBox) console.log("tick kept after edit:", await box.isChecked());
      await shot("edited");
    } else {
      await page.getByRole("button", { name: "Ask a chatbot instead" }).click();
      await page.fill("#mm-chat-q", args.QUESTION ?? "The descale light is blinking. What do I do?");
      await page.getByRole("button", { name: "Ask" }).click();
      await page.waitForFunction(() => !document.querySelector(".mm-chat__form button")?.textContent?.includes("Answering"), null, { timeout: 120_000 });
      await shot("chat");
    }
  }
} catch (e) {
  console.error("FAILED:", e.message);
  await shot("failure").catch(() => {});
} finally {
  fs.writeFileSync(path.join("/tmp/mm-core-scratch", `console-${flow}-${PREFIX}.log`), log.join("\n"));
  await ctx.close();
}
