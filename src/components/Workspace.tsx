"use client";
// The build view and the app view. Build: the PDF's pages on the left (the cited page lights up),
// the app printing in on the right. App: a contents rail with page ranges and the trust meter, the
// app sheet with "Ask" over it (a question opens the screen that answers it) and "Change it" under
// it. Plus the source drawer, Save, and "Compare with a chatbot".

import { Renderer, type OpenUIError } from "@openuidev/react-lang";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildApp, friendlyWhy, LimitError, RetryableError, type BuildPhase, type PlannedTab } from "@/lib/build-client";
import { DocContext, useMatcher, type CiteRegistry, type DocContextValue, type SourceRequest } from "@/lib/doc-context";
import { AppChromeContext, type AppChrome } from "@/lib/app-chrome";
import { AppStateContext, createAppStateStore } from "@/lib/app-state";
import { library } from "@/lib/library";
import { adoptSections, sectionTitleAt } from "@/lib/program-text";
import { revisionOf, rootSections, sectionTitles, stateSurvival, writtenSections } from "@/lib/revisions";
import { askExamples, routeQuestion } from "@/lib/ask";
import { askHint, changeHint } from "@/lib/hints";
import { ingestPdf, openPdf, type DocData, type PageInfo } from "@/lib/pdf";
import { readFormFields, type FormField } from "@/lib/form-fields";
import { builtLabel, builtOn, fetchLive, type Prebuilt } from "@/lib/prebuilt";
import { deleteApp, listFull, newId, saveApp, stashState, type SavedApp } from "@/lib/store";
import { diffVersions, findPrevious, type VersionNote } from "@/lib/versions";
import { LANGUAGE_NAME, pagesToBuild } from "@/lib/language";
import { firstScreen } from "@/lib/first-screen";
import { VersionCard } from "./VersionCard";
import { makeToolProvider } from "@/lib/tools";
import type { QuoteMatch } from "@/lib/verify";
import { AskBar, type Asked } from "./AskBar";
import { BuildStages, buildStages } from "./BuildStages";
import { ChatPanel } from "./ChatPanel";
import { Icon } from "./Icon";
import { PagesColumn } from "./PagesColumn";
import { SourceDrawer } from "./SourceDrawer";
import { plainTitle } from "@/lib/format";

export type WorkSource =
  /** maxPages: the live demo's page limit (a longer PDF is built from its first pages, or from one language) */
  | { kind: "new"; name: string; bytes: ArrayBuffer; request?: string; maxPages?: number }
  | { kind: "saved"; app: SavedApp }
  /** a sample app Manual Mode built earlier: opens with no model call */
  | { kind: "prebuilt"; name: string; bytes: ArrayBuffer; prebuilt: Prebuilt };

type ErrorKind = "notext" | "open" | "build" | "stopped" | "limit" | "same";
type Phase =
  | { kind: "reading"; done: number; total: number; ocr?: { page: number; done: number; total: number } }
  | { kind: "building"; edit: boolean; retry?: string }
  | { kind: "ready" }
  | { kind: "error"; message: string; edit: boolean; why: ErrorKind };

interface Stats {
  firstToken: number | null;
  firstComponent: number | null;
  total: number | null;
  retried: boolean;
  edit: boolean;
}

