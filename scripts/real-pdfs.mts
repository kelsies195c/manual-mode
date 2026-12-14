// Robustness sweep on real PDFs a judge might drop (eval/real-pdfs.json): each one is read with the
// app's own page reader, checked against the hosted demo's limits, and built through a running
// Manual Mode server (`next start`, same model) over HTTP, the way the browser does it: the same
// request body, the stream read as it arrives, and one retry when the reply can't be used.
//
// Logged per document: time to the first part, time to the first usable screen (the first tab's
// tool has its first items, see firstScreen()), total time, quotes found in the PDF, whether a
// fillable form's answers land back in the PDF (made-up answers, written into a copy and read back
// with pdf.js), and the failure mode.
//
// Run:  scripts/real-pdfs.sh [--base http://127.0.0.1:3100] [--only i9,w9] [--tag name] [--md] [--samples]
//       scripts/real-pdfs.sh --direct ...   (the same route handler in this process, as scripts/eval.sh
//                                             does: no server needed; the model key from .env)
//       scripts/real-pdfs.sh --from eval/results/real-pdfs-<tag>.json --md   (re-score, no model call)
//       ... --from <json> --repair   (re-score after this branch's statement repairs, no model call)
// Writes eval/results/real-pdfs-<tag>.json; --md rewrites the table in docs/REAL-PDFS.md.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createParser, type ElementNode, type LibraryJSONSchema } from "@openuidev/lang-core";
import spec from "../src/generated/spec.json";
import { createMatcher } from "../src/lib/verify";
import { limitConfig } from "../src/lib/limits";
import { adoptSections, completeStatements, extractProgram, splitStatements, statementNames, STREAM_ERROR } from "../src/lib/program-text";
import { placeLines } from "../src/lib/fill";
import { shapeApp } from "../src/lib/structure";
import { readFieldsForModel, readForm, readPages, type EvalPage } from "./eval-pdf.mts";
import { POST } from "../src/app/api/build/route";
import { QuoteFixer } from "../src/app/api/build/quotes";
import { LooseItems } from "../src/app/api/build/tidy";
import { withOcr } from "./ocr-node.mts";
import { pagesToBuild } from "../src/lib/language";
import { firstScreen } from "../src/lib/first-screen";
import { exampleAnswer, runInterview } from "./interview-run.mts";

const parser = createParser((spec as unknown as { schema: LibraryJSONSchema }).schema, "ManualApp");
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../..");
const at = (...p: string[]) => path.join(ROOT, ...p);

interface DocEntry {
  id: string;
  title: string;
  kind: string;
  file: string | null;
  url: string;
  license: string;
  sha256: string;
  bytes: number;
  /** a PDF already in the repo (the samples), path from the repo root */
  path?: string;
}

const args = process.argv.slice(2);
const opt = (k: string) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const BASE = opt("base") ?? "http://127.0.0.1:3100";
const ONLY = opt("only")?.split(",");
const TAG = opt("tag") ?? new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
const FROM = opt("from");
const WRITE_MD = args.includes("--md");
const DIRECT = args.includes("--direct");
/** the hosted demo's limits (production defaults, or the MM_* env this script runs with) */
const HOSTED = limitConfig({ ...process.env, NODE_ENV: "production" });

const manifest = JSON.parse(fs.readFileSync(at("eval/real-pdfs.json"), "utf8")) as { docs: DocEntry[] };
// --samples: also the app's own four sample PDFs (samples/SOURCES.md), for the first-screen timing
if (args.includes("--samples"))
  for (const [id, title, kind, file] of [
    ["te13", "HMCTS TE13 witness statement (sample)", "form", "hmcts-te13-unpaid-penalty-charge.pdf"],
    ["w4", "IRS Form W-4 2026 (sample)", "form", "irs-form-w4-2026.pdf"],
    ["contract", "Common Paper Cloud Service Agreement (sample)", "contract", "common-paper-csa-v1.0.pdf"],
    ["poker", "Robert's Rules of Poker, hold'em extract (sample)", "rulebook", "roberts-rules-of-poker-holdem.pdf"],
  ])
    manifest.docs.push({ id, title, kind, file: null, url: "", license: "see samples/SOURCES.md", sha256: "", bytes: 0, path: `samples/${file}` });

