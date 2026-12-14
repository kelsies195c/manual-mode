"use client";
// Home. First visit: the promise, the drop zone and the sample documents (covers rendered from each
// PDF's first page). With saved documents it opens on the desk: "Next up" across them, each
// document's progress and next step, "Your details", then a smaller drop zone and the samples.

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { deleteApp, listFull, loadApp, patchState, type SavedApp } from "@/lib/store";
import { deskCalendar, loadDeskTicks, nextUp, saveDeskTick, summarize, type DeskItem } from "@/lib/desk";
import { downloadIcs, fmtDate } from "@/lib/deadline";
import { plainTitle } from "@/lib/format";
import { openPdf, renderCover } from "@/lib/pdf";
import { fetchPrebuilt, fetchStatus, type ServerStatus } from "@/lib/prebuilt";
import { PHONE, useMedia } from "@/lib/use-media";
import { Icon } from "./Icon";
import type { OpenAt, WorkSource } from "./Workspace";
import { DocCard, NextUp, ProfileCard } from "./Desk";

interface Sample {
  file: string;
  title: string;
  kind: string;
  blurb: string;
  moment?: string;
  becomes?: string[];
  /** licence or attribution line the source asks for */
  credit?: string;
  /** file in public/prebuilt/: the app Manual Mode built earlier from this sample */
  prebuilt?: string;
}

const MAX_BYTES = 40 * 1024 * 1024;
/** A PDF up to this many times the page limit is read, then built from its first pages (or one language). */
const MAX_PAGES_READ = 5;
const NO_KEY_NOTE = "Live building needs a model key — see the README. The samples below open as ready-made apps.";
// Kept for the session: going back home doesn't fetch or render the covers again.
const sampleBytes = new Map<string, Promise<ArrayBuffer | null>>();
const coverCache = new Map<string, { url: string | null; pages: number }>();

const minutes = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 60 ? `${m} minute${m === 1 ? "" : "s"}` : `${Math.round(m / 60)} hour${Math.round(m / 60) === 1 ? "" : "s"}`;
};

/** What is left of the public demo's live builds, in words; null when this server has no limits. */
function quota(st: ServerStatus | null): { out: boolean; text: string } | null {
  const left = st?.left;
  if (!st?.live || !left) return null;
  if (!left.day) return { out: true, text: `Today’s ${left.dayCap} live builds on this demo are used up; they start again at midnight UTC, in ${minutes(left.dayResetsAt - Date.now())}. The ready-made apps below still open and work.` };
  if (!left.you) return { out: true, text: `You’ve built ${left.youCap} app${left.youCap === 1 ? "" : "s"} this hour, the most this demo allows. More in ${minutes((left.youResetsAt ?? Date.now()) - Date.now())}; the ready-made apps below still open and work.` };
  const size = st.limits ? ` PDFs up to ${st.limits.maxPdfMb} MB; a longer one is built from its first ${st.limits.maxPages} pages. Scanned pages are read too.` : "";
  return { out: false, text: `Live building is on: ${left.day} of ${left.dayCap} builds left today, ${left.you} of ${left.youCap} for you this hour.${size}` };
}

const fetchSample = (file: string) => {
  if (!sampleBytes.has(file))
    sampleBytes.set(
      file,
      fetch(`/samples/${file}`).then(
        (r) => (r.ok ? r.arrayBuffer() : null),
        () => null,
      ),
    );
  return sampleBytes.get(file) as Promise<ArrayBuffer | null>;
};