const appTitle = (program: string) => plainTitle(program.match(/^\s*root\s*=\s*ManualApp\(\s*"((?:[^"\\]|\\.)*)"/m)?.[1] ?? "");
const appKind = (program: string) => program.match(/^\s*root\s*=\s*ManualApp\([^\n]*?"(manual|procedure|form|code|rulebook|other)"/m)?.[1] ?? "other";
const KIND_WORD: Record<string, string> = { manual: "manual", procedure: "procedure", form: "form", code: "code", rulebook: "rulebook", other: "document" };
const secs = (ms: number | null) => (ms == null ? "" : `${(ms / 1000).toFixed(1)} s`);

interface CiteEntry {
  match: QuoteMatch;
  section: number | null;
}

/** Where to open the app: a part to bring into view (its tab opens) and a page to show. */
export interface OpenAt {
  part?: string;
  page?: number | null;
}

export function Workspace({ source, at, onHome, onSaved, onUnsaved, onOpenSaved }: { source: WorkSource; at?: OpenAt; onHome: () => void; onSaved?: (id: string) => void; onUnsaved?: () => void; onOpenSaved?: (id: string) => void }) {
  const [doc, setDoc] = useState<DocData | null>(source.kind === "saved" ? source.app.doc : null);
  const [readPages, setReadPages] = useState<PageInfo[]>([]);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const bytes = useRef<ArrayBuffer | null>(source.kind === "saved" ? null : source.bytes);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [program, setProgram] = useState<string>(source.kind === "saved" ? adoptSections(source.app.program) : source.kind === "prebuilt" ? adoptSections(source.prebuilt.program) : "");
  const programRef = useRef(program);
  programRef.current = program;
  const docRef = useRef(doc);
  docRef.current = doc;
  const [phase, setPhase] = useState<Phase>(source.kind === "new" ? { kind: "reading", done: 0, total: 0 } : { kind: "ready" });
  const [stats, setStats] = useState<Stats>({ firstToken: null, firstComponent: null, total: null, retried: false, edit: false });
  const [startedAt, setStartedAt] = useState<number>(0);
  const [now, setNow] = useState(0);
  const [drawer, setDrawer] = useState<{ page: number; quote?: string; match?: QuoteMatch; id?: string } | null>(null);
  // Opened from the desk on a page: show it once the document is read.
  const wantPage = useRef(at?.page ?? null);
  // Back or Forward to another tab closes the page sheet, so it never sits over the new tab.
  useEffect(() => {
    const close = () => setDrawer(null);
    window.addEventListener("popstate", close);
    return () => window.removeEventListener("popstate", close);
  }, []);
  const [savedId, setSavedId] = useState<string | null>(source.kind === "saved" ? source.app.id : null);
  // Another version of a document already on the desk: which one and what changed (kept with the app).
  const [version, setVersion] = useState<VersionNote | null>(source.kind === "saved" ? (source.app.version ?? null) : null);
  const versionRef = useRef(version);
  versionRef.current = version;
  const [versionOpen, setVersionOpen] = useState(true);
  const [saving, setSaving] = useState<"idle" | "saving" | "saved">(source.kind === "saved" ? "saved" : "idle");
  const [chat, setChat] = useState(false);
  // "Ask": the question last asked and the screen it opened; a question taken on to the chatbot.
  const [asked, setAsked] = useState<Asked | null>(null);
  const [chatQ, setChatQ] = useState<string | undefined>(undefined);
  const [change, setChange] = useState("");
  const [renderErrors, setRenderErrors] = useState<OpenUIError[]>([]);
  const [revised, setRevised] = useState<{ sections: Set<string>; parts: Set<string> }>(() => ({ sections: new Set(), parts: new Set() }));
  const [focus, setFocus] = useState<AppChrome["focus"]>(null);
  // Opened from the desk on a part: open its tab once the app has restored its own state (the
  // saved tab would otherwise win).
  const wantPart = useRef(at?.part ?? null);
  const [spot, setSpot] = useState<AppChrome["spot"]>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  // Parts of the last build that couldn't be built (the rest of the app is kept and can be saved).
  const [dropped, setDropped] = useState(0);
  // Does the server have a model key? Without one, Change it and the chatbot say so up front.
  const [live, setLive] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void fetchLive().then((l) => alive && setLive(l));
    return () => {
      alive = false;
    };
  }, []);
  // A ready-made app the reader changed is no longer the one built earlier.
  const [edited, setEdited] = useState(false);
  const [toast, setToast] = useState<{ text: string; info?: boolean; long?: boolean; ready?: boolean; action?: { label: string; run: () => void } } | null>(null);
  const [railEl, setRailEl] = useState<HTMLElement | null>(null);
  const [tabsEl, setTabsEl] = useState<HTMLElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const appState = useRef<Record<string, unknown>>(source.kind === "saved" ? source.app.state : {});
  // The same state for parts that read another part's answers (a Deadline's start date).
  const [stateStore] = useState(() => createAppStateStore(source.kind === "saved" ? source.app.state : {}));
  // The Renderer re-seeds its store from initialState whenever the program's $declarations change
  // (an edit can add one), so before an edit it gets the current state, not the state at open.
  const [initialState, setInitialState] = useState<Record<string, unknown> | undefined>(source.kind === "saved" ? source.app.state : undefined);
  const abort = useRef<AbortController | null>(null);
  // The end of a new build: what the server says it is doing, and when the app last grew (a long
  // quiet stretch after the last part is the server checking the app, not a hang).
  const [tail, setTail] = useState<BuildPhase | null>(null);
  // The model's plan for a new app (its tabs and tools), shown as named stages before the first part.
  const [plan, setPlan] = useState<PlannedTab[]>([]);
  const grewAt = useRef(0);
  const firstComponentAt = useRef<number | null>(source.kind === "new" ? null : 0);
  const buildStart = useRef(0);

  // ── citations registry (pages column, contents rail, trust meter) ──
  const citeMap = useRef(new Map<string, CiteEntry>());
  const [citeVersion, setCiteVersion] = useState(0);
  const [lit, setLit] = useState<{ page: number; match: QuoteMatch } | null>(null);
  const bump = useRef(0);
  const cites: CiteRegistry = useMemo(() => {
    const schedule = () => {
      if (!bump.current) bump.current = requestAnimationFrame(() => ((bump.current = 0), setCiteVersion((v) => v + 1)));
    };
    return {
      add(id, match, section) {
        citeMap.current.set(id, { match, section });
        if (match.page) setLit({ page: match.page, match });
        schedule();
      },
      remove(id) {
        citeMap.current.delete(id);
        schedule();
      },
    };
  }, []);
  const citeStats = useMemo(() => {
    void citeVersion;
    const perPage = new Map<number, number>();
    const bySection: Set<number>[] = [];
    let verified = 0;
    let close = 0;
    let weak = 0;
    // A section's pages are where its items' quotes were found; a quote that wasn't found counts on
    // its cited page only when that page exists (the model sometimes puts a rule number there: "124").
    const last = doc?.pageCount ?? Infinity;
    const real = (n: number | null) => (n != null && n >= 1 && n <= last ? n : null);
    for (const { match: m, section } of citeMap.current.values()) {
      const p = real(m.status === "verified" || m.status === "moved" ? m.page : m.cited);
      if (p) perPage.set(p, (perPage.get(p) ?? 0) + 1);
      if (section != null && p) (bySection[section] ??= new Set()).add(p);
      if (m.status === "verified" || m.status === "moved") {
        verified++;
        if (m.level === "close") close++;
      } else weak++;
    }
    const sectionPages = Array.from(bySection, (s) => (s ? [...s].sort((a, b) => a - b) : []));
    return { perPage, verified, close, weak, total: verified + weak, sectionPages };
  }, [citeVersion, doc?.pageCount]);

  const matcher = useMatcher(doc);
  const openSource = useCallback((req: SourceRequest) => {
    const page = req.match.page ?? req.match.cited;
    if (page) setDrawer({ page, quote: req.quote, match: req.match, id: req.id });
  }, []);
  // Fillable fields: read with the PDF (apps saved before forms were read get them once the PDF is open).
  const [lateFields, setLateFields] = useState<FormField[] | null>(null);
  useEffect(() => {
    if (!pdf || !doc || doc.fields) return;
    let alive = true;
    void readFormFields(pdf, doc.pages)
      .catch(() => [])
      .then((f) => alive && setLateFields(f));
    return () => {
      alive = false;
    };
  }, [pdf, doc]);
  const fields = useMemo(() => doc?.fields ?? lateFields ?? [], [doc, lateFields]);
  const pdfBytes = useCallback(() => bytes.current, []);
  const ctx: DocContextValue = useMemo(
    () => ({ doc, matcher, openSource, cites, activeCite: drawer?.id ?? null, fields, pdfBytes, pdf }),
    [doc, matcher, openSource, cites, drawer?.id, fields, pdfBytes, pdf],
  );
  const toolProvider = useMemo(() => makeToolProvider(doc), [doc]);

  // ── build / edit ──
  const run = useCallback(async (d: DocData, opts: { base?: string; request?: string }) => {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    const edit = !!opts.base;
    if (edit) setInitialState({ ...appState.current });
    buildStart.current = performance.now();
    firstComponentAt.current = edit ? 0 : null;
    setStartedAt(Date.now());
    setStats({ firstToken: null, firstComponent: null, total: null, retried: false, edit });
    setPhase({ kind: "building", edit });
    setTail(null);
    if (!edit) setPlan([]);
    grewAt.current = Date.now();
    setRevised({ sections: new Set(), parts: new Set() });
    if (!edit) {
      setProgram("");
      setDropped(0);
    }
    try {
      const r = await buildApp({
        doc: d,
        base: opts.base,
        request: opts.request,
        signal: ctrl.signal,
        onPartial: (p) => {
          if (p !== programRef.current) grewAt.current = Date.now();
          setProgram(p);
        },
        onPhase: edit ? undefined : setTail,
        onPlan: edit ? undefined : setPlan,
        onFirstToken: (ms) => setStats((s) => ({ ...s, firstToken: ms })),
        onRetry: (why) => {
          setPhase({ kind: "building", edit, retry: why });
          setTail(null);
          if (!edit) setPlan([]);
          firstComponentAt.current = edit ? 0 : null;
          if (!edit) setProgram("");
        },
      });
      setProgram(r.program);
      if (!edit) setDropped(r.dropped ?? 0);
      setStats((s) => ({ ...s, total: r.ms, retried: r.retried }));
      if (r.warnings.length) console.info("[manual-mode] program warnings:", r.warnings);
      console.info(`[manual-mode] ${edit ? "edit" : "build"} done in ${Math.round(r.ms)} ms${r.retried ? " (after one retry)" : ""}`);
      setPhase({ kind: "ready" });
      if (edit && opts.base) {
        // Go to the change: open its tab, mark it, and bring it into view.
        const rev = revisionOf(opts.base, r.program);
        setRevised({ sections: rev.sections, parts: rev.parts });
        if (rev.first) setFocus({ section: rev.first.section, part: rev.first.part, nonce: Date.now() });
      } else window.scrollTo({ top: 0 });
      return r;
    } catch (err) {
      if (ctrl.signal.aborted) return null;
      const message = err instanceof TypeError ? "Couldn’t reach the server." : err instanceof RetryableError ? friendlyWhy(err.message) : (err as Error).message;
      if (err instanceof LimitError) setPhase({ kind: "error", message, edit, why: "limit" });
      else setPhase({ kind: "error", message: /^[a-z]/.test(message) ? `The app didn’t come out right: ${message}.` : message, edit, why: "build" });
      if (edit && opts.base) setProgram(opts.base);
      return null;
    }
  }, []);

  // Ingest (new documents) then build; saved apps just reopen their PDF for the source drawer.
  useEffect(() => {
    let alive = true;
    (async () => {
      if (source.kind === "saved") {
        const buf = await source.app.pdf.arrayBuffer();
        bytes.current = buf;
        const p = await openPdf(buf);
        if (alive) setPdf(p);
        return;
      }
      if (source.kind === "prebuilt") {
        // The program is ready; the PDF is read only to check its quotes and show its pages.
        try {
          const { doc: d, pdf: p } = await ingestPdf(source.bytes, source.name, undefined, 1);
          if (!alive) return;
          setDoc(d);
          setPdf(p);
        } catch {
          if (alive) setPhase({ kind: "error", message: "Is it password-protected or damaged? Try another copy of the file.", edit: false, why: "open" });
        }
        return;
      }
      try {
        const t0 = performance.now();
        const { doc: d, pdf: p } = await ingestPdf(
          source.bytes,
          source.name,
          (done, total, page) => {
            if (!alive) return;
            setPhase({ kind: "reading", done, total });
            setReadPages((prev) => [...prev, page]);
          },
          undefined,
          // scanned pages are read from their image (OCR, in this browser)
          (n, done, total) => {
            if (!alive) return;
            setPhase((ph) => ({ kind: "reading", done: ph.kind === "reading" ? ph.done : 0, total: ph.kind === "reading" ? ph.total : 0, ocr: { page: n, done, total } }));
          },
        );
        if (!alive) return;
        console.info(`[manual-mode] read ${d.pageCount} pages (${d.chars} chars) in ${Math.round(performance.now() - t0)} ms`);
        setDoc(d);
        setPdf(p);
        if (d.ocrPages) console.info(`[manual-mode] read ${d.ocrPages} scanned page(s) from their image (OCR)`);
        if (!d.pages.some((pg) => !pg.scanned)) {
          setPhase({ kind: "error", message: "No text could be read from it, even from the page images. Try a sharper scan or a text PDF, or choose another file.", edit: false, why: "notext" });
          return;
        }
        // Is this another version of a document on the desk (or the very same one)?
        const prev = await listFull()
          .then((apps) => findPrevious(d.pages, apps))
          .catch(() => null);
        if (!alive) return;
        if (prev) {
          const diff = diffVersions(prev.app.doc.pages, d.pages);
          const note: VersionNote = { prevId: prev.app.id, prevTitle: prev.app.title, prevName: prev.app.doc.name, diff };
          setVersion(note);
          versionRef.current = note;
          // The same document again: open the saved app (no model call) unless they want a new build.
          if (diff.identical) {
            setPhase({ kind: "error", message: `It is already on your desk as “${prev.app.title}”, with your answers. Opening it needs no live build.`, edit: false, why: "same" });
            return;
          }
        }
        // A manual printed in several languages is built from its English part; a long PDF from its first pages.
        const pick = pagesToBuild(d.pages, source.maxPages ?? Number.POSITIVE_INFINITY);
        if (pick.pages.length < d.pages.length) {
          d.buildPages = pick.pages;
          d.scope = { language: pick.language, otherLanguage: pick.otherLanguage, overLimit: pick.overLimit };
          console.info(`[manual-mode] building from pages ${pick.pages[0]}-${pick.pages[pick.pages.length - 1]} of ${d.pageCount}`);
        }
        void run(d, { request: source.request }).then(async (r) => {
          if (!r || !alive) return;
          // A finished build is saved at once (a reload or Back never loses it); the toast can undo that.
          const id = newId();
          setSavedId(id);
          savedIdRef.current = id;
          try {
            await persist(id, { program: r.program, doc: d });
          } catch {
            setSavedId(null);
            setSaving("idle");
            setToast({ text: `Your app is ready, built in ${secs(r.ms)}. It couldn’t be saved: use Save app to try again.`, info: true, long: true });
            return;
          }
          if (!alive) return;
          onSaved?.(id);
          // Save again once the quotes are checked, so the shelf shows them.
          setTimeout(() => savedIdRef.current === id && void persist(id), 1500);
          const unsave = {
            label: "Unsave",
            run: () => {
              if (autosave.current) clearTimeout(autosave.current);
              autosave.current = null;
              flush.current = null;
              savedIdRef.current = null;
              setSavedId(null);
              setSaving("idle");
              void deleteApp(id);
              onUnsaved?.();
              setToast({ text: "Removed from your desk. Save to desk keeps it again.", info: true });
            },
          };
          setToast(
            r.dropped
              ? { text: `Your app is ready and on your desk. ${r.dropped} part${r.dropped === 1 ? "" : "s"} couldn’t be built.`, info: true, long: true, action: unsave }
              : { text: `Your app is ready, built in ${secs(r.ms)}, and on your desk.`, ready: true, long: true, action: unsave },
          );
        });
      } catch {
        if (alive) setPhase({ kind: "error", message: "Is it password-protected or damaged? Try another copy of the file.", edit: false, why: "open" });
      }
    })();
    return () => {
      alive = false;
      abort.current?.abort();
    };
  }, [source, run]);

  useEffect(() => {
    if (!doc || !program || !wantPart.current) return;
    const part = wantPart.current;
    const t = setTimeout(() => {
      wantPart.current = null;
      setFocus({ part, nonce: Date.now() });
    }, 300);
    return () => clearTimeout(t);
  }, [doc, program]);
  useEffect(() => {
    if (!doc || wantPage.current == null) return;
    const p = wantPage.current;
    wantPage.current = null;
    if (p >= 1 && p <= doc.pageCount) setDrawer({ page: p });
  }, [doc]);

  // A blob URL of the PDF for "Open the PDF here".
  useEffect(() => {
    if (!pdf || !bytes.current) return;
    const url = URL.createObjectURL(new Blob([bytes.current], { type: "application/pdf" }));
    setPdfUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pdf]);

  // Elapsed-time ticker while building.
  const building = phase.kind === "building";
  const editing = phase.kind === "building" && phase.edit;
  const streamingNew = building && !editing;
  useEffect(() => {
    if (!building) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [building]);

  const onParseResult = useCallback((r: { root: unknown; meta: { statementCount: number } } | null) => {
    if (firstComponentAt.current === null && r?.root) {
      const ms = performance.now() - buildStart.current;
      firstComponentAt.current = ms;
      setStats((s) => ({ ...s, firstComponent: ms }));
      console.info(`[manual-mode] time to first component: ${Math.round(ms)} ms`);
    }
  }, []);

  // Keep the newest part in view while streaming, until the reader scrolls on their own.
  const lastFollow = useRef(0);
  const readerScrolled = useRef(false);
  useEffect(() => {
    const el = mainRef.current;
    if (!streamingNew || !el) return;
    readerScrolled.current = false;
    const stop = () => (readerScrolled.current = true);
    const events = ["wheel", "touchmove", "keydown"] as const;
    events.forEach((e) => el.addEventListener(e, stop, { passive: true }));
    return () => events.forEach((e) => el.removeEventListener(e, stop));
  }, [streamingNew]);
  useEffect(() => {
    const el = mainRef.current;
    if (!streamingNew || !el || readerScrolled.current) return;
    const t = performance.now();
    if (t - lastFollow.current < 350) return;
    lastFollow.current = t;
    // Bring the bottom of the part being written to 80% of the view. Desktop scrolls the column;
    // phones scroll the page.
    const secs = el.querySelectorAll<HTMLElement>(".mm-section.is-streaming, .mm-app > .mm-app__body > .mm-section:not(.mm-section--skel)");
    const sec = secs[secs.length - 1];
    if (!sec) return;
    const own = el.scrollHeight > el.clientHeight + 4;
    const viewBottom = own ? el.getBoundingClientRect().top + el.clientHeight * 0.8 : window.innerHeight * 0.8;
    const delta = sec.getBoundingClientRect().bottom - viewBottom;
    if (delta > 8) (own ? el : window).scrollBy({ top: delta, behavior: "smooth" });
  }, [program, streamingNew]);

  // Ask (and the compare view): open the screen of the app that answers a question (its tab, the
  // entry in it, the interview at that question) and mark it. Matching only, no model call.
  const showRelevantPart = useCallback((question: string) => {
    const hit = routeQuestion(programRef.current, question);
    if (!hit) {
      setSpot(null);
      return null;
    }
    const nonce = Date.now();
    setFocus({ section: hit.section, part: hit.part, nonce });
    setSpot({ part: hit.part, item: hit.item, type: hit.type, option: hit.option, closest: hit.strength === "closest", nonce });
    return hit;
  }, []);
  const ask = useCallback(
    (question: string) => {
      // Asking is reading, not working in the app: a ready-made app doesn't go on the desk for it.
      lastAct.current = 0;
      setAsked({ question, hit: showRelevantPart(question) });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showRelevantPart],
  );
  const clearAsk = useCallback(() => {
    setAsked(null);
    setSpot(null);
  }, []);

  // Bring a focused part into view once its tab is open. A part Ask opened scrolls only as far as
  // needed to show it (and the entry marked in it, such as an interview's choice), so a short tab
  // keeps the question and its answer on one screen.
  const spotRef = useRef(spot);
  spotRef.current = spot;
  useEffect(() => {
    if (!focus?.part) return;
    const id = focus.part;
    const asked = spotRef.current?.nonce === focus.nonce;
    let n = 0;
    const tick = () => {
      const els = [...(mainRef.current?.querySelectorAll<HTMLElement>(`[data-mm-part="${CSS.escape(id)}"]`) ?? [])].filter((el) => el.offsetParent !== null);
      if (!els.length) return void (n++ < 20 && setTimeout(tick, 50));
      const el = els[0];
      // the entry inside the part (an interview's question opens a moment later)
      const mark = [".mm-interview__opt.is-spot", ".mm-interview__answers li.is-spot", ".mm-interview__field.is-spot", ".mm-interview__card.is-spot"].map((q) => el.querySelector<HTMLElement>(q)).find(Boolean) ?? null;
      if (asked && spotRef.current?.type === "Ask" && !mark && n++ < 20) return void setTimeout(tick, 50);
      const scroller = mainRef.current && mainRef.current.scrollHeight > mainRef.current.clientHeight + 4 && getComputedStyle(mainRef.current).overflowY !== "visible" ? mainRef.current : null;
      const base = scroller ? scroller.getBoundingClientRect().top : 0;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const off = window.innerWidth <= 760 ? 132 : 88;
      const r = el.getBoundingClientRect();
      const top = r.top - base;
      let delta = top - off;
      if (asked) {
        const vh = scroller ? scroller.clientHeight : window.innerHeight;
        const room = vh - (window.innerWidth <= 760 ? 110 : 150);
        const bottom = (mark ? mark.getBoundingClientRect().bottom : Math.min(r.bottom, r.top + 320)) - base;
        delta = top < off ? top - off : bottom > room ? Math.min(bottom - room, (mark ? mark.getBoundingClientRect().top - base : top) - off) : 0;
      }
      if (delta) (scroller ?? window).scrollBy({ top: delta, behavior: reduce ? "auto" : "smooth" });
    };
    const t = setTimeout(tick, 60);
    return () => clearTimeout(t);
  }, [focus]);

  // ── save ──
  // The trust numbers are read when the save happens (an edit re-registers every citation).
  const trustRef = useRef<{ found: number; total: number } | undefined>(source.kind === "saved" ? source.app.trust : undefined);
  if (citeStats.total) trustRef.current = { found: citeStats.verified, total: citeStats.total };
  const savedIdRef = useRef(savedId);
  savedIdRef.current = savedId;
  const persist = useCallback(
    async (id: string, now?: { program: string; doc: DocData }) => {
      const doc = now?.doc ?? docRef.current;
      const program = now?.program ?? programRef.current;
      if (!doc || !bytes.current || !program) return;
      setSaving("saving");
      const t = Date.now();
      await saveApp({
        id,
        title: appTitle(program) || "Untitled app",
        docKind: appKind(program),
        docName: doc.name,
        program,
        state: appState.current,
        doc,
        pdf: new Blob([bytes.current], { type: "application/pdf" }),
        createdAt: source.kind === "saved" ? source.app.createdAt : t,
        updatedAt: t,
        trust: trustRef.current,
        parts: sectionTitles(program),
        ...(versionRef.current ? { version: versionRef.current } : {}),
      });
      setSaving("saved");
    },
    [source],
  );
  const onSave = async () => {
    if (saving === "saved" && savedId) return;
    const id = savedId ?? newId();
    setSavedId(id);
    await persist(id);
    onSaved?.(id);
    setToast({ text: "On your desk. It reopens without the model, with your answers.", action: { label: "Your desk", run: onHome } });
  };
  // Saved apps keep their state and edits: autosave shortly after a change.
  const autosave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useRef<(() => void) | null>(null);
  const scheduleAutosave = useCallback(() => {
    if (!savedId) return;
    if (autosave.current) clearTimeout(autosave.current);
    const run = () => {
      autosave.current = null;
      flush.current = null;
      void persist(savedId);
    };
    flush.current = run;
    autosave.current = setTimeout(run, 800);
  }, [savedId, persist]);
  // Leaving the page (or the app) inside the 800 ms wait still saves the last tick.
  useEffect(() => {
    const now = () => {
      if (autosave.current) clearTimeout(autosave.current);
      flush.current?.();
    };
    const hidden = () => document.visibilityState === "hidden" && now();
    window.addEventListener("pagehide", now);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", now);
      document.removeEventListener("visibilitychange", hidden);
      now();
    };
  }, []);
  useEffect(() => {
    if (phase.kind === "ready" && savedId && program) scheduleAutosave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [program]);
  // A ready-made app the person starts working in goes on the desk by itself (Undo in the toast).
  const lastAct = useRef(0);
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const mark = () => (lastAct.current = Date.now());
    el.addEventListener("pointerdown", mark, true);
    el.addEventListener("keydown", mark, true);
    return () => {
      el.removeEventListener("pointerdown", mark, true);
      el.removeEventListener("keydown", mark, true);
    };
  }, [doc]);
  const autoAdded = useRef(false);
  const onStateUpdate = useCallback(
    (s: Record<string, unknown>) => {
      appState.current = s;
      stateStore.set(s);
      // Written through at once, so a reload or Back right after an answer keeps it.
      if (savedIdRef.current) stashState(savedIdRef.current, s);
      if (!savedIdRef.current && source.kind === "prebuilt" && !autoAdded.current && Date.now() - lastAct.current < 2000) {
        autoAdded.current = true;
        const id = newId();
        savedIdRef.current = id;
        setSavedId(id);
        stashState(id, s);
        void persist(id).then(() => {
          onSaved?.(id);
          setToast({
            text: "Added to your desk. Your answers are kept there.",
            long: true,
            action: {
              label: "Undo",
              run: () => {
                if (autosave.current) clearTimeout(autosave.current);
                autosave.current = null;
                flush.current = null;
                savedIdRef.current = null;
                setSavedId(null);
                setSaving("idle");
                void deleteApp(id);
                onUnsaved?.();
                setToast({ text: "Taken off your desk.", info: true });
              },
            },
          });
        });
        return;
      }
      scheduleAutosave();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scheduleAutosave, stateStore, source.kind, persist],
  );

  const onChange = async (e: React.FormEvent) => {
    e.preventDefault();
    const request = change.trim();
    if (!request || !doc || !program || building) return;
    // Tell the model which tab is open, so "add X here" lands in the right place.
    const raw = (appState.current["app:tab"] as { value?: unknown } | undefined)?.value;
    const tab = sectionTitleAt(program, Number(typeof raw === "string" ? JSON.parse(raw || "0") : (raw ?? 0)) || 0);
    const before = program;
    const state = { ...appState.current };
    const r = await run(doc, { base: before, request: tab ? `${request} (The user is looking at the "${tab}" tab.)` : request });
    if (r) {
      setChange("");
      if (r.program === before) return setToast({ text: "Nothing changed. Try saying it another way.", info: true });
      setEdited(true);
      // Say what really happened to the reader's ticks and inputs.
      const { lost, kept } = stateSurvival(before, r.program, state);
      if (process.env.NODE_ENV !== "production") console.info("[manual-mode] edit kept", kept, "part(s) with state; reset:", lost);
      const head = `Changed in ${secs(r.ms)}.`;
      if (!lost.length) setToast({ text: kept ? `${head} Your ticks and inputs were kept.` : head });
      else
        setToast({
          text: `${head} Reset by this change: ${lost.join(", ")}.${kept ? " Everything else was kept." : ""}`,
          info: true,
          long: true,
        });
    }
  };

  const stop = () => {
    abort.current?.abort();
    setPhase({ kind: "error", message: "The part already written is shown below. Build it again to get the whole app.", edit: false, why: "stopped" });
  };
  const retry = () => {
    if (!doc) return;
    if (phase.kind === "error" && phase.edit) void run(doc, { base: program, request: change });
    else void run(doc, { request: source.kind === "new" ? source.request : undefined });
  };

  // Toasts leave after 4 s.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.long ? 8000 : 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // Parts the app left out because they can't render: one line for the developer, a count for the reader.
  const onShape = useCallback((list: string[]) => {
    setSkipped((prev) => (prev.join("|") === list.join("|") ? prev : list));
    if (list.length && process.env.NODE_ENV !== "production") console.info(`[manual-mode] ${list.length} part(s) skipped (can't render):`, list.join(", "));
  }, []);

  // ── what the app needs from the workspace ──
  const listed = rootSections(program);
  const written = writtenSections(program);
  const writtenCount = listed.filter((n) => written.has(n)).length;
  const title = appTitle(program);
  const kind = appKind(program);
  // Example requests that fit this app (its kind, its tools, what its document talks about).
  const docText = useMemo(() => doc?.pages.map((p) => p.text).join("\n") ?? "", [doc]);
  const hints = useMemo(() => (program ? { change: changeHint(program, kind, docText), ask: askHint(program, kind) } : null), [program, kind, docText]);
  // Every listed part is written and nothing has arrived for a few seconds: the server is checking
  // the finished app against the document (and may be adding what it missed).
  const allWritten = streamingNew && listed.length > 0 && writtenCount >= listed.length;
  const quiet = allWritten && !tail && now - grewAt.current > 3000;
  const tailNote = streamingNew ? tailText(tail, quiet, citeStats) : null;
  const chrome: AppChrome = useMemo(
    () => ({
      building: streamingNew,
      partsTotal: listed.length,
      streamingSection: streamingNew && !tailNote ? Math.max(0, writtenCount - 1) : null,
      sectionPages: citeStats.sectionPages,
      revisedSections: revised.sections,
      revisedParts: revised.parts,
      focus,
      spot,
      onShape,
      docKind: kind,
      railEl,
      tabsEl,
      openPage: (page: number) => setDrawer({ page }),
      appTitle: title,
      goHome: onHome,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [streamingNew, !tailNote, listed.length, writtenCount, citeStats.sectionPages, revised, focus, spot, onShape, kind, railEl, tabsEl, title, onHome],
  );

  const elapsed = startedAt ? Math.max(0, (building ? now : Date.now()) - startedAt) / 1000 : 0;
  useEffect(() => {
    const real = renderErrors.filter((e) => e.severity !== "warning");
    if (real.length && phase.kind === "ready" && process.env.NODE_ENV !== "production") console.info(`[manual-mode] render errors (the parts are left out of view):`, real.map((e) => e.message));
  }, [renderErrors, phase.kind]);
  const failedNew = phase.kind === "error" && !phase.edit;
  const view: "build" | "app" | "compare" = chat && doc ? "compare" : phase.kind === "reading" || streamingNew || (failedNew && !program) || (failedNew && phase.why === "stopped") ? "build" : "app";
  const docName = doc?.name ?? (source.kind === "new" ? source.name : "");
  const examples = useMemo(() => (program && phase.kind === "ready" ? askExamples(program, docName) : []), [program, phase.kind, docName]);
  const pagesForColumn = doc?.pages ?? readPages;
  const total = doc?.pageCount ?? (phase.kind === "reading" ? phase.total : 0);
  const progress =
    phase.kind === "reading"
      ? phase.total
        ? (phase.done / phase.total) * 15
        : 2
      : streamingNew
        ? tail
          ? tail.step === "checking"
            ? 86
            : tail.step === "adding"
              ? Math.min(95, 88 + (tail.added ?? 0))
              : 97
          : quiet
            ? Math.min(92, 86 + (now - grewAt.current) / 4000)
            : 15 + (70 * Math.max(0, writtenCount - 0.5)) / Math.max(1, listed.length || 4)
        : 100;

  const stages =
    view === "build" && (phase.kind === "reading" || streamingNew)
      ? buildStages({
          reading: phase.kind === "reading" ? { done: phase.done, total: phase.total, ocr: phase.ocr } : null,
          pages: total,
          ocrPages: doc?.ocrPages,
          scope: doc?.buildPages?.length
            ? `building from ${doc.scope?.otherLanguage ? `the ${LANGUAGE_NAME[doc.scope.language ?? ""] ?? "main"} pages` : "pages"} ${doc.buildPages[0]}–${doc.buildPages[doc.buildPages.length - 1]}`
            : undefined,
          plan,
          tabs: listed.map((_, i) => sectionTitleAt(program, i) ?? ""),
          writing: chrome.streamingSection,
          writtenTabs: writtenCount,
          checking: !!tailNote,
          done: false,
          usable: !!firstScreen(program),
        })
      : null;

  // The lit page's band: where the quote sits, in % of the page.
  const band = useMemo(() => {
    if (!lit || !doc) return null;
    const info = doc.pages.find((p) => p.n === lit.page);
    const m = lit.match;
    if (!info || !info.height || m.page !== lit.page) return null;
    const boxes = info.items.filter((it) => it.b > m.start && it.a < m.end);
    if (!boxes.length) return null;
    const top = Math.min(...boxes.map((b) => b.y));
    const bottom = Math.max(...boxes.map((b) => b.y + b.h));
    return { top: (top / info.height) * 100 - 0.6, h: Math.max(2.5, ((bottom - top) / info.height) * 100 + 1.2), key: `${m.page}-${m.start}` };
  }, [lit, doc]);

  return (
    <DocContext.Provider value={ctx}>
      <AppStateContext.Provider value={stateStore}>
      <AppChromeContext.Provider value={chrome}>
        <div className={`mm-work mm-work--${view}`}>
          <header className="mm-bar">
            <button type="button" className="mm-wordmark" onClick={onHome} aria-label="Manual Mode, back to the home screen">
              <span className="mm-mark" aria-hidden="true" />
              <span className="mm-hide-sm">Manual Mode</span>
            </button>
            {view === "build" ? (
              <>
                <span className="mm-bar__sep mm-hide-sm" aria-hidden="true">
                  /
                </span>
                <BuildStatus phase={phase} docName={docName} elapsed={elapsed} part={writtenCount} parts={listed.length} citing={lit?.page ?? null} waiting={stats.firstToken == null && elapsed > 12} tail={tailNote} />
              </>
            ) : (
              <nav className="mm-bar__crumbs" aria-label="Breadcrumb">
                <span className="mm-bar__sep" aria-hidden="true">
                  /
                </span>
                <button type="button" className="mm-btn mm-btn--quiet mm-btn--sm mm-hide-sm" onClick={onHome}>
                  Your desk
                </button>
                <span className="mm-bar__sep mm-hide-sm" aria-hidden="true">
                  /
                </span>
                {source.kind === "prebuilt" ? (
                  <span className="mm-bar__titled">
                    <strong title={docName}>{title || docName}</strong>
                    {edited ? (
                      <span className="mm-builtby">
                        <span className="mm-hide-sm">Changed from the ready-made app</span>
                        <span className="mm-show-sm">Changed</span>
                      </span>
                    ) : (
                      <span className="mm-builtby" title={builtLabel(source.prebuilt)}>
                        <span className="mm-hide-sm">{builtLabel(source.prebuilt)}</span>
                        <span className="mm-show-sm">{`Built earlier · ${builtOn(source.prebuilt)}`}</span>
                      </span>
                    )}
                  </span>
                ) : (
                  <strong title={docName}>{title || docName}</strong>
                )}
              </nav>
            )}
            <span className="mm-bar__spacer" />
            <button
              type="button"
              className={`mm-toggle mm-toggle--quiet${view === "build" || !chat ? " mm-hide-sm" : ""}`}
              role="switch"
              aria-checked={chat}
              aria-label={live === false ? "Compare with a chatbot (needs a model key)" : "Compare with a chatbot"}
              title={live === false ? "The chatbot needs a model key on the server. See the README." : undefined}
              onClick={() => {
                setChatQ(undefined);
                setChat((v) => !v);
              }}
              disabled={!doc || (live === false && !chat)}
            >
              <span className="mm-toggle__track" aria-hidden="true" />
              <span className="mm-toggle__label">Compare with a chatbot</span>
              <Icon name="chat" className="mm-toggle__icon" />
            </button>
            {view === "build" ? (
              streamingNew || phase.kind === "reading" ? (
                <button type="button" className="mm-btn mm-btn--sm" onClick={stop}>
                  Stop
                </button>
              ) : null
            ) : view === "app" ? (
              <>
                <button type="button" className="mm-btn mm-btn--quiet mm-btn--sm mm-hide-sm" onClick={() => window.print()} disabled={phase.kind !== "ready" || !program}>
                  <Icon name="print" className="mm-icon--sm" />
                  Print
                </button>
                <button type="button" className="mm-btn mm-btn--sm" onClick={() => void onSave()} disabled={phase.kind !== "ready" || !program || saving === "saving"} aria-live="polite">
                  <Icon name="save" className={`mm-icon--sm${saving === "saved" ? " mm-icon--filled" : ""}`} />
                  {saving === "saved" ? <><span className="mm-hide-sm">On your desk</span><span className="mm-show-sm">Saved</span></> : saving === "saving" ? "Saving…" : <><span className="mm-hide-sm">Save to desk</span><span className="mm-show-sm">Save</span></>}
                </button>
              </>
            ) : null}
            {view === "build" ? (
              <div className="mm-progress" style={{ ["--mm-progress" as string]: `${Math.min(100, progress).toFixed(1)}%` }} aria-hidden="true">
                <span />
              </div>
            ) : null}
          </header>

          {view === "app" ? <nav className="mm-tabs" ref={setTabsEl} aria-label="Sections" /> : null}

          <div className={view === "build" ? "mm-build" : view === "compare" ? "mm-compare mm-compare--live" : "mm-appview"}>
            {view === "build" ? (
              <PagesColumn
                pages={pagesForColumn}
                total={total}
                reading={phase.kind === "reading" ? phase.done + 1 : null}
                perPage={citeStats.perPage}
                cited={citeStats.perPage.size}
                lit={streamingNew ? (lit?.page ?? null) : null}
                band={streamingNew ? band : null}
                onOpen={(n) => doc && setDrawer({ page: n })}
              />
            ) : null}
            {view === "app" ? (
              <aside className="mm-contents" aria-label="Contents">
                {doc ? (
                  <div className="mm-contents__doc">
                    <button type="button" className="mm-contents__cover" onClick={() => setDrawer({ page: 1 })} aria-label="Open page 1 of the PDF">
                      {doc.pages[0]?.thumb ? <img src={doc.pages[0].thumb} alt="" /> : null}
                    </button>
                    <div>
                      <div className="mm-contents__file" title={doc.name}>
                        {doc.name}
                      </div>
                      <div className="mm-meta">
                        {doc.pageCount} pages, {KIND_WORD[kind] ?? "document"}
                        {dropped || skipped.length ? <span className="mm-skipped">{`, ${dropped || skipped.length} part${(dropped || skipped.length) === 1 ? "" : "s"} left out`}</span> : null}
                      </div>
                    </div>
                  </div>
                ) : null}
                <nav className="mm-contents__nav" ref={setRailEl} aria-label="Sections" />
                <Trust verified={citeStats.verified} close={citeStats.close} weak={citeStats.weak} />
              </aside>
            ) : null}
            {view === "compare" && doc ? <ChatPanel doc={doc} hint={hints?.ask} initial={chatQ} onAsk={showRelevantPart} /> : null}

            <main key="stage" ref={mainRef} className={view === "build" ? "mm-build__main" : "mm-stage"} aria-busy={streamingNew || undefined}>
              {version && doc && view !== "compare" && phase.kind !== "error" ? (
                <VersionCard note={version} open={versionOpen} onToggle={() => setVersionOpen((v) => !v)} onOpenPrev={onOpenSaved ? () => onOpenSaved(version.prevId) : undefined} onOpenPage={(page) => setDrawer({ page })} />
              ) : null}
              {stages ? <BuildStages stages={stages} /> : null}
              {view === "compare" ? (
                <>
                  <div className="mm-compare__colhead">
                    <h2>Manual Mode</h2>
                    <p>The same document, as something you can use</p>
                  </div>
                  <nav className="mm-tabs mm-tabs--inline" ref={setTabsEl} aria-label="Sections" />
                </>
              ) : null}
              {phase.kind === "error" && !phase.edit ? <ErrorNote phase={phase} onRetry={retry} onHome={onHome} canRetry={!!doc && phase.why !== "notext" && phase.why !== "limit"} onOpenSaved={version && onOpenSaved ? () => onOpenSaved(version.prevId) : undefined} /> : null}
              {phase.kind === "ready" && dropped && view === "app" ? (
                <div className="mm-app-note mm-stage__note" role="status">
                  <h2 className="mm-h3">
                    <Icon name="info" />
                    {dropped === 1 ? "1 part couldn’t be built" : `${dropped} parts couldn’t be built`}
                  </h2>
                  <p>The rest of the app works, and you can save it. Building again may bring the missing {dropped === 1 ? "part" : "parts"} back.</p>
                  <div className="mm-row">
                    <button type="button" className="mm-btn mm-btn--ink" onClick={retry}>
                      Try again
                    </button>
                  </div>
                </div>
              ) : null}
              {phase.kind === "building" && phase.retry ? (
                <div className="mm-callout mm-callout--note mm-stage__note" role="status">
                  <Icon name="info" className="mm-icon--lg mm-callout__icon" />
                  <div>
                    <div className="mm-callout__title">That didn’t come out right. Trying once more.</div>
                    {friendlyWhy(phase.retry)}
                  </div>
                </div>
              ) : null}
              {view === "app" && program && doc && phase.kind === "ready" ? (
                <AskBar
                  examples={examples}
                  asked={asked}
                  onAsk={ask}
                  onClear={clearAsk}
                  docKind={kind}
                  onCompare={
                    live === false
                      ? undefined
                      : (q) => {
                          setChatQ(q);
                          setChat(true);
                        }
                  }
                />
              ) : null}
              {program && source.kind === "prebuilt" && !doc ? (
                <SkeletonApp note="Opening the ready-made app" />
              ) : program ? (
                <div className={`mm-renderer${streamingNew ? " is-building" : ""}`}>
                  <Renderer
                    library={library}
                    response={program}
                    isStreaming={false}
                    toolProvider={toolProvider}
                    initialState={initialState}
                    onStateUpdate={onStateUpdate}
                    onParseResult={onParseResult}
                    onError={setRenderErrors}
                  >
                    <Renderer.Content />
                  </Renderer>
                </div>
              ) : (phase.kind === "reading" || streamingNew) ? (
                <SkeletonApp reading={phase.kind === "reading"} />
              ) : null}
              {program && tailNote ? (
                <p className="mm-streamline mm-build__tail" role="status">
                  {tailNote}
                </p>
              ) : null}
              {view === "app" && program && (phase.kind === "ready" || phase.kind === "building" || (phase.kind === "error" && phase.edit)) ? (
                <form className={`mm-change${editing ? " is-applying" : ""}${phase.kind === "error" && phase.edit ? " is-error" : ""}${live === false ? " is-locked" : ""}`} onSubmit={onChange}>
                  <div className="mm-change__box">
                    <label className="mm-change__label" htmlFor="mm-change">
                      Change it
                    </label>
                    <input
                      id="mm-change"
                      className="mm-change__input"
                      value={change}
                      onChange={(e) => setChange(e.target.value)}
                      placeholder={live === false ? "Changing the app needs a model key" : (hints?.change ?? "")}
                      disabled={building || live === false}
                      aria-describedby={live === false ? "mm-change-locked" : undefined}
                      autoComplete="off"
                    />
                    <button type="submit" className="mm-btn mm-btn--ink mm-btn--icon" aria-label="Apply the change" disabled={building || !change.trim() || live === false}>
                      <Icon name="send" />
                    </button>
                  </div>
                  {live === false ? (
                    <div className="mm-change__note mm-change__note--locked" id="mm-change-locked">
                      <Icon name="info" className="mm-icon--sm" />
                      <span>Change it and the chatbot need a model key on the server (see the README). Everything else here works without one.</span>
                    </div>
                  ) : editing ? (
                    <div className="mm-change__note" role="status">
                      <span className="mm-status__beat" aria-hidden="true" />
                      Changing your app, {Math.round(elapsed)} s.
                    </div>
                  ) : phase.kind === "error" && phase.edit ? (
                    <div className="mm-change__note mm-change__note--error" role="alert">
                      <Icon name="warn" className="mm-icon--sm" />
                      <span>That change didn’t work. {phase.message}</span>
                      <button type="button" className="mm-linkbtn" onClick={retry}>
                        Try again
                      </button>
                    </div>
                  ) : null}
                </form>
              ) : null}
            </main>
          </div>

          {drawer && doc ? <SourceDrawer doc={doc} pdf={pdf} pdfUrl={pdfUrl} page={drawer.page} quote={drawer.quote} match={drawer.match} onPage={(n) => setDrawer({ page: n })} onClose={() => setDrawer(null)} /> : null}
          {toast ? (
            <div className={`mm-toast${toast.action ? " has-action" : ""}`} role="status">
              <Icon name={toast.info ? "info" : "check"} />
              <span>{toast.ready && skipped.length ? `${toast.text} ${skipped.length} part${skipped.length === 1 ? "" : "s"} skipped.` : toast.text}</span>
              {toast.action ? (
                <button type="button" className="mm-btn mm-btn--sm" onClick={toast.action.run}>
                  {toast.action.label}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </AppChromeContext.Provider>
      </AppStateContext.Provider>
    </DocContext.Provider>
  );
}

/** The status line's words for the end of a build (null while parts are still being written). */
function tailText(tail: BuildPhase | null, quiet: boolean, cites: { verified: number; total: number }): string | null {
  const found = cites.total ? `, ${cites.verified} of ${cites.total} quotes found` : "";
  if (tail?.step === "checking") return `Checking the app against the document${found}`;
  if (tail?.step === "adding") {
    const what = tail.gaps ? `Filling ${tail.gaps === 1 ? "1 gap" : `${tail.gaps} gaps`} the first pass left` : "Adding rows the first pass missed";
    return tail.added ? `${what}, ${tail.added} ${tail.added === 1 ? "row" : "rows"} written` : what;
  }
  if (tail?.step === "finishing") return "Final checks";
  if (quiet) return `Checking the app against the document${found}`;
  return null;
}

function BuildStatus({ phase, docName, elapsed, part, parts, citing, waiting, tail }: { phase: Phase; docName: string; elapsed: number; part: number; parts: number; citing: number | null; waiting: boolean; tail?: string | null }) {
  let head: string;
  let rest: React.ReactNode = null;
  let count: React.ReactNode = null;
  let cls = "";
  if (phase.kind === "reading") {
    head = phase.ocr ? `Reading the scan of page ${phase.ocr.page}` : phase.total ? `Reading page ${phase.done} of ${phase.total}` : "Opening the PDF";
    rest = <span className="mm-hide-sm"> of {docName}</span>;
  } else if (phase.kind === "building") {
    head = phase.retry ? "Trying once more" : "Building your app";
    rest = <span className="mm-hide-sm"> from {docName}</span>;
    count = tail ? (
      <span className="mm-status__count mm-status__count--tail" key={tail.split(",")[0]}>
        {tail}
      </span>
    ) : parts ? (
      <span className="mm-status__count">
        Part {Math.max(1, part)} of {parts}
        {citing ? <span className="mm-hide-sm">, citing page {citing}</span> : null}
      </span>
    ) : (
      <span className="mm-status__count">{waiting ? "The model is taking a while, still waiting" : `${Math.round(elapsed)} s`}</span>
    );
  } else if (phase.kind === "error") {
    cls = phase.why === "same" ? " is-done" : " is-error";
    head = phase.why === "same" ? "Already on your desk" : phase.why === "stopped" ? "Stopped" : phase.why === "notext" ? "No text to read" : phase.why === "open" ? "Couldn’t open the PDF" : phase.why === "limit" ? "Live building is paused for you" : "The app couldn’t be built";
    rest = <span className="mm-hide-sm"> {docName}</span>;
  } else {
    cls = " is-done";
    head = "Your app is ready";
  }
  return (
    <div className={`mm-status${cls}${tail && phase.kind === "building" ? " has-tail" : ""}`} role="status" aria-live="polite">
      <span className="mm-status__beat" aria-hidden="true" />
      <span className="mm-status__text">
        <strong>{head}</strong>
        {rest}
      </span>
      {count}
    </div>
  );
}

function ErrorNote({ phase, onRetry, onHome, canRetry, onOpenSaved }: { phase: Extract<Phase, { kind: "error" }>; onRetry: () => void; onHome: () => void; canRetry: boolean; onOpenSaved?: () => void }) {
  if (phase.why === "same")
    return (
      <div className="mm-app-note mm-stage__note" role="status">
        <h2 className="mm-h3">
          <Icon name="check" />
          This PDF is already on your desk
        </h2>
        <p>{phase.message}</p>
        <div className="mm-row">
          {onOpenSaved ? (
            <button type="button" className="mm-btn mm-btn--primary" onClick={onOpenSaved}>
              Open your saved app
            </button>
          ) : null}
          <button type="button" className="mm-btn mm-btn--quiet" onClick={onRetry}>
            Build a new app anyway
          </button>
        </div>
      </div>
    );
  const title =
    phase.why === "notext"
      ? "This PDF has no text to read"
      : phase.why === "open"
        ? "Couldn’t open that PDF"
        : phase.why === "stopped"
          ? "You stopped the build"
          : phase.why === "limit"
            ? "Live building has a limit on this demo"
            : "The app couldn’t be built";
  return (
    <div className={`mm-app-note${phase.why === "stopped" ? "" : " is-error"} mm-stage__note`} role="alert">
      <h2 className="mm-h3">
        <Icon name={phase.why === "stopped" ? "info" : "warn"} />
        {title}
      </h2>
      <p>{phase.why === "build" ? `${phase.message} Your PDF is fine and nothing was saved.` : phase.message}</p>
      <div className="mm-row">
        {canRetry ? (
          <button type="button" className="mm-btn mm-btn--ink" onClick={onRetry}>
            {phase.why === "stopped" ? "Build it again" : "Try again"}
          </button>
        ) : null}
        <button type="button" className={`mm-btn ${canRetry ? "mm-btn--quiet" : "mm-btn--primary"}`} onClick={onHome}>
          {phase.why === "limit" ? "Open a ready-made app" : "Choose another PDF"}
        </button>
      </div>
    </div>
  );
}

/**
 * "31 of 32 quotes found" with one segment per citation: word for word, close match, not found.
 * The tick only shows when at least 80% were found; the colour follows the level.
 */
function Trust({ verified, close, weak }: { verified: number; close: number; weak: number }) {
  const total = verified + weak;
  if (!total) return null;
  const share = verified / total;
  const level = share >= 0.9 ? "high" : share >= 0.8 ? "good" : share >= 0.5 ? "low" : "poor";
  const n = Math.min(total, 48);
  const bad = weak ? Math.max(1, Math.round((weak / total) * n)) : 0;
  const near = close ? Math.min(n - bad, Math.max(1, Math.round((close / total) * n))) : 0;
  const exact = verified - close;
  return (
    <div className={`mm-trust mm-trust--${level}`}>
      <div className="mm-trust__line">
        <Icon name={share >= 0.8 ? "check" : "warn"} className={`mm-icon--sm${share >= 0.8 ? " mm-icon--verified" : ""}`} />
        {`${verified} of ${total} quotes found`}
      </div>
      <div className="mm-trust__meter" aria-hidden="true">
        {Array.from({ length: n }, (_, i) => (
          <span key={i} className={i >= n - bad ? "is-unverified" : i >= n - bad - near ? "is-close" : undefined} />
        ))}
      </div>
      <p>
        {close ? `${exact} word for word, ${close} close ${close === 1 ? "match" : "matches"}. ` : ""}
        {weak
          ? share >= 0.8
            ? `The ${weak === 1 ? "one item" : `${weak} items`} the document doesn’t back ${weak === 1 ? "is" : "are"} greyed out.`
            : `Many quotes aren’t in the document. Check items against their page before relying on them.`
          : "Every item links to its page, and every quote is on it."}
      </p>
    </div>
  );
}

function SkeletonApp({ reading, note }: { reading?: boolean; note?: string }) {
  return (
    <article className="mm-app mm-app--skel" aria-busy="true" aria-label={note ?? (reading ? "Reading the PDF" : "Building your app")}>
      <header className="mm-app__head">
        <span className="mm-skel" style={{ width: 120 }} />
        <span className="mm-skel mm-skel--title" style={{ width: "62%", height: 34 }} />
      </header>
      <section className="mm-section">
        {note ? <span className="mm-streamline">{note}</span> : reading ? <span className="mm-streamline">Reading the pages. Only their text is sent to build the app.</span> : <span className="mm-streamline">Waiting for the first part</span>}
        <span className="mm-skel mm-skel--title" />
        <div>
          <span className="mm-skel" style={{ width: "86%" }} />
          <span className="mm-skel" style={{ width: "64%" }} />
        </div>
        <span className="mm-skel mm-skel--block" />
      </section>
    </article>
  );
}
