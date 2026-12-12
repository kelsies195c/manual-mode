// Drives the desk end to end in a fresh browser profile and saves screenshots (dev tool, no model call).
// Usage: node scripts/desk-shots.mjs [KEY=VALUE ...]
//   BASE=http://127.0.0.1:3471  CHROME=/path/to/chrome  OUT=docs/shots  W=1440 H=900  PREFIX=desk
//   TE13=<path to the HMCTS TE13 PDF>  SCRATCH=/tmp/mm-desk  SUFFIX=-thorium
// The flow: Your details filled once; the ready-made W-4 answered (it goes on the desk by itself) and
// its filled PDF downloaded; the ready-made contract interview started; a TE13 app "built" from
// scripts/fixtures/te13-desk.oui through a mocked /api/build (no model call), with a notice date and a
// due date set; then the desk, Next up, a tick from the desk and the .ics of a Deadline.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split(/=(.*)/s).slice(0, 2)));
const BASE = args.BASE ?? "http://127.0.0.1:3471";
const OUT = args.OUT ?? "docs/shots";
const W = Number(args.W ?? 1440);
const H = Number(args.H ?? 900);
const PREFIX = args.PREFIX ?? "desk";
const SUFFIX = args.SUFFIX ?? "";
const SCRATCH = args.SCRATCH ?? "/tmp/mm-desk";
const TE13 = args.TE13 ?? path.resolve("../../mm-tasks/rivals/candidates/hmcts-te13-1026.pdf");
const CHROME = args.CHROME ?? path.join(process.env.HOME ?? "", ".cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell");
const phone = W < 700;
const size = phone ? "390" : "1440";
const PROGRAM = fs.readFileSync(path.resolve("scripts/fixtures/te13-desk.oui"), "utf8");

fs.mkdirSync(OUT, { recursive: true });
const profileDir = path.join(SCRATCH, `profile-${size}${SUFFIX}`);
fs.rmSync(profileDir, { recursive: true, force: true });
const ctx = await chromium.launchPersistentContext(profileDir, {
  executablePath: CHROME,
  headless: true,
  viewport: { width: W, height: H },
  deviceScaleFactor: 1,
  isMobile: phone,
  hasTouch: phone,
  acceptDownloads: true,
  args: ["--mute-audio", "--no-first-run"],
});
await ctx.addInitScript(() => (globalThis[Symbol.for("openui.devtools.autoMount")] = true));
await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
const page = ctx.pages()[0] ?? (await ctx.newPage());
const log = [];
page.on("console", (m) => log.push(`[${m.type()}] ${m.text()}`));
page.on("pageerror", (e) => log.push(`[pageerror] ${e.message}`));
const wait = (ms) => page.waitForTimeout(ms);
const shot = async (name, full = false) => {
  const file = path.join(OUT, `${PREFIX}-${name}-${size}${SUFFIX}.png`);
  await page.screenshot({ path: file, fullPage: full });
  console.log("shot", file);
};
/** Toasts leave by themselves; screenshots wait for them. */
const noToast = () => page.waitForSelector(".mm-toast", { state: "detached", timeout: 10_000 }).catch(() => {});
const home = async () => {
  await page.goto(BASE, { waitUntil: "networkidle" });
  await wait(600);
};
const toTop = (sel, off) =>
  page.locator(sel).first().evaluate((el, o) => {
    el.scrollIntoView({ block: "start" });
    const st = document.querySelector(".mm-stage");
    if (st && st.scrollHeight > st.clientHeight + 4 && getComputedStyle(st).overflowY !== "visible") st.scrollBy(0, -o);
    else window.scrollBy(0, -o);
  }, off);

/** Answers an Interview: yes/no and choices by `pick`, numbers from the queue. */
async function answer(iv, nums, pick = () => null) {
  for (let i = 0; i < 30; i++) {
    if (await iv.locator(".mm-interview__answers").count()) return;
    const q = (await iv.locator(".mm-interview__q").first().innerText()).trim();
    const num = iv.locator(".mm-interview__num-in input").first();
    if (await num.count()) {
      const v = nums.shift() ?? "";
      if (v) await num.fill(v);
      await num.press("Enter");
    } else {
      const want = pick(q);
      const opts = iv.locator(".mm-interview__opt");
      if (want) await opts.filter({ hasText: want }).first().click();
      else await opts.last().click();
    }
    await wait(250);
  }
}

