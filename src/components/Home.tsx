"use client";
// Home: the promise, the drop zone, the sample documents (covers rendered from each PDF's
// first page) and the "Your apps" shelf. On a phone with saved apps, the shelf comes first.

import { useEffect, useRef, useState, type DragEvent } from "react";
import { deleteApp, listApps, loadApp, type SavedSummary } from "@/lib/store";
import { renderCover } from "@/lib/pdf";
import { fetchLive, fetchPrebuilt } from "@/lib/prebuilt";
import { PHONE, useMedia } from "@/lib/use-media";
import { Icon } from "./Icon";
import type { WorkSource } from "./Workspace";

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
const NO_KEY_NOTE = "Live building needs a model key — see the README. The samples below open as ready-made apps.";
// Kept for the session: going back home doesn't fetch or render the covers again.
const sampleBytes = new Map<string, Promise<ArrayBuffer | null>>();
const coverCache = new Map<string, { url: string | null; pages: number }>();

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

function when(t: number) {
  const d = new Date(t);
  const today = new Date();
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
  if (days === 0) return `Today, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export function Home({ onOpen }: { onOpen: (s: WorkSource) => void }) {
  const [samples, setSamples] = useState<Sample[] | null>(null);
  const [covers, setCovers] = useState<Record<string, { url: string | null; pages: number }>>(() => Object.fromEntries(coverCache));
  const [apps, setApps] = useState<SavedSummary[] | null>(null);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState<{ title: string; text: string } | null>(null);
  const [focus, setFocus] = useState("");
  const [opening, setOpening] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // Does the server have a model key? null until known: live-only actions wait for the answer.
  const [live, setLive] = useState<boolean | null>(null);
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
    void fetchLive().then((l) => alive && setLive(l));
    listApps()
      .then((a) => alive && setApps(a))
      .catch(() => alive && setApps([]));
    return () => {
      alive = false;
    };
  }, []);

  const openFile = async (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf")) return setError({ title: "That isn’t a PDF", text: "Manual Mode reads PDF files with selectable text. Choose a .pdf file." });
    if (f.size > MAX_BYTES) return setError({ title: "That PDF is too big", text: "It’s over 40 MB. Try the chapter you need, or a smaller export." });
    if (live === false) return setError({ title: "Building a new app needs a model key", text: "This server has no model key, so a new PDF can’t be built here. Open a ready-made sample app below, or add a key (see the README)." });
    onOpen({ kind: "new", name: f.name, bytes: await f.arrayBuffer(), request: focus.trim() || undefined });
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
    onOpen({ kind: "prebuilt", name: s.file, bytes: bytes.slice(0), prebuilt });
  };
  const canBuild = live === true;
  const primary = (s: Sample) => (s.prebuilt ? openPrebuilt(s) : openSample(s));

  const openSaved = async (a: SavedSummary) => {
    const app = await loadApp(a.id);
    if (app) onOpen({ kind: "saved", app });
  };

  const removeSaved = async (a: SavedSummary) => {
    if (!confirm(`Delete “${a.title}” from Your apps?`)) return;
    await deleteApp(a.id);
    setApps((prev) => prev?.filter((x) => x.id !== a.id) ?? null);
  };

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
  const shelfFirst = phone && !!apps?.length;
  // Two saves of the same app get told apart: the older ones are numbered by when they were made.
  const copyNo = new Map<string, number>();
  if (apps) {
    const seen = new Map<string, number>();
    for (const a of [...apps].sort((x, y) => x.updatedAt - y.updatedAt)) {
      const k = `${a.title}|${a.docName}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
      copyNo.set(a.id, seen.get(k) as number);
    }
    for (const a of apps) if ([...apps].filter((b) => b.title === a.title && b.docName === a.docName).length < 2) copyNo.delete(a.id);
  }

  const shelf =
    apps === null ? null : !apps.length ? (
      <div className="mm-shelf is-empty">Apps you save show up here and open instantly, without a rebuild or a model call.</div>
    ) : (
      <ul className="mm-shelf">
        {apps.map((a) => (
          <li key={a.id} className="mm-shelf__row">
            <button type="button" className="mm-shelf__item" onClick={() => void openSaved(a)}>
              <span className="mm-shelf__thumb">{a.thumb ? <img src={a.thumb} alt="" /> : null}</span>
              <span className="mm-shelf__who">
                <span className="mm-shelf__name">
                  {a.title}
                  {copyNo.has(a.id) ? <span className="mm-shelf__copy">{` (${copyNo.get(a.id)})`}</span> : null}
                </span>
                <span className="mm-meta">{a.docName}</span>
              </span>
              <span className="mm-shelf__parts">{a.parts?.length ? a.parts.join(", ") : `${a.pages} pages`}</span>
              <span className="mm-shelf__trust">
                {a.trust?.total ? (
                  <>
                    <Icon name={a.trust.found / a.trust.total >= 0.8 ? "check" : "warn"} className={`mm-icon--sm${a.trust.found / a.trust.total >= 0.8 ? " mm-icon--verified" : " mm-icon--low"}`} />
                    <span>{`${a.trust.found} of ${a.trust.total} quotes found`}</span>
                  </>
                ) : null}
              </span>
              <span className="mm-shelf__when">{phone ? <Icon name="right" /> : when(a.updatedAt)}</span>
            </button>
            <button type="button" className="mm-btn mm-btn--quiet mm-btn--icon mm-btn--sm mm-shelf__del" aria-label={`Delete ${a.title}`} onClick={() => void removeSaved(a)}>
              <Icon name="x" className="mm-icon--sm" />
            </button>
          </li>
        ))}
      </ul>
    );

  if (shelfFirst)
    return (
      <div className="mm-homepage" {...dragProps}>
        <header className="mm-bar mm-bar--bare">
          <span className="mm-wordmark">
            <span className="mm-mark" aria-hidden="true" />
            Manual Mode
          </span>
          <span className="mm-bar__spacer" />
          <button type="button" className="mm-btn mm-btn--primary mm-btn--sm" onClick={() => input.current?.click()}>
            <Icon name="plus" className="mm-icon--sm" />
            New app
          </button>
        </header>
        <main className="mm-home mm-home--phone">
          <h1 className="mm-h1">Your apps</h1>
          {shelf}
          <div className={`mm-drop mm-drop--compact${drag ? " is-dragover" : ""}${error ? " is-error" : ""}`}>
            <div className="mm-drop__stack" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div className="mm-stack mm-stack--sm">
              <h2 className="mm-drop__title">{error ? error.title : "Turn another PDF into an app"}</h2>
              {error ? <p className="mm-drop__error">{error.text}</p> : <p className="mm-drop__hint">A manual, a form, a code or a rulebook, as a text PDF.</p>}
              {live === false && !error ? <p className="mm-drop__nokey">{NO_KEY_NOTE}</p> : null}
            </div>
            <button type="button" className="mm-btn mm-btn--ink mm-btn--lg" onClick={() => input.current?.click()}>
              <Icon name="upload" />
              Choose a PDF
            </button>
            {fileInput}
          </div>
          <div className="mm-shelf-head">
            <h2 className="mm-h2">Try a sample</h2>
          </div>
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
        {apps?.length ? (
          <a className="mm-btn mm-btn--quiet mm-btn--sm" href="#apps">
            Your apps <span className="mm-num mm-muted">{apps.length}</span>
          </a>
        ) : null}
      </header>
      <main className="mm-home">
        <section className="mm-hero">
          <div>
            <h1 className="mm-display mm-hero__title">
              Stop reading
              <br /> manuals.
              <br /> Use them.
            </h1>
            <p className="mm-lead mm-hero__lead">Drop in a manual, a tax form, a code you are tested on or a rulebook. Manual Mode builds the app that document should have been, and every step links back to the page it came from.</p>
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
            <h2 className="mm-drop__title">{drag ? "Drop to build the app" : error ? error.title : "Drop a manual, form or rulebook"}</h2>
            {error && !drag ? (
              <p className="mm-drop__error" role="alert">
                <Icon name="warn" />
                {error.text}
              </p>
            ) : (
              <p className="mm-drop__hint">PDF with selectable text. It stays in your browser; only the text is sent to build the app.</p>
            )}
            {live === false && !error && !drag ? (
              <p className="mm-drop__nokey">
                <Icon name="info" className="mm-icon--sm" />
                {NO_KEY_NOTE}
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

        <div className="mm-shelf-head" id="apps">
          <h2 className="mm-h2">Your apps</h2>
          <p>Saved on this device. They open instantly, no rebuild.</p>
        </div>
        {shelf}
      </main>
    </div>
  );
}