export function Home({ onOpen }: { onOpen: (s: WorkSource, at?: OpenAt) => void }) {
  const [samples, setSamples] = useState<Sample[] | null>(null);
  const [covers, setCovers] = useState<Record<string, { url: string | null; pages: number }>>(() => Object.fromEntries(coverCache));
  const [apps, setApps] = useState<SavedApp[] | null>(null);
  const [ticks, setTicks] = useState<Set<string>>(() => loadDeskTicks());
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState<{ title: string; text: string } | null>(null);
  const [focus, setFocus] = useState("");
  const [opening, setOpening] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // Does the server have a model key, and what is left of the demo's limits? null until known:
  // live-only actions wait for the answer.
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const live = status ? status.live : null;
  const left = quota(status);
  const input = useRef<HTMLInputElement>(null);
  const phone = useMedia(PHONE);

  useEffect(() => {
    let alive = true;
    fetch("/samples/manifest.json")
      .then((r) => (r.ok ? r.json() : { samples: [] }))
      .then((m: { samples: Sample[] }) => {
        if (!alive) return;
        const list = m.samples ?? [];
        setSamples(list);
        // Covers come from each PDF's first page, one at a time.
        void (async () => {
          for (const s of list) {
            if (coverCache.has(s.file)) continue;
            const bytes = await fetchSample(s.file);
            if (!bytes || !alive) continue;
            const c = await renderCover(bytes, 240).catch(() => ({ url: null, pages: 0 }));
            coverCache.set(s.file, c);
            if (alive) setCovers((prev) => ({ ...prev, [s.file]: c }));
          }
        })();
      })
      .catch(() => alive && setSamples([]));
    void fetchStatus().then((st) => alive && setStatus(st));
    listFull()
      .then((a) => alive && setApps(a.map((x) => ({ ...x, title: plainTitle(x.title) }))))
      .catch(() => alive && setApps([]));
    return () => {
      alive = false;
    };
  }, []);

  const openFile = async (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf")) return setError({ title: "That isn’t a PDF", text: "Manual Mode reads PDF files (text or scanned). Choose a .pdf file." });
    const maxMb = status?.limits?.maxPdfMb ?? MAX_BYTES / 1024 / 1024;
    if (f.size > maxMb * 1024 * 1024) return setError({ title: "That PDF is too big", text: `It’s over ${maxMb} MB. Try the chapter you need, or a smaller export.` });
    if (live === false) return setError({ title: "Building a new app needs a model key", text: "This server has no model key, so a new PDF can’t be built here. Open a ready-made sample app below, or add a key (see the README)." });
    const bytes = await f.arrayBuffer();
    const maxPages = status?.limits?.maxPages;
    if (maxPages) {
      const pages = await openPdf(bytes)
        .then((p) => {
          const n = p.numPages;
          void p.destroy();
          return n;
        })
        .catch(() => 0);
      // A longer PDF is built from its first pages (or its English part); only a book-length one is refused.
      if (pages > maxPages * MAX_PAGES_READ) return setError({ title: "That PDF is too long for this demo", text: `It has ${pages} pages; live building here reads up to ${maxPages * MAX_PAGES_READ} and builds from ${maxPages}. Try the chapter you need, or open a ready-made app below.` });
    }
    if (left?.out) return setError({ title: "Live building has a limit on this demo", text: left.text });
    onOpen({ kind: "new", name: f.name, bytes, request: focus.trim() || undefined, maxPages });
  };

  const openSample = async (s: Sample) => {
    setError(null);
    setOpening(s.file);
    const bytes = await fetchSample(s.file);
    setOpening(null);
    if (!bytes) return setError({ title: "Couldn’t load that sample", text: "Check that the dev server is running, then try again." });
    onOpen({ kind: "new", name: s.file, bytes: bytes.slice(0), request: focus.trim() || undefined });
  };

  // The ready-made app: no model call, the PDF is only read to check quotes and show pages.
  const openPrebuilt = async (s: Sample) => {
    if (!s.prebuilt) return;
    setError(null);
    setOpening(s.file);
    const [bytes, prebuilt] = await Promise.all([fetchSample(s.file), fetchPrebuilt(s.prebuilt)]);
    setOpening(null);
    if (!bytes || !prebuilt) return setError({ title: "Couldn’t load that sample", text: "Check that the dev server is running, then try again." });
    // Already on the desk (opened and answered before): open that one, with its answers, not a second copy.
    const mine = apps?.find((a) => a.docName === s.file && plainTitle(a.title) === plainTitle(prebuilt.title));
    if (mine) return onOpen({ kind: "saved", app: mine });
    onOpen({ kind: "prebuilt", name: s.file, bytes: bytes.slice(0), prebuilt });
  };
  const canBuild = live === true && !left?.out;
  const primary = (s: Sample) => (s.prebuilt ? openPrebuilt(s) : openSample(s));

  const openSaved = async (id: string, at?: OpenAt) => {
    const app = await loadApp(id);
    if (app) onOpen({ kind: "saved", app }, at);
  };

  const removeSaved = async (a: SavedApp) => {
    if (!confirm(`Delete “${a.title}” from your desk? Its answers and ticks go with it.`)) return;
    await deleteApp(a.id);
    setApps((prev) => prev?.filter((x) => x.id !== a.id) ?? null);
  };

  // The desk: each document's progress, and the merged to-do list.
  const sums = useMemo(() => (apps ?? []).map((app) => ({ app, sum: summarize(app, ticks) })), [apps, ticks]);
  const up = useMemo(() => nextUp(sums), [sums]);
  const cal = useMemo(() => deskCalendar(sums), [sums]);
  const tick = useCallback(async (it: DeskItem) => {
    if (!it.tick) return;
    if ("desk" in it.tick) {
      saveDeskTick(it.id, true);
      setTicks(loadDeskTicks());
      return;
    }
    const next = await patchState(it.appId, it.tick.state);
    if (next) setApps((prev) => (prev ? [next, ...prev.filter((x) => x.id !== next.id)] : prev));
  }, []);
  const soonest = up.items.find((i) => i.due)?.due;
  const openCount = up.items.length + [...up.more.values()].reduce((a, b) => a + b, 0);

  const dragProps = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      if (!drag) setDrag(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (e.currentTarget === e.target || !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDrag(false);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setDrag(false);
      void openFile(e.dataTransfer.files?.[0]);
    },
  };

  const fileInput = <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => void openFile(e.target.files?.[0])} />;
  // Optional: what the person needs right now, so the app leads with it.
  const focusField = asking ? (
    <label className="mm-drop__focus">
      <span className="mm-meta">What do you need from it?</span>
      <input className="mm-input" value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="e.g. the descale light is blinking" autoComplete="off" autoFocus />
    </label>
  ) : (
    <button type="button" className="mm-linkbtn mm-drop__ask" onClick={() => setAsking(true)}>
      <Icon name="plus" className="mm-icon--sm" />
      Say what you need first
    </button>
  );
  const hasDesk = !!apps?.length;
  // Two saves of the same app get told apart: the older ones are numbered by when they were made.
  const copyNo = new Map<string, number>();
  if (apps) {
    const seen = new Map<string, number>();
    for (const a of [...apps].sort((x, y) => x.updatedAt - y.updatedAt)) {
      const k = `${a.title}|${a.docName}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
      copyNo.set(a.id, seen.get(k) as number);
    }
    for (const a of apps) if (apps.filter((b) => b.title === a.title && b.docName === a.docName).length < 2) copyNo.delete(a.id);
  }

  const samplesGrid = (
    <div className="mm-samples">
      {(samples ?? []).map((s) => (
        <div key={s.file} className="mm-sample mm-sample--card" aria-busy={opening === s.file}>
          <button type="button" className="mm-sample__open" onClick={() => void primary(s)} aria-label={s.prebuilt ? `Open the ready-made app: ${s.title}` : `Build the app: ${s.title}`}>
            <span className="mm-sample__cover">{covers[s.file]?.url ? <img src={covers[s.file].url as string} alt={`${s.title} cover`} /> : null}</span>
          </button>
          <span className="mm-sample__body">
            <span className="mm-sample__title">{s.title}</span>
            <span className="mm-sample__moment">
              {s.moment ?? s.blurb}
              {covers[s.file]?.pages ? ` ${covers[s.file].pages} pages.` : ""}
            </span>
            {s.becomes?.length ? (
              <ul className="mm-sample__becomes">
                {s.becomes.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            ) : null}
            {s.credit ? <span className="mm-sample__credit">{s.credit}</span> : null}
            {s.prebuilt ? (
              <span className="mm-sample__actions">
                <button type="button" className="mm-btn mm-btn--primary mm-btn--sm" onClick={() => void openPrebuilt(s)} disabled={opening === s.file}>
                  {opening === s.file ? "Opening…" : "Open the ready-made app"}
                </button>
                {canBuild ? (
                  <button type="button" className="mm-linkbtn mm-sample__live" onClick={() => void openSample(s)} disabled={opening === s.file}>
                    Build it live
                  </button>
                ) : null}
              </span>
            ) : (
              <button type="button" className="mm-linkbtn mm-sample__cta" onClick={() => void openSample(s)}>
                {opening === s.file ? "Opening…" : "Build this app"}
              </button>
            )}
          </span>
        </div>
      ))}
      {samples && !samples.length ? <p className="mm-meta">No samples found.</p> : null}
    </div>
  );

  const samplesRail = (
    <div className="mm-rail">
      {(samples ?? []).map((s) => (
        <div key={s.file} className="mm-rail__cell">
          <button type="button" className="mm-rail__item" onClick={() => void primary(s)} aria-busy={opening === s.file} aria-label={s.prebuilt ? `Open the ready-made app: ${s.title}` : `Build the app: ${s.title}`}>
            <span className="mm-sample__cover">{covers[s.file]?.url ? <img src={covers[s.file].url as string} alt="" /> : null}</span>
            <span className="mm-label">{s.kind}</span>
            <span className="mm-meta">{(s.becomes ?? []).slice(0, 2).join(", ")}</span>
            {s.prebuilt ? <span className="mm-rail__cta">Open the ready-made app</span> : null}
          </button>
          {s.prebuilt && canBuild ? (
            <button type="button" className="mm-linkbtn mm-rail__live" onClick={() => void openSample(s)}>
              Build it live
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );

  if (hasDesk && apps)
    return (
      <div className="mm-homepage" {...dragProps}>
        <header className="mm-bar mm-bar--bare">
          <span className="mm-wordmark">
            <span className="mm-mark" aria-hidden="true" />
            Manual Mode
          </span>
          <span className="mm-bar__spacer" />
          <a className="mm-btn mm-btn--quiet mm-btn--sm mm-hide-sm" href="#details">
            <Icon name="user" className="mm-icon--sm" />
            Your details
          </a>
          <button type="button" className="mm-btn mm-btn--primary mm-btn--sm" onClick={() => input.current?.click()}>
            <Icon name="plus" className="mm-icon--sm" />
            <span className="mm-hide-sm">Add a document</span>
            <span className="mm-show-sm">Add</span>
          </button>
        </header>
        <main className="mm-home mm-home--desk">
          <section className="mm-deskhead">
            <p className="mm-deskhead__date">{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
            <h1 className="mm-display mm-deskhead__title">Your desk</h1>
            <p className="mm-deskhead__sum">
              <span>{`${apps.length} ${apps.length === 1 ? "document" : "documents"}`}</span>
              <span>{openCount ? `${openCount} ${openCount === 1 ? "thing" : "things"} to do` : "nothing waiting"}</span>
              {soonest ? <span className="mm-deskhead__due">{`next due ${fmtDate(soonest)}`}</span> : null}
            </p>
          </section>
          <div className="mm-desk">
            <NextUp items={up.items} total={openCount} more={up.more} apps={apps} onOpen={(id, at) => void openSaved(id, at)} onTick={tick} calendar={{ count: cal.count, download: () => downloadIcs("manual-mode-deadlines", cal.ics) }} />
            <aside className="mm-desk__side">
              <ProfileCard />
              <div className={`mm-drop mm-drop--compact mm-desk__drop${drag ? " is-dragover" : ""}${error ? " is-error" : ""}`}>
                <div className="mm-drop__stack" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </div>
                <div className="mm-stack mm-stack--sm">
                  <h2 className="mm-drop__title">{drag ? "Drop to build the app" : error ? error.title : "Add a document"}</h2>
                  {error ? <p className="mm-drop__error">{error.text}</p> : <p className="mm-drop__hint">A manual, a form, a code or a rulebook, as a PDF (scans too). It stays in your browser.</p>}
                  {live === false && !error ? <p className="mm-drop__nokey">{NO_KEY_NOTE}</p> : null}
                  {left && !error ? (
                    <p className={`mm-drop__nokey mm-drop__quota${left.out ? " is-out" : ""}`} role="status">
                      {left.text}
                    </p>
                  ) : null}
                </div>
                <button type="button" className="mm-btn mm-btn--ink" onClick={() => input.current?.click()}>
                  <Icon name="upload" />
                  Choose a PDF
                </button>
                {fileInput}
              </div>
            </aside>
          </div>

          <div className="mm-shelf-head" id="apps">
            <h2 className="mm-h2">Documents</h2>
            <p>Saved on this device, with your answers and ticks. They open instantly, no rebuild.</p>
          </div>
          <div className="mm-docs">
            {sums.map(({ app, sum }) => (
              <DocCard key={app.id} app={app} sum={sum} copy={copyNo.get(app.id)} onOpen={(at) => void openSaved(app.id, at)} onDelete={() => void removeSaved(app)} />
            ))}
          </div>

          <div className="mm-shelf-head">
            <h2 className="mm-h2">Try a sample</h2>
            <p className="mm-hide-sm">Real documents everyone has fought with, as ready-made apps.</p>
          </div>
          {phone ? samplesRail : samplesGrid}
        </main>
      </div>
    );

  return (
    <div className="mm-homepage" {...dragProps}>
      <header className="mm-bar mm-bar--bare">
        <span className="mm-wordmark">
          <span className="mm-mark" aria-hidden="true" />
          Manual Mode
        </span>
        <span className="mm-bar__spacer" />
        <a className="mm-btn mm-btn--quiet mm-btn--sm" href="#details">
          <Icon name="user" className="mm-icon--sm" />
          <span className="mm-hide-sm">Your details</span>
        </a>
      </header>
      <main className="mm-home">
        <section className="mm-hero">
          <div>
            <h1 className="mm-display mm-hero__title">
              Don’t read
              <br /> the paperwork.
              <br /> Answer it.
            </h1>
            <p className="mm-lead mm-hero__lead">Drop in a tax form, a contract, a court form or a rulebook. Manual Mode asks what it needs in plain words, hands back the real PDF filled in, and answers the rules with the page they come from.</p>
            <div className="mm-hero__proof">
              <span className="mm-chip" aria-hidden="true">
                p.&nbsp;13
                <Icon name="check" className="mm-chip__tick" />
              </span>
              <span>Quotes are checked against the PDF. Anything the document doesn’t back is marked.</span>
            </div>
          </div>

          <div className={`mm-drop${drag ? " is-dragover" : ""}${error ? " is-error" : ""}`}>
            <div className="mm-drop__stack" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <h2 className="mm-drop__title">{drag ? "Drop to build the app" : error ? error.title : "Drop a form, contract or rulebook"}</h2>
            {error && !drag ? (
              <p className="mm-drop__error" role="alert">
                <Icon name="warn" />
                {error.text}
              </p>
            ) : (
              <p className="mm-drop__hint">A text or scanned PDF. It stays in your browser; only its text is sent to build the app.</p>
            )}
            {live === false && !error && !drag ? (
              <p className="mm-drop__nokey">
                <Icon name="info" className="mm-icon--sm" />
                {NO_KEY_NOTE}
              </p>
            ) : null}
            {left && !error && !drag ? (
              <p className={`mm-drop__nokey mm-drop__quota${left.out ? " is-out" : ""}`} role="status">
                <Icon name="info" className="mm-icon--sm" />
                {left.text}
              </p>
            ) : null}
            <div className="mm-drop__actions">
              <button type="button" className="mm-btn mm-btn--primary mm-btn--lg" onClick={() => input.current?.click()}>
                <Icon name="upload" />
                {error ? "Choose another PDF" : "Choose a PDF"}
              </button>
              <span className="mm-meta mm-hide-sm">or drag it anywhere on this page</span>
            </div>
            {focusField}
            {fileInput}
          </div>
        </section>

        <div className="mm-shelf-head">
          <h2 className="mm-h2">Try a sample</h2>
          <p>Real paperwork, filled back, and the rules you play by: a tax form, a SaaS contract, a court form and poker night.</p>
        </div>
        {samplesGrid}

        <div className="mm-shelf-head" id="apps">
          <h2 className="mm-h2">Your desk</h2>
          <p>On this device only. Nothing is uploaded.</p>
        </div>
        <div className="mm-desk mm-desk--empty">
          {apps === null ? <div /> : <div className="mm-shelf is-empty">Documents you work on land here, with what is left to do, the next step and any due dates. They reopen instantly, without a rebuild or a model call.</div>}
          <aside className="mm-desk__side">
            <ProfileCard />
          </aside>
        </div>
      </main>
    </div>
  );
}
