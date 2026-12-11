"use client";
// App shell blocks: ManualApp (title + tabbed sections), Section, Callout, DocReader, DocSearch.

import { createContext, useContext, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useStateField } from "@openuidev/react-lang";
import { useDoc } from "@/lib/doc-context";
import { usePersisted } from "@/lib/persist";
import { text } from "@/lib/sub";
import { Cite, useWeak } from "./Cite";

/** True while the model is still writing the app: sections are stacked so each part appears as it streams. */
export const BuildingContext = createContext(false);

const KIND_LABEL: Record<string, string> = {
  manual: "Manual",
  procedure: "Procedure",
  rulebook: "Rulebook",
  other: "Document",
};

export function ManualAppView({
  title,
  subtitle,
  docKind,
  sections,
  renderSection,
}: {
  title: string;
  subtitle: string;
  docKind: string;
  sections: { title: string; node: unknown }[];
  renderSection: (node: unknown) => ReactNode;
}) {
  const building = useContext(BuildingContext);
  const [tab, setTab] = usePersisted<number>("app:tab", undefined, 0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const active = Math.min(tab, Math.max(0, sections.length - 1));
  const onKey = (e: KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = (active + d + sections.length) % sections.length;
    setTab(next);
    tabs.current[next]?.focus();
  };
  const stacked = building || sections.length < 2;
  return (
    <article className="mm-app" data-kind={docKind}>
      <header className="mm-app__head">
        <span className="mm-app__kind">{KIND_LABEL[docKind] ?? "Document"}</span>
        <h1 className="mm-app__title">{title}</h1>
        {subtitle ? <p className="mm-app__subtitle">{subtitle}</p> : null}
      </header>
      {!stacked ? (
        <div className="mm-tabs" role="tablist" aria-label="Sections" onKeyDown={onKey}>
          {sections.map((s, i) => (
            <button
              key={i}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              role="tab"
              id={`mm-tab-${i}`}
              aria-selected={i === active}
              aria-controls={`mm-panel-${i}`}
              tabIndex={i === active ? 0 : -1}
              className="mm-tabs__tab"
              onClick={() => setTab(i)}
            >
              {s.title || `Part ${i + 1}`}
            </button>
          ))}
        </div>
      ) : null}
      <div className="mm-app__body">
        {stacked
          ? sections.map((s, i) => (
              <div key={i} className="mm-app__part">
                {renderSection(s.node)}
              </div>
            ))
          : sections.map((s, i) => (
              <div key={i} role="tabpanel" id={`mm-panel-${i}`} aria-labelledby={`mm-tab-${i}`} hidden={i !== active} className="mm-app__part">
                {renderSection(s.node)}
              </div>
            ))}
      </div>
    </article>
  );
}

export function SectionView({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <section className="mm-section">
      {title ? <h2 className="mm-section__title">{title}</h2> : null}
      {intro ? <p className="mm-section__intro">{intro}</p> : null}
      <div className="mm-section__body">{children}</div>
    </section>
  );
}

export function CalloutView({ kind, title, body, page, quote }: { kind: string; title: string; body?: string; page?: number; quote?: string }) {
  const weak = useWeak(page, quote);
  const k = ["warning", "tip", "note"].includes(kind) ? kind : "note";
  return (
    <aside className={`mm-callout mm-callout--${k}${weak ? " is-weak" : ""}`} role={k === "warning" ? "alert" : "note"}>
      <div className="mm-callout__head">
        <span className="mm-callout__kind">{k === "warning" ? "Warning" : k === "tip" ? "Tip" : "Note"}</span>
        <strong className="mm-callout__title">{title}</strong>
        <Cite page={page} quote={quote} />
      </div>
      {body ? <p className="mm-callout__body">{body}</p> : null}
    </aside>
  );
}

export function TextView({ content, tone }: { content: string; tone?: string }) {
  return <p className={`mm-text mm-text--${tone ?? "body"}`}>{content}</p>;
}

/** Reads the extracted document page by page: the honest fallback for documents that aren't manuals. */
export function DocReaderView({ title }: { title: string }) {
  const { doc } = useDoc();
  const [n, setN] = usePersisted<number>("reader:page", undefined, 1);
  if (!doc) return null;
  const page = doc.pages.find((p) => p.n === n) ?? doc.pages[0];
  if (!page) return null;
  return (
    <div className="mm-reader">
      <div className="mm-reader__bar">
        <strong>{title}</strong>
        <div className="mm-reader__nav">
          <button type="button" className="mm-btn mm-btn--ghost" disabled={page.n <= 1} onClick={() => setN(page.n - 1)}>
            Previous
          </button>
          <span aria-live="polite">
            Page {page.n} of {doc.pageCount}
          </span>
          <button type="button" className="mm-btn mm-btn--ghost" disabled={page.n >= doc.pageCount} onClick={() => setN(page.n + 1)}>
            Next
          </button>
        </div>
      </div>
      {page.scanned ? <p className="mm-scanned">Scanned page: its text is not readable here.</p> : <div className="mm-reader__text">{page.text}</div>}
    </div>
  );
}

interface Hit {
  page: number;
  snippet: string;
}

/** Search box + results, wired to the search_doc Query through a $binding. */
export function DocSearchView({ title, query, results }: { title: string; query: unknown; results: unknown }) {
  const field = useStateField("search:q", query);
  const [draft, setDraft] = useState<string>(text(field.value));
  const hits: Hit[] = Array.isArray(results) ? (results as Hit[]).filter((h) => h && typeof h.page === "number") : [];
  return (
    <div className="mm-search">
      <form
        className="mm-search__form"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          field.setValue(draft);
        }}
      >
        <label className="mm-label" htmlFor="mm-doc-search">
          {title}
        </label>
        <div className="mm-search__row">
          <input id="mm-doc-search" className="mm-input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Type a word or phrase" />
          <button className="mm-btn" type="submit">
            Search
          </button>
        </div>
      </form>
      {text(field.value) && !hits.length ? <p className="mm-empty">No pages mention that.</p> : null}
      <ul className="mm-search__hits">
        {hits.map((h, i) => (
          <li key={i} className="mm-search__hit">
            <p>{h.snippet}</p>
            <Cite page={h.page} quote={h.snippet} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TableView({ title, headers, rows, page, quote }: { title?: string; headers: string[]; rows: string[][]; page?: number; quote?: string }) {
  const weak = useWeak(page, quote);
  return (
    <figure className={`mm-table${weak ? " is-weak" : ""}`}>
      {title || page ? (
        <figcaption className="mm-table__cap">
          {title ? <strong>{title}</strong> : null}
          <Cite page={page} quote={quote} />
        </figcaption>
      ) : null}
      <div className="mm-table__scroll">
        <table>
          {headers.length ? (
            <thead>
              <tr>
                {headers.map((h, i) => (
                  <th key={i} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
          ) : null}
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
