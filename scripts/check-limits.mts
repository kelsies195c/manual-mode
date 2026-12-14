// The public demo's limits (src/lib/limits.ts), with a fake clock and no server or model call:
// builds per visitor per hour, the server's daily cap, the free retry, edits and chatbot answers
// counted apart, the hour and the UTC day starting again, the env config, the visitor's address,
// and the document size guards. Run: scripts/check-limits.sh   (exit code 1 on any failure)
import { bodyTooBig, clientIp, docTooBig, limitConfig, limitMessage, Limiter, MAX_BODY_BYTES, type Verdict } from "../src/lib/limits";

let failed = 0;
const expect = (what: string, ok: boolean) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};
const HOUR = 3_600_000;
let t = Date.UTC(2026, 11, 14, 10, 0, 0);
const clock = () => t;
const cfg = limitConfig({ NODE_ENV: "production" });
const ok = (v: Verdict) => v.ok;

// config
expect("defaults: on in production, 3 per visitor per hour, 60 a day, 40 MB, 60 pages", cfg.enabled && cfg.buildsPerIpHour === 3 && cfg.buildsPerDay === 60 && cfg.callsPerIpHour === 10 && cfg.callsPerDay === 200 && cfg.maxPdfMb === 40 && cfg.maxPages === 60);
expect("off in development unless MM_LIMITS=on", !limitConfig({ NODE_ENV: "development" }).enabled && limitConfig({ NODE_ENV: "development", MM_LIMITS: "on" }).enabled);
expect("MM_LIMITS=off turns them off in production", !limitConfig({ NODE_ENV: "production", MM_LIMITS: "off" }).enabled);
const custom = limitConfig({ NODE_ENV: "production", MM_BUILDS_PER_IP_HOUR: "1", MM_BUILDS_PER_DAY: "0", MM_MAX_PAGES: "10", MM_MAX_PDF_MB: "5" });
expect("env overrides (including a cap of 0)", custom.buildsPerIpHour === 1 && custom.buildsPerDay === 0 && custom.maxPages === 10 && custom.maxPdfMb === 5);
expect("bad values fall back to the defaults", limitConfig({ MM_BUILDS_PER_DAY: "lots", MM_BUILDS_PER_IP_HOUR: "-2" }).buildsPerDay === 60 && limitConfig({ MM_BUILDS_PER_IP_HOUR: "-2" }).buildsPerIpHour === 3);

// per visitor
{
  const l = new Limiter(cfg, clock);
  expect("a new visitor has 3 of 3 this hour and 60 of 60 today", l.left("a").you === 3 && l.left("a").day === 60);
  const three = [l.take("build", "a"), l.take("build", "a"), l.take("build", "a")];
  expect("three builds in an hour are allowed", three.every(ok));
  const fourth = l.take("build", "a");
  expect("the fourth is refused for this visitor", !fourth.ok && fourth.scope === "ip");
  expect("…with when to come back (about an hour)", !fourth.ok && fourth.retryAfterS > 3500 && fourth.retryAfterS <= 3600);
  expect("…and a message that offers the ready-made apps", !fourth.ok && /ready-made apps still open/.test(limitMessage("build", fourth)));
  expect("another visitor still builds", l.take("build", "b").ok);
  expect("the day count is shared: 60 - 4 = 56 left", l.left("a").day === 56 && l.left("a").you === 0);
  t += 30 * 60_000;
  expect("half an hour later, still refused", !l.take("build", "a").ok);
  t += 31 * 60_000;
  expect("an hour after the first build, one more is allowed (sliding hour)", l.take("build", "a").ok);
  expect("…and the refused attempts never counted", l.left("a").day === 55);
}

// free retry
{
  const l = new Limiter(limitConfig({ NODE_ENV: "production", MM_BUILDS_PER_IP_HOUR: "1" }), clock);
  expect("one build", l.take("build", "r").ok);
  const r1 = l.take("build", "r", { retry: true });
  expect("its one retry is free", r1.ok && r1.free === true);
  expect("a second retry is not", !l.take("build", "r", { retry: true }).ok);
  const l2 = new Limiter(limitConfig({ NODE_ENV: "production", MM_BUILDS_PER_IP_HOUR: "1" }), clock);
  l2.take("build", "s");
  t += 6 * 60_000;
  expect("a retry more than 5 minutes later is not free", !l2.take("build", "s", { retry: true }).ok);
  expect("a retry with no build before it counts as a build", (() => {
    const v = new Limiter(cfg, clock).take("build", "z", { retry: true });
    return v.ok && !v.free;
  })());
}