/** The PDF on disk: eval/pdfs/<file> (in git) or eval/pdfs-cache/<id>.pdf (downloaded once, checked). */
async function ensure(d: DocEntry): Promise<string> {
  if (d.path) return at(d.path);
  const p = d.file ? at("eval/pdfs", d.file) : at("eval/pdfs-cache", `${d.id}.pdf`);
  if (!fs.existsSync(p)) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    console.log(`  downloading ${d.url}`);
    const res = await fetch(d.url, { headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) manual-mode-eval" } });
    if (!res.ok) throw new Error(`download failed: ${res.status}`);
    fs.writeFileSync(p, Buffer.from(await res.arrayBuffer()));
  }
  const sum = crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
  if (sum !== d.sha256) throw new Error(`sha256 differs from the manifest (the file at the URL changed): ${sum}`);
  return p;
}

// ── The stream, read the way the browser reads it ──

const PHASE_LINE = /^#manual-mode-(?:phase|plan)[ \t]+.*$/gm;
const programOf = (raw: string) => completeStatements(extractProgram(raw.replace(PHASE_LINE, "")));
const INTERACTIVE = new Set(["TroubleshootTree", "StepWizard", "Checklist", "CodeLookup", "RuleLookup", "Calculator", "FormWizard", "TurnTracker", "Interview", "Quiz", "BettingTracker"]);
const CONTENT = new Set(["Table", "Callout", "Text", "DocReader", "DocSearch", "Deadline"]);
const isNode = (v: unknown): v is ElementNode => !!v && typeof v === "object" && (v as ElementNode).type === "element";
const kids = (v: unknown): ElementNode[] => (Array.isArray(v) ? v.filter(isNode) : []);

function walk(v: unknown, out: ElementNode[]) {
  if (Array.isArray(v)) for (const x of v) walk(x, out);
  else if (isNode(v)) {
    out.push(v);
    for (const p of Object.values(v.props ?? {})) walk(p, out);
  }
}

interface Attempt {
  status: number;
  error: string | null;
  firstPartMs: number | null;
  firstScreenMs: number | null;
  firstScreenTool: string | null;
  totalMs: number;
  raw: string;
}

