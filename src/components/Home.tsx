"use client";
// Home: the drop zone, the sample documents (from /samples/manifest.json) and the "Your apps" shelf.

import { useEffect, useRef, useState, type DragEvent } from "react";
import { deleteApp, listApps, loadApp, type SavedSummary } from "@/lib/store";
import type { WorkSource } from "./Workspace";

interface Sample {
  file: string;
  title: string;
  kind: string;
  blurb: string;
  available?: boolean;
}

const MAX_BYTES = 40 * 1024 * 1024;

export function Home({ onOpen }: { onOpen: (s: WorkSource) => void }) {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [apps, setApps] = useState<SavedSummary[] | null>(null);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focus, setFocus] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    fetch("/samples/manifest.json")
      .then((r) => (r.ok ? r.json() : { samples: [] }))
      .then(async (m: { samples: Sample[] }) => {
        const checked = await Promise.all(
          (m.samples ?? []).map(async (s) => ({ ...s, available: await fetch(`/samples/${s.file}`, { method: "HEAD" }).then((r) => r.ok, () => false) })),
        );
        if (alive) setSamples(checked);
      })
      .catch(() => alive && setSamples([]));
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
    if (f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf")) return setError("That isn’t a PDF. Manual Mode reads PDF files.");
    if (f.size > MAX_BYTES) return setError("That PDF is over 40 MB. Try a smaller file.");
    onOpen({ kind: "new", name: f.name, bytes: await f.arrayBuffer(), request: focus.trim() || undefined });
  };

  const openSample = async (s: Sample) => {
    setError(null);
    const r = await fetch(`/samples/${s.file}`);
    if (!r.ok) return setError("Couldn’t load that sample.");
    onOpen({ kind: "new", name: s.file, bytes: await r.arrayBuffer(), request: focus.trim() || undefined });
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    void openFile(e.dataTransfer.files?.[0]);
  };

  return (
    <div className="mm-home">
      <header className="mm-home__head">
        <span className="mm-brand">Manual Mode</span>
        <h1 className="mm-home__title">Stop reading manuals. Use them.</h1>
        <p className="mm-home__lead">Drop in a manual, a procedure or a rulebook. Manual Mode builds the app that document should have been, and every step cites its page.</p>
      </header>

      <div
        className={`mm-drop${drag ? " is-over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
      >
        <p className="mm-drop__title">Drop a manual, procedure or rulebook</p>
        <p className="mm-drop__hint">Text PDFs only. The file stays in your browser; only its text is sent to the model.</p>
        <button type="button" className="mm-btn" onClick={() => input.current?.click()}>
          Choose a PDF
        </button>
        <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => void openFile(e.target.files?.[0])} />
        <label className="mm-drop__focus">
          <span>What do you need from it? (optional)</span>
          <input className="mm-input" value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="e.g. the descale light is blinking" />
        </label>
      </div>
      {error ? (
        <p className="mm-error" role="alert">
          {error}
        </p>
      ) : null}

      <section className="mm-home__section" aria-labelledby="mm-samples">
        <h2 id="mm-samples">Try a sample</h2>
        <div className="mm-cards">
          {samples.map((s) => (
            <button key={s.file} type="button" className="mm-card" disabled={!s.available} onClick={() => void openSample(s)}>
              <span className="mm-card__kind">{s.kind}</span>
              <strong className="mm-card__title">{s.title}</strong>
              <span className="mm-card__blurb">{s.available ? s.blurb : "Not available yet"}</span>
            </button>
          ))}
          {!samples.length ? <p className="mm-muted">No samples found.</p> : null}
        </div>
      </section>

      <section className="mm-home__section" aria-labelledby="mm-shelf">
        <h2 id="mm-shelf">Your apps</h2>
        {apps === null ? (
          <p className="mm-muted">Loading…</p>
        ) : !apps.length ? (
          <p className="mm-muted">Apps you save show up here and open instantly, without the model.</p>
        ) : (
          <ul className="mm-shelf">
            {apps.map((a) => (
              <li key={a.id} className="mm-shelf__item">
                <button
                  type="button"
                  className="mm-shelf__open"
                  onClick={async () => {
                    const app = await loadApp(a.id);
                    if (app) onOpen({ kind: "saved", app });
                  }}
                >
                  {a.thumb ? <img src={a.thumb} alt="" className="mm-shelf__thumb" /> : <span className="mm-shelf__thumb" />}
                  <span className="mm-shelf__text">
                    <strong>{a.title}</strong>
                    <span>
                      {a.docName} · {a.pages} pages · {new Date(a.updatedAt).toLocaleDateString()}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className="mm-icon-btn"
                  aria-label={`Delete ${a.title}`}
                  onClick={async () => {
                    if (!confirm(`Delete “${a.title}”?`)) return;
                    await deleteApp(a.id);
                    setApps((prev) => prev?.filter((x) => x.id !== a.id) ?? null);
                  }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