try {
  // ── first visit: the empty desk and Your details ──
  await home();
  await page.locator("#apps").scrollIntoViewIfNeeded();
  await toTop("#apps", 24);
  await wait(300);
  await shot("first-visit");
  await page.getByRole("button", { name: "Add your details" }).first().click();
  const card = page.locator(".mm-profilecard");
  const fill = async (label, v) => card.getByLabel(label, { exact: true }).fill(v);
  await fill("Full name", "Alex J. Morgan");
  await fill("Street address", "14 Harbour Road");
  await fill("Town or city", "Bristol");
  await fill("Postcode or ZIP", "BS1 4QA");
  await fill("Email", "alex.morgan@example.com");
  await fill("Phone", "07700 900123");
  await fill("Date of birth", "1990-04-02");
  await wait(600);
  await toTop(".mm-profilecard", 24);
  await shot("profile-editing");
  await card.getByRole("button", { name: "Done" }).click();
  await wait(300);
  console.log("profile:", await page.evaluate(() => localStorage.getItem("mm-profile")));

  // ── the ready-made W-4: answered, so it goes on the desk; then its filled PDF ──
  await page.getByRole("button", { name: /ready-made app: .*W-4/i }).first().click();
  await page.waitForSelector(".mm-work--app .mm-app:not(.mm-app--skel)", { timeout: 20_000 });
  const iv = page.locator(".mm-interview").first();
  await iv.waitFor({ timeout: 10_000 });
  await answer(iv, ["2", "1", "", "1200", "", "50"], (q) => (/filing status/i.test(q) ? "Single" : null));
  await page.waitForSelector(".mm-filled__sheet.is-ready", { timeout: 20_000 });
  await noToast();
  await toTop(".mm-filled", phone ? 130 : 90);
  await wait(300);
  await shot("done-profile");
  await toTop(".mm-filled__mine", phone ? 130 : 90);
  await wait(300);
  await shot("done-profile-boxes");
  await page.locator(".mm-filled__preview").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
  await wait(300);
  await shot("done-filled-page");
  console.log("from your details:", (await page.locator(".mm-filled__mine").innerText()).replace(/\n/g, " | "));
  console.log("left for you:", (await page.locator(".mm-filled__left").innerText().catch(() => "(none)")).replace(/\n/g, " | "));
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 15_000 }), page.locator(".mm-filled__actions a[download]").first().click()]);
  await dl.saveAs(path.join(SCRATCH, `w4-filled-${size}${SUFFIX}.pdf`));
  console.log("downloaded", dl.suggestedFilename());
  // Edit your details from the done screen.
  await page.getByRole("button", { name: "Edit your details" }).first().click();
  await page.waitForSelector("dialog.mm-dialog[open]");
  await wait(300);
  await shot("edit-details-dialog");
  await page.locator("dialog.mm-dialog").getByRole("button", { name: "Done" }).click();
  await wait(1200);

  // ── the ready-made contract: the first two questions answered ──
  await home();
  await page.getByRole("button", { name: /ready-made app: .*Cloud Service/i }).first().click();
  await page.waitForSelector(".mm-work--app .mm-interview", { timeout: 20_000 });
  for (const v of ["Example Analytics, Business plan", ""]) {
    const input = page.locator(".mm-interview .mm-interview__num-in input").first();
    if (await input.count()) {
      await input.fill(v);
      await input.press("Enter");
    } else await page.locator(".mm-interview .mm-interview__opt").first().click();
    await wait(250);
  }
  await wait(1200);

  // ── TE13, "built" from the fixture through a mocked build (no model call) ──
  await page.route("**/api/status", (r) => r.fulfill({ json: { live: true } }));
  await page.route("**/api/build", (r) => r.fulfill({ contentType: "text/plain; charset=utf-8", body: PROGRAM }));
  await home();
  await page.locator("input[type=file]").first().setInputFiles(TE13);
  await page.waitForSelector(".mm-work--app .mm-interview", { timeout: 30_000 });
  await wait(2500);
  const iv2 = page.locator(".mm-interview").first();
  await answer(iv2, [], (q) => (/Ground A/i.test(q) ? "No" : "Yes"));
  await page.waitForSelector(".mm-filled__sheet.is-ready", { timeout: 20_000 });
  await noToast();
  await toTop(".mm-filled__mine", phone ? 130 : 90);
  await wait(300);
  await shot("te13-done-profile");
  console.log("TE13 from your details:", (await page.locator(".mm-filled__mine").innerText().catch(() => "(none)")).replace(/\n/g, " | "));
  console.log("TE13 left for you:", (await page.locator(".mm-filled__left").innerText().catch(() => "(none)")).replace(/\n/g, " | "));
  // Dates tab: the Deadline rows, before and after the notice date.
  await page.locator(phone ? ".mm-tabs" : ".mm-contents").getByRole("tab", { name: /Dates/ }).first().click();
  await wait(500);
  await toTop(".mm-deadline", phone ? 130 : 90);
  await shot("deadline-unset");
  await page.locator(".mm-form input[type=date]").first().fill("2026-12-14");
  await wait(300);
  await page.getByRole("button", { name: "Save the date" }).click();
  await wait(400);
  const d1 = page.locator(".mm-deadline", { hasText: "Send the witness statement" });
  await d1.locator("input[type=date]").fill("2026-12-30");
  await wait(600);
  await toTop(".mm-deadline", phone ? 130 : 90);
  await wait(300);
  await shot("deadline");
  const d2 = page.locator(".mm-deadline", { hasText: "Make representations" });
  const [ics] = await Promise.all([page.waitForEvent("download", { timeout: 10_000 }), d2.getByRole("button", { name: "Add to calendar" }).click()]);
  const icsPath = path.join(SCRATCH, `deadline-${size}${SUFFIX}.ics`);
  await ics.saveAs(icsPath);
  const icsText = fs.readFileSync(icsPath, "utf8");
  console.log("ics", ics.suggestedFilename(), "\n" + icsText);
  // Show the downloaded calendar file, as text, for the record.
  const icsPage = await ctx.newPage();
  await icsPage.setContent(
    `<body style="margin:0;padding:24px;background:#efece4;font:14px/1.5 ui-monospace,monospace"><p style="font:600 15px system-ui;margin:0 0 12px">Downloaded: ${ics.suggestedFilename()} (made in the browser)</p><pre style="background:#fbfaf6;padding:16px;border-radius:10px;white-space:pre-wrap;word-break:break-all">${icsText.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre></body>`,
  );
  await icsPage.screenshot({ path: path.join(OUT, `${PREFIX}-ics-${size}${SUFFIX}.png`), fullPage: true });
  await icsPage.close();
  // A tick in the app's checklist, then the print view of the app.
  await page.locator(phone ? ".mm-tabs" : ".mm-contents").getByRole("tab", { name: /Send/ }).first().click();
  await wait(400);
  await page.locator(".mm-check__btn").first().click();
  await wait(1500);
  await page.emulateMedia({ media: "print" });
  await wait(300);
  await shot("print-app", true);
  await page.emulateMedia({ media: "screen" });
  await page.unroute("**/api/status");
  await page.unroute("**/api/build");

  // ── the desk ──
  await home();
  await page.waitForSelector(".mm-nextup", { timeout: 10_000 });
  await wait(800);
  await shot("home");
  await shot("home-full", true);
  console.log("next up:\n" + (await page.locator(".mm-nextup__list").innerText()).replace(/\n+/g, " | "));
  await page.locator(".mm-docs").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.evaluate(() => window.scrollBy(0, -90));
  await wait(300);
  await shot("cards");
  await page.locator(".mm-profilecard").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await wait(300);
  await shot("details");
  // Tick a to-do on the desk (a checklist item of TE13): it is ticked inside the app too.
  const todo = page.locator(".mm-todo", { hasText: "Email it to" }).first();
  if (await todo.count()) {
    await todo.locator(".mm-todo__tick").click();
    await wait(1500);
    console.log("after tick, next up:", (await page.locator(".mm-nextup__list").innerText()).replace(/\n+/g, " | "));
  }
  // A to-do opens its app at its part.
  await page.locator(".mm-todo", { hasText: /Make representations/ }).first().locator(".mm-todo__text").click();
  await page.waitForSelector(".mm-work--app .mm-deadline", { timeout: 15_000 });
  await wait(1200);
  await shot("todo-opened");
} catch (e) {
  console.error("FAILED:", e.message);
  await shot("failure").catch(() => {});
} finally {
  fs.writeFileSync(path.join(SCRATCH, `console-${size}${SUFFIX}.log`), log.join("\n"));
  await ctx.close();
}