async function buildOnce(body: unknown, t0: number): Promise<Attempt> {
  const req = new Request(`${BASE}/api/build`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const res = DIRECT ? await POST(req) : await fetch(req);
  const a: Attempt = { status: res.status, error: null, firstPartMs: null, firstScreenMs: null, firstScreenTool: null, totalMs: 0, raw: "" };
  if (!res.ok || !res.body) {
    a.error = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
    a.totalMs = Date.now() - t0;
    return a;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let lastCheck = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    a.raw += dec.decode(value, { stream: true });
    const now = Date.now() - t0;
    if (a.firstPartMs == null && programOf(a.raw).trim()) a.firstPartMs = now;
    // the browser redraws at most once a frame; checking every 100 ms is close enough
    if (a.firstScreenMs == null && now - lastCheck > 100) {
      lastCheck = now;
      const tool = firstScreen(programOf(a.raw));
      if (tool) {
        a.firstScreenMs = now;
        a.firstScreenTool = tool;
      }
    }
  }
  if (a.firstScreenMs == null) {
    const tool = firstScreen(programOf(a.raw));
    if (tool) {
      a.firstScreenMs = Date.now() - t0;
      a.firstScreenTool = tool;
    }
  }
  if (a.raw.includes(STREAM_ERROR)) a.error = a.raw.slice(a.raw.indexOf(STREAM_ERROR) + STREAM_ERROR.length).split("\n")[0] || "stream error";
  a.totalMs = Date.now() - t0;
  return a;
}

/** The browser's check of a finished program (build-client.ts checkProgram): worth one retry when it fails. */
function check(program: string): { ok: boolean; why: string | null; usable: boolean; missing: string[] } {
  const r = parser.parse(program);
  const sections = kids((r.root?.props as { sections?: unknown } | undefined)?.sections);
  let why: string | null = null;
  if (!r.root) why = "there was no root = ManualApp(...) statement, or it did not parse";
  else if (!sections.length) why = "ManualApp has no Sections that could be shown";
  else if (r.meta.unresolved.length >= 3) why = `these names are used but never defined: ${r.meta.unresolved.slice(0, 8).join(", ")}`;
  else if (r.meta.errors.length >= 3) why = `components were dropped: ${r.meta.errors.slice(0, 4).map((e) => e.message).join(" | ")}`;
  return { ok: !why, why, usable: !!r.root && sections.length > 0, missing: r.meta.unresolved };
}

// ── Scoring a finished program ──

function quotes(nodes: ElementNode[], pages: EvalPage[]) {
  const m = createMatcher(pages);
  const pairs: [string, string][] = [["page", "quote"], ["fallbackPage", "fallbackQuote"], ["endPage", "endQuote"], ["showPage", "showQuote"]];
  let total = 0;
  let found = 0;
  const missing: string[] = [];
  for (const n of nodes)
    for (const [pk, qk] of pairs) {
      const q = n.props[qk];
      if (typeof q !== "string" || !q.trim()) continue;
      total++;
      const st = m.match(typeof n.props[pk] === "number" ? (n.props[pk] as number) : null, q).status;
      if (st === "verified" || st === "moved") found++;
      else missing.push(`${n.typeName} p${n.props[pk]}: "${q.slice(0, 60)}"`);
    }
  return { total, found, missing: missing.slice(0, 8) };
}

/** A fillable form: answer its Interview with made-up answers, write the lines into a copy of the PDF, read the copy back. */
async function fillBack(file: string, nodes: ElementNode[]): Promise<{ fillable: boolean; interview: boolean; placed: number; readBack: number; fields: number }> {
  const form = await readForm(file);
  const fillable = form.fields.length > 0;
  const iv = nodes.find((n) => n.typeName === "Interview");
  if (!fillable || !iv) return { fillable, interview: !!iv, placed: 0, readBack: 0, fields: form.fields.length };
  // made-up answers: "no" to yes/no questions, the first choice, 1 for every number (0 would leave an
  // amount box blank, as the app does), and example text and dates
  const r = runInterview(iv, (a) => exampleAnswer(a, { yes: [], numbers: [[/[\s\S]/, 1]] }));
  const placed = placeLines(r.lines, form.fields, form.pages, createMatcher(form.pages)).filter((p) => p.field && p.value != null && p.value !== "" && p.value !== false);
  const m = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await m.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  for (const p of placed) for (const id of p.field!.ids) pdf.annotationStorage.setValue(id, { value: p.value });
  const bytes = await pdf.saveDocument();
  await pdf.destroy();
  const back = await m.getDocument({ data: bytes, verbosity: 0 }).promise;
  const fo = ((await back.getFieldObjects()) ?? {}) as Record<string, { type?: string; value?: unknown }[]>;
  const readBack = Object.values(fo).filter((ws) => ws.some((w) => w.type && w.value && w.value !== "Off")).length;
  await back.destroy();
  return { fillable, interview: true, placed: placed.length, readBack, fields: form.fields.length };
}

interface Row {
  id: string;
  title: string;
  kind: string;
  pages: number;
  mb: number;
  textPages: number;
  scanned: number;
  /** the pages the build read, when not all ("en pp. 1–25") */
  builtFrom?: string;
  /** scanned pages read from their image (OCR) and how long that took */
  ocrPages: number;
  ocrS: number;
  hosted: "builds" | "refused: too many pages" | "refused: too big" | "refused: no text";
  attempts: number;
  status: string;
  firstPartS: number | null;
  firstScreenS: number | null;
  firstScreenTool: string | null;
  totalS: number | null;
  docKind: string | null;
  tabs: string[];
  tools: string[];
  quotesFound: number;
  quotesTotal: number;
  quotePct: number | null;
  missingQuotes: string[];
  fill: Awaited<ReturnType<typeof fillBack>> | null;
  failures: string[];
  /** tabs that show nothing: every part in them is a bare item (a Rule, an Ask) with no tool around it */
  emptyTabs?: string[];
  program: string;
}

const MIN_QUOTE_PCT = 90;
const FIRST_SCREEN_S = 10;

function failuresOf(r: Row): string[] {
  const f: string[] = [];
  if (r.hosted !== "builds") return [r.hosted];
  if (r.status !== "ok") f.push(r.status);
  if (r.firstScreenS == null || r.firstScreenS > FIRST_SCREEN_S) f.push(`first screen over ${FIRST_SCREEN_S} s`);
  if (r.quotePct != null && r.quotePct < MIN_QUOTE_PCT) f.push(`quotes under ${MIN_QUOTE_PCT}%`);
  if (r.emptyTabs?.length) f.push(`a tab shows nothing: ${r.emptyTabs.join(", ")}`);
  if (r.fill?.fillable && !r.fill.interview) f.push("fillable form without an interview");
  else if (r.fill?.fillable && r.fill.readBack < 2) f.push("answers don't reach the PDF");
  return f;
}

async function score(d: DocEntry, file: string, pages: EvalPage[], program: string, base: Partial<Row>): Promise<Row> {
  const r = parser.parse(program);
  const nodes: ElementNode[] = [];
  walk(r.root, nodes);
  const shaped = r.root ? shapeApp((r.root.props as { sections?: unknown }).sections, String(r.root.props.docKind ?? ""), false) : { tabs: [], skipped: [] };
  const q = quotes(nodes, pages);
  const tools = [...new Set(nodes.filter((n) => INTERACTIVE.has(n.typeName) || CONTENT.has(n.typeName)).map((n) => n.typeName))];
  const row = {
    ...(base as Row),
    docKind: typeof r.root?.props.docKind === "string" ? (r.root.props.docKind as string) : null,
    tabs: shaped.tabs.map((t) => t.title),
    emptyTabs: shaped.tabs
      .filter((t) => {
        const n = t.node as ElementNode;
        const parts = n.typeName === "Section" ? kids(n.props.children) : [n];
        return parts.length > 0 && parts.every((k) => !INTERACTIVE.has(k.typeName) && !CONTENT.has(k.typeName));
      })
      .map((t) => t.title),
    tools,
    quotesFound: q.found,
    quotesTotal: q.total,
    quotePct: q.total ? Math.round((100 * q.found) / q.total) : null,
    missingQuotes: q.missing,
    fill: r.root ? await fillBack(file, nodes) : null,
    program,
  } as Row;
  row.failures = failuresOf(row);
  return row;
}

async function sweepOne(d: DocEntry): Promise<Row> {
  const file = await ensure(d);
  const bytes = fs.statSync(file).size;
  // scanned pages are read from their image, as the app does in the browser (--no-ocr: as before OCR)
  const read = await readPages(file);
  const o = args.includes("--no-ocr") ? { pages: read, ocrPages: 0, ms: 0 } : await withOcr(file, read);
  const pages = o.pages;
  const textPages = pages.filter((p) => !p.scanned).length;
  const base: Partial<Row> = {
    ocrPages: o.ocrPages,
    ocrS: o.ms / 1000,
    id: d.id,
    title: d.title,
    kind: d.kind,
    pages: pages.length,
    mb: Math.round((bytes / 1048576) * 10) / 10,
    textPages,
    scanned: pages.length - textPages,
    attempts: 0,
    status: "not built",
    firstPartS: null,
    firstScreenS: null,
    firstScreenTool: null,
    totalS: null,
    program: "",
  };
  // --old-limits: the hosted demo before this round (a PDF over the page limit was refused, not cut)
  const OLD = args.includes("--old-limits");
  const tooLong = OLD ? pages.length > HOSTED.maxPages : pages.length > HOSTED.maxPages * 5;
  const hosted: Row["hosted"] = bytes > HOSTED.maxPdfMb * 1048576 ? "refused: too big" : tooLong ? "refused: too many pages" : !textPages ? "refused: no text" : "builds";
  base.hosted = hosted;
  if (hosted !== "builds") return score(d, file, pages, "", base);

  // the pages the app builds from (src/lib/language.ts): one language of a multilingual manual, the page limit
  const pick = OLD ? null : pagesToBuild(pages, HOSTED.maxPages);
  const keep = pick && pick.pages.length < pages.length ? new Set(pick.pages) : null;
  if (keep) base.builtFrom = `${pick!.language ? `${pick!.language} ` : ""}pp. ${pick!.pages[0]}–${pick!.pages[pick!.pages.length - 1]}`;
  const fields = (await readFieldsForModel(file)).filter((f) => !keep || keep.has(f.page));
  const sent = keep ? pages.filter((p) => keep.has(p.n)) : pages;
  const doc = { name: path.basename(file), pages: sent.map((p) => ({ n: p.n, text: p.text, scanned: !!p.scanned })), ...(fields.length ? { fields } : {}) };
  const t0 = Date.now();
  let a = await buildOnce({ doc }, t0);
  base.attempts = 1;
  let program = adoptSections(programOf(a.raw));
  let ck = check(program);
  const first = a;
  if (a.status === 200 && (a.error || !ck.ok)) {
    // the browser's one retry, told what was wrong
    const why = a.error ? (a.error.startsWith("timeout") ? "the model took too long to answer" : "the model stopped in the middle of its reply") : (ck.why ?? "the app did not parse");
    const again = await buildOnce({ doc, retry: why }, t0);
    base.attempts = 2;
    const p2 = adoptSections(programOf(again.raw));
    const ck2 = check(p2);
    if (ck2.ok || (ck2.usable && (!ck.usable || ck2.missing.length < ck.missing.length))) {
      a = again;
      program = p2;
      ck = ck2;
    }
  }
  base.firstPartS = first.firstPartMs != null ? first.firstPartMs / 1000 : (a.firstPartMs ?? null) && a.firstPartMs! / 1000;
  base.firstScreenS = first.firstScreenMs != null ? first.firstScreenMs / 1000 : a.firstScreenMs != null ? a.firstScreenMs / 1000 : null;
  base.firstScreenTool = first.firstScreenTool ?? a.firstScreenTool;
  base.totalS = a.totalMs / 1000;
  base.status = a.status !== 200 ? `HTTP ${a.status}: ${a.error}` : ck.ok ? "ok" : ck.usable ? `partial: ${ck.missing.length} part(s) missing` : `failed: ${ck.why}`;
  return score(d, file, pages, ck.usable ? program : "", base);
}

// ── Output ──

const s1 = (v: number | null) => (v == null ? "–" : `${v.toFixed(1)} s`);
function table(rows: Row[]): string {
  const head = "| Document | Kind | Pages | Hosted demo | First screen | Total | Quotes found | Fill-back | Failure mode |\n|---|---|---|---|---|---|---|---|---|";
  const body = rows.map((r) => {
    const fill = !r.fill ? "–" : !r.fill.fillable ? "not fillable" : !r.fill.interview ? "no interview" : `${r.fill.readBack} boxes${r.fill.readBack >= 2 ? " ✓" : ""}`;
    const pages = `${r.pages}${r.ocrPages ? ` (${r.ocrPages} scanned, read by OCR in ${Math.round(r.ocrS)} s)` : r.scanned ? ` (${r.scanned} scanned)` : ""}`;
    const q = r.quotePct == null ? "–" : `${r.quotePct}% (${r.quotesFound}/${r.quotesTotal})`;
    return `| ${r.title} | ${r.kind} | ${pages} | ${r.hosted}${r.builtFrom ? ` (from ${r.builtFrom})` : ""} | ${s1(r.firstScreenS)}${r.firstScreenTool ? ` (${r.firstScreenTool})` : ""} | ${s1(r.totalS)} | ${q} | ${fill} | ${r.failures.join("; ") || "none"} |`;
  });
  return [head, ...body].join("\n");
}

function summary(rows: Row[]): string {
  const built = rows.filter((r) => r.hosted === "builds" && r.status !== "not built");
  const ok = built.filter((r) => r.status === "ok");
  const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)] : null);
  const fs_ = built.map((r) => r.firstScreenS).filter((x): x is number => x != null);
  const qt = built.reduce((n, r) => n + r.quotesTotal, 0);
  const qf = built.reduce((n, r) => n + r.quotesFound, 0);
  const fillable = rows.filter((r) => r.fill?.fillable);
  const filled = fillable.filter((r) => (r.fill?.readBack ?? 0) >= 2);
  const counts = new Map<string, number>();
  for (const r of rows) for (const f of r.failures) counts.set(f.replace(/: .*/, ""), (counts.get(f.replace(/: .*/, "")) ?? 0) + 1);
  return [
    `- **${rows.length} PDFs**, ${rows.filter((r) => r.hosted === "builds").length} accepted by the hosted demo's limits; ${ok.length} built a complete app, ${built.length - ok.length} partial or failed.`,
    `- **First usable screen:** median ${s1(med(fs_))}, ${fs_.filter((x) => x <= FIRST_SCREEN_S).length} of ${built.length} under ${FIRST_SCREEN_S} s. **Total:** median ${s1(med(built.map((r) => r.totalS ?? 0)))}.`,
    `- **Quotes found in the PDF:** ${qt ? Math.round((100 * qf) / qt) : 0}% (${qf} of ${qt}).`,
    `- **Fill-back:** ${filled.length} of ${fillable.length} fillable forms got answers back into their own boxes.`,
    `- **Failure modes:** ${[...counts].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} (${n})`).join(", ") || "none"}.`,
  ].join("\n");
}

/** --md [--block name]: rewrites the part of docs/REAL-PDFS.md between <!-- name:start --> and <!-- name:end --> (default "table"). */
function writeMd(rows: Row[], tag: string) {
  const p = at("docs/REAL-PDFS.md");
  const name = opt("block") ?? "table";
  const cur = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : `<!-- ${name}:start -->\n<!-- ${name}:end -->\n`;
  const block = `<!-- ${name}:start -->\nRun \`${tag}\` (eval/results/real-pdfs-${tag}.json):\n\n${summary(rows)}\n\n${table(rows)}\n<!-- ${name}:end -->`;
  fs.writeFileSync(p, cur.replace(new RegExp(`<!-- ${name}:start -->[\\s\\S]*<!-- ${name}:end -->`), () => block));
  console.log(`wrote ${p}`);
}

