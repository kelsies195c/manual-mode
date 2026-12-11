"use client";
// The build view and the app view: pages column, the streaming app, status line, source drawer,
// "Change it" (incremental edit), Save, and "Ask a chatbot instead".

import { Renderer, type OpenUIError } from "@openuidev/react-lang";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildApp } from "@/lib/build-client";
import { DocContext, useMatcher, type CiteRegistry, type DocContextValue, type SourceRequest } from "@/lib/doc-context";
import { library } from "@/lib/library";
import { adoptSections, sectionTitleAt } from "@/lib/program-text";
import { ingestPdf, openPdf, type DocData } from "@/lib/pdf";
import { newId, saveApp, type SavedApp } from "@/lib/store";
import { makeToolProvider } from "@/lib/tools";
import type { QuoteMatch } from "@/lib/verify";
import { BuildingContext } from "./blocks/Layout";
import { ChatPanel } from "./ChatPanel";
import { PagesColumn } from "./PagesColumn";
import { SourceDrawer } from "./SourceDrawer";

export type WorkSource = { kind: "new"; name: string; bytes: ArrayBuffer; request?: string } | { kind: "saved"; app: SavedApp };

type Phase =
  | { kind: "reading"; done: number; total: number }
  | { kind: "building"; edit: boolean; retry?: string }
  | { kind: "ready" }
  | { kind: "error"; message: string; edit: boolean };

interface Stats {
  firstToken: number | null;
  firstComponent: number | null;
  total: number | null;
  retried: boolean;
  edit: boolean;
}