// global cap and the new day
{
  const l = new Limiter(limitConfig({ NODE_ENV: "production", MM_BUILDS_PER_DAY: "5" }), clock);
  for (let i = 0; i < 5; i++) l.take("build", `ip${i}`);
  const v = l.take("build", "fresh");
  expect("the daily cap stops a visitor who built nothing", !v.ok && v.scope === "day");
  expect("…with the time until midnight UTC", !v.ok && v.retryAfterS > 0 && v.retryAfterS <= 24 * 3600);
  expect("…and the message says so", !v.ok && /midnight UTC/.test(limitMessage("build", v)));
  expect("left shows 0 today", l.left("fresh").day === 0);
  const midnight = Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth(), new Date(t).getUTCDate() + 1);
  expect("dayResetsAt is the next UTC midnight", l.left("fresh").dayResetsAt === midnight);
  t = midnight + 1000;
  expect("after midnight UTC the day starts again", l.take("build", "fresh").ok && l.left("fresh").day === 4);
}

// edits and the chatbot count apart from builds
{
  const l = new Limiter(limitConfig({ NODE_ENV: "production", MM_BUILDS_PER_IP_HOUR: "1", MM_CALLS_PER_IP_HOUR: "2" }), clock);
  l.take("build", "c");
  expect("a visitor with no builds left can still change their app", l.take("call", "c").ok);
  expect("two calls an hour", l.take("call", "c").ok && !l.take("call", "c").ok);
  expect("calls don't use up builds", l.left("d").day === cfg.buildsPerDay - 1);
  const zero = new Limiter(limitConfig({ NODE_ENV: "production", MM_BUILDS_PER_IP_HOUR: "0" }), clock).take("build", "q");
  expect("a per-visitor cap of 0 refuses with a sane wait", !zero.ok && zero.retryAfterS === 3600);
}

// memory stays bounded
{
  const l = new Limiter(limitConfig({ NODE_ENV: "production", MM_CALLS_PER_DAY: "100000" }), clock);
  for (let i = 0; i < 6000; i++) l.take("call", `m${i}`);
  t += 2 * HOUR;
  l.take("call", "late");
  const size = (l as unknown as { visitors: Map<string, unknown> }).visitors.size;
  expect(`old visitors are dropped (${size} kept)`, size < 100);
}

// the visitor's address
const req = (h: Record<string, string>) => new Request("http://x.local/api/build", { method: "POST", headers: h });
expect("CloudFront viewer address, port stripped", clientIp(req({ "cloudfront-viewer-address": "203.0.113.7:51234", "x-forwarded-for": "198.51.100.1" })) === "203.0.113.7");
expect("IPv6 viewer address", clientIp(req({ "cloudfront-viewer-address": "2001:db8::1:443" })) === "2001:db8::1");
expect("first X-Forwarded-For hop", clientIp(req({ "x-forwarded-for": "198.51.100.1, 10.0.0.2" })) === "198.51.100.1");
expect("no headers: one shared local visitor", clientIp(req({})) === "local");

// size guards
const doc = (n: number) => ({ name: "d.pdf", pages: Array.from({ length: n }, (_, i) => ({ n: i + 1, text: "x" })) });
expect("60 pages pass", docTooBig(doc(60), cfg) === null);
expect("61 pages are refused, saying the limit", /61 pages.*up to 60/.test(docTooBig(doc(61), cfg) ?? ""));
expect("no page limit when limits are off", docTooBig(doc(500), limitConfig({ NODE_ENV: "development" })) === null);
expect("a body over 8 MB is refused before it is read", bodyTooBig(req({ "content-length": String(MAX_BODY_BYTES + 1) })) && !bodyTooBig(req({ "content-length": "5000" })));

console.log(failed ? `\n${failed} failed` : "\nall limit checks passed");
process.exit(failed ? 1 : 0);