const docs = manifest.docs.filter((d) => !ONLY || ONLY.includes(d.id));
let rows: Row[];
if (FROM) {
  const saved = JSON.parse(fs.readFileSync(FROM, "utf8")) as { rows: Row[] };
  rows = [];
  for (const old of saved.rows.filter((r) => !ONLY || ONLY.includes(r.id))) {
    const d = manifest.docs.find((x) => x.id === old.id)!;
    const file = await ensure(d);
    const pg = await readPages(file);
    const pages = old.ocrPages ? (await withOcr(file, pg)).pages : pg;
    // --repair: the saved program passed again through this branch's statement repairs (box quotes,
    // tabs holding loose items), as the route would send it now; no model call
    let program = old.program;
    if (args.includes("--repair") && program) {
      const fixer = new QuoteFixer({ name: d.id, pages: pages.map((p) => ({ n: p.n, text: p.text })) });
      const loose = new LooseItems();
      program = splitStatements(program).flatMap((st) => loose.take(fixer.fix(st))).join("\n");
    }
    rows.push(await score(d, file, pages, program, old));
  }
} else {
  if (DIRECT) {
    if (!process.env.OPENUI_LLM_API_KEY) throw new Error("--direct needs the model key in the environment (.env)");
  } else {
    const st = await fetch(`${BASE}/api/status`).then((r) => r.json()).catch(() => null);
    if (!st?.live) throw new Error(`no live server at ${BASE} (start it with next start and a model key; MM_LIMITS=off)`);
  }
  rows = [];
  for (const d of docs) {
    console.log(`▶ ${d.id}`);
    try {
      const r = await sweepOne(d);
      rows.push(r);
      console.log(`  ${r.hosted}${r.hosted === "builds" ? `, ${r.status}, first screen ${s1(r.firstScreenS)}, total ${s1(r.totalS)}, quotes ${r.quotePct ?? "–"}%, fill ${r.fill?.readBack ?? "–"}` : ""}; ${r.failures.join("; ") || "no failure"}`);
    } catch (e) {
      console.log(`  error: ${(e as Error).message}`);
    }
  }
  fs.mkdirSync(at("eval/results"), { recursive: true });
  fs.writeFileSync(at(`eval/results/real-pdfs-${TAG}.json`), JSON.stringify({ tag: TAG, base: DIRECT ? "in-process route handler" : BASE, model: process.env.OPENUI_LLM_MODEL ?? null, hostedLimits: { maxPdfMb: HOSTED.maxPdfMb, maxPages: HOSTED.maxPages }, rows }, null, 1));
  console.log(`wrote eval/results/real-pdfs-${TAG}.json`);
}
console.log(`\n${summary(rows)}\n\n${table(rows)}`);
if (WRITE_MD) writeMd(rows, FROM ? path.basename(FROM).replace(/^real-pdfs-|\.json$/g, "") : TAG);