const appTitle = (program: string) => program.match(/^\s*root\s*=\s*ManualApp\(\s*"((?:[^"\\]|\\.)*)"/m)?.[1] ?? "Untitled app";
const appKind = (program: string) => program.match(/^\s*root\s*=\s*ManualApp\([^\n]*?"(manual|procedure|rulebook|other)"/m)?.[1] ?? "other";

export function Workspace({ source, onHome }: { source: WorkSource; onHome: () => void }) {
  const [doc, setDoc] = useState<DocData | null>(source.kind === "saved" ? source.app.doc : null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const bytes = useRef<ArrayBuffer | null>(source.kind === "new" ? source.bytes : null);
  const [program, setProgram] = useState<string>(source.kind === "saved" ? adoptSections(source.app.program) : "");
  const [phase, setPhase] = useState<Phase>(source.kind === "saved" ? { kind: "ready" } : { kind: "reading", done: 0, total: 0 });
  const [stats, setStats] = useState<Stats>({ firstToken: null, firstComponent: null, total: null, retried: false, edit: false });
  const [startedAt, setStartedAt] = useState<number>(0);
  const [now, setNow] = useState(0);
  const [drawer, setDrawer] = useState<{ page: number; quote?: string; match?: QuoteMatch } | null>(null);
  const [savedId, setSavedId] = useState<string | null>(source.kind === "saved" ? source.app.id : null);
  const [saving, setSaving] = useState<"idle" | "saving" | "saved">(source.kind === "saved" ? "saved" : "idle");
  const [chat, setChat] = useState(false);
  const [pagesOpen, setPagesOpen] = useState(source.kind === "new");
  const [change, setChange] = useState("");
  const [renderErrors, setRenderErrors] = useState<OpenUIError[]>([]);
  const appState = useRef<Record<string, unknown>>(source.kind === "saved" ? source.app.state : {});
  // The Renderer re-seeds its store from initialState whenever the program's $declarations change
  // (an edit can add one), so before an edit it gets the current state, not the state at open.
  const [initialState, setInitialState] = useState<Record<string, unknown> | undefined>(source.kind === "saved" ? source.app.state : undefined);
  const abort = useRef<AbortController | null>(null);
  const firstComponentAt = useRef<number | null>(source.kind === "saved" ? 0 : null);
  const buildStart = useRef(0);

  // ── citations registry (pages column + status counts) ──
  const citeMap = useRef(new Map<string, QuoteMatch>());
  const [citeVersion, setCiteVersion] = useState(0);
  const [activePage, setActivePage] = useState<number | null>(null);
  const bump = useRef(0);
  const cites: CiteRegistry = useMemo(
    () => ({
      add(id, match) {
        citeMap.current.set(id, match);
        if (match.page) setActivePage(match.page);
        if (!bump.current) bump.current = requestAnimationFrame(() => ((bump.current = 0), setCiteVersion((v) => v + 1)));
      },
      remove(id) {
        citeMap.current.delete(id);
        if (!bump.current) bump.current = requestAnimationFrame(() => ((bump.current = 0), setCiteVersion((v) => v + 1)));
      },
    }),
    [],
  );
  const citeStats = useMemo(() => {
    void citeVersion;
    const perPage = new Map<number, number>();
    let verified = 0;
    let weak = 0;
    for (const m of citeMap.current.values()) {
      if (m.page) perPage.set(m.page, (perPage.get(m.page) ?? 0) + 1);
      if (m.status === "verified" || m.status === "moved") verified++;
      else weak++;
    }
    return { perPage, verified, weak, total: verified + weak };
  }, [citeVersion]);

  const matcher = useMatcher(doc);
  const openSource = useCallback((req: SourceRequest) => {
    const page = req.match.page ?? req.match.cited;
    if (page) setDrawer({ page, quote: req.quote, match: req.match });
  }, []);
  const ctx: DocContextValue = useMemo(() => ({ doc, matcher, openSource, cites }), [doc, matcher, openSource, cites]);
  const toolProvider = useMemo(() => makeToolProvider(doc), [doc]);

  // ── build / edit ──
  const run = useCallback(
    async (d: DocData, opts: { base?: string; request?: string }) => {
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
      if (!edit) setProgram("");
      try {
        const r = await buildApp({
          doc: d,
          base: opts.base,
          request: opts.request,
          signal: ctrl.signal,
          onPartial: (p) => setProgram(p),
          onFirstToken: (ms) => setStats((s) => ({ ...s, firstToken: ms })),
          onRetry: (why) => {
            setPhase({ kind: "building", edit, retry: why });
            firstComponentAt.current = edit ? 0 : null;
            if (!edit) setProgram("");
          },
        });
        setProgram(r.program);
        setStats((s) => ({ ...s, total: r.ms, retried: r.retried }));
        if (r.warnings.length) console.info("[manual-mode] program warnings:", r.warnings);
        console.info(`[manual-mode] ${edit ? "edit" : "build"} done in ${Math.round(r.ms)} ms${r.retried ? " (after one retry)" : ""}`);
        setPhase({ kind: "ready" });
        if (!edit) setPagesOpen(false);
        return r.program;
      } catch (err) {
        if (ctrl.signal.aborted) return null;
        const message = err instanceof TypeError ? "Couldn’t reach the server." : (err as Error).message;
        setPhase({ kind: "error", message: /^[a-z]/.test(message) ? `The app didn’t come out right: ${message}.` : message, edit });
        if (edit && opts.base) setProgram(opts.base);
        return null;
      }
    },
    [],
  );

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
      try {
        const t0 = performance.now();
        const { doc: d, pdf: p } = await ingestPdf(source.bytes, source.name, (done, total) => alive && setPhase({ kind: "reading", done, total }));
        if (!alive) return;
        console.info(`[manual-mode] read ${d.pageCount} pages (${d.chars} chars) in ${Math.round(performance.now() - t0)} ms`);
        setDoc(d);
        setPdf(p);
        if (!d.pages.some((pg) => !pg.scanned)) {
          setPhase({ kind: "error", message: "This PDF has no readable text (it looks scanned). Manual Mode reads text PDFs only.", edit: false });
          return;
        }
        void run(d, { request: source.request });
      } catch {
        if (alive) setPhase({ kind: "error", message: "Couldn’t open that PDF. Is it password-protected or damaged?", edit: false });
      }
    })();
    return () => {
      alive = false;
      abort.current?.abort();
    };
  }, [source, run]);

  // Elapsed-time ticker while building.
  const building = phase.kind === "building";
  useEffect(() => {
    if (!building) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 250);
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

  // ── save ──
  const persist = useCallback(
    async (id: string) => {
      if (!doc || !bytes.current || !program) return;
      setSaving("saving");
      const t = Date.now();
      await saveApp({
        id,
        title: appTitle(program),
        docKind: appKind(program),
        docName: doc.name,
        program,
        state: appState.current,
        doc,
        pdf: new Blob([bytes.current], { type: "application/pdf" }),
        createdAt: source.kind === "saved" ? source.app.createdAt : t,
        updatedAt: t,
      });
      setSaving("saved");
    },
    [doc, program, source],
  );
  const onSave = async () => {
    const id = savedId ?? newId();
    setSavedId(id);
    await persist(id);
  };
  // Saved apps keep their state and edits: autosave shortly after a change.
  const autosave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleAutosave = useCallback(() => {
    if (!savedId) return;
    if (autosave.current) clearTimeout(autosave.current);
    autosave.current = setTimeout(() => void persist(savedId), 800);
  }, [savedId, persist]);
  useEffect(() => {
    if (phase.kind === "ready" && savedId && program) scheduleAutosave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [program]);
  const onStateUpdate = useCallback(
    (s: Record<string, unknown>) => {
      appState.current = s;
      scheduleAutosave();
    },
    [scheduleAutosave],
  );

  const onChange = async (e: React.FormEvent) => {
    e.preventDefault();
    const request = change.trim();
    if (!request || !doc || !program || building) return;
    // Tell the model which tab is open, so "add X here" lands in the right place.
    const raw = (appState.current["app:tab"] as { value?: unknown } | undefined)?.value;
    const tab = sectionTitleAt(program, Number(typeof raw === "string" ? JSON.parse(raw || "0") : raw ?? 0) || 0);
    const done = await run(doc, { base: program, request: tab ? `${request} (The user is looking at the "${tab}" tab.)` : request });
    if (done) setChange("");
  };

  const elapsed = startedAt ? Math.max(0, (building ? now : Date.now()) - startedAt) / 1000 : 0;
  const realErrors = renderErrors.filter((e) => e.severity !== "warning");
  const pagesVisible = pagesOpen || phase.kind === "reading" || (building && !(phase.kind === "building" && phase.edit));

  return (
    <DocContext.Provider value={ctx}>
      <div className={`mm-work${pagesVisible ? " has-pages" : ""}${drawer ? " has-drawer" : ""}`}>
        <header className="mm-topbar">
          <button type="button" className="mm-brand mm-brand--link" onClick={onHome}>
            Manual Mode
          </button>
          <span className="mm-topbar__doc" title={doc?.name ?? (source.kind === "new" ? source.name : "")}>
            {doc?.name ?? (source.kind === "new" ? source.name : "")}
            {doc ? <span className="mm-muted"> · {doc.pageCount} pages</span> : null}
          </span>
          <div className="mm-topbar__actions">
            {doc ? (
              <button type="button" className="mm-btn mm-btn--ghost mm-only-ready" aria-pressed={pagesOpen} onClick={() => setPagesOpen((v) => !v)} disabled={building}>
                Pages
              </button>
            ) : null}
            <button type="button" className={`mm-btn mm-btn--ghost${chat ? " is-on" : ""}`} aria-pressed={chat} onClick={() => setChat((v) => !v)} disabled={!doc}>
              {chat ? "Back to the app" : "Ask a chatbot instead"}
            </button>
            <button type="button" className="mm-btn" onClick={() => void onSave()} disabled={phase.kind !== "ready" || !program || saving === "saving"}>
              {saving === "saved" ? "Saved" : saving === "saving" ? "Saving…" : "Save app"}
            </button>
          </div>
        </header>

        <StatusLine phase={phase} elapsed={elapsed} stats={stats} cites={citeStats} retryAction={() => doc && void run(doc, phase.kind === "error" && phase.edit ? { base: program, request: change } : { request: source.kind === "new" ? source.request : undefined })} />

        <div className="mm-work__body">
          {pagesVisible && doc ? <PagesColumn doc={doc} perPage={citeStats.perPage} active={building ? activePage : drawer?.page ?? null} onOpen={(n) => setDrawer({ page: n })} /> : null}
          {pagesVisible && !doc && phase.kind === "reading" ? <div className="mm-pages mm-pages--loading" aria-hidden="true" /> : null}

          <main className="mm-stage">
            <div hidden={chat} className="mm-stage__app">
              {realErrors.length && phase.kind === "ready" ? (
                <p className="mm-warnbar" role="status">
                  Part of this app couldn’t be shown ({realErrors.length} issue{realErrors.length === 1 ? "" : "s"}).
                </p>
              ) : null}
              {program ? (
                <BuildingContext.Provider value={building && !(phase.kind === "building" && phase.edit)}>
                  <div className={`mm-renderer${building ? " is-building" : ""}`}>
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
                </BuildingContext.Provider>
              ) : null}
              {building && !(phase.kind === "building" && phase.edit) ? <Skeleton compact={!!program} /> : null}
              {phase.kind === "reading" ? <Skeleton /> : null}
            </div>
            {chat && doc ? <ChatPanel doc={doc} /> : null}
          </main>
        </div>

        {phase.kind === "ready" || (phase.kind === "building" && phase.edit) || (phase.kind === "error" && phase.edit) ? (
          <form className="mm-change" onSubmit={onChange} hidden={chat}>
            <label className="mm-sr" htmlFor="mm-change">
              Change the app
            </label>
            <input
              id="mm-change"
              className="mm-input"
              value={change}
              onChange={(e) => setChange(e.target.value)}
              placeholder="Change it: “add a checklist for daily cleaning”, “make it for 3 players”"
              disabled={building}
            />
            <button type="submit" className="mm-btn" disabled={building || !change.trim()}>
              {building ? "Changing…" : "Change it"}
            </button>
          </form>
        ) : null}

        {drawer && doc ? <SourceDrawer doc={doc} pdf={pdf} page={drawer.page} quote={drawer.quote} match={drawer.match} onPage={(n) => setDrawer({ page: n })} onClose={() => setDrawer(null)} /> : null}
      </div>
    </DocContext.Provider>
  );
}

function StatusLine({
  phase,
  elapsed,
  stats,
  cites,
  retryAction,
}: {
  phase: Phase;
  elapsed: number;
  stats: Stats;
  cites: { verified: number; weak: number; total: number };
  retryAction: () => void;
}) {
  const s = (ms: number | null) => (ms == null ? "" : `${(ms / 1000).toFixed(1)} s`);
  let text: React.ReactNode;
  if (phase.kind === "reading") text = phase.total ? `Reading page ${phase.done} of ${phase.total}…` : "Opening the PDF…";
  else if (phase.kind === "building") {
    const what = phase.edit ? "Changing your app" : "Building your app";
    const wait = stats.firstToken == null && elapsed > 12 ? " · the model is taking a while, still waiting" : "";
    text = (
      <>
        {phase.retry ? <span className="mm-status__retry">That didn’t come out right ({phase.retry}). Trying once more… </span> : null}
        {what}… <span className="mm-status__num">{elapsed.toFixed(0)} s</span>
        {cites.total ? ` · ${cites.total} citations so far` : ""}
        {wait}
      </>
    );
  } else if (phase.kind === "ready")
    text = (
      <>
        {stats.total != null
          ? stats.edit
            ? `Changed in ${s(stats.total)}, state kept · `
            : `Built in ${s(stats.total)}${stats.firstComponent != null ? ` · first part after ${s(stats.firstComponent)}` : ""}${stats.retried ? " (after one retry)" : ""} · `
          : "Opened without the model · "}
        <span className={cites.weak ? "mm-status__weak" : "mm-status__ok"}>
          {cites.total} citations, {cites.verified} verified{cites.weak ? `, ${cites.weak} not found in document` : ""}
        </span>
      </>
    );
  else
    text = (
      <>
        <span className="mm-status__error">{phase.message}</span>{" "}
        <button type="button" className="mm-btn mm-btn--ghost" onClick={retryAction}>
          Try again
        </button>
      </>
    );
  return (
    <div className={`mm-status mm-status--${phase.kind}`} role="status" aria-live="polite">
      {phase.kind === "building" || phase.kind === "reading" ? <span className="mm-status__pulse" aria-hidden="true" /> : null}
      <span>{text}</span>
    </div>
  );
}

function Skeleton({ compact }: { compact?: boolean }) {
  return (
    <div className={`mm-skeleton${compact ? " mm-skeleton--compact" : ""}`} aria-hidden="true">
      {!compact ? <div className="mm-skeleton__title" /> : null}
      <div className="mm-skeleton__block" />
      <div className="mm-skeleton__block mm-skeleton__block--short" />
    </div>
  );
}
