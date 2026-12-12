"use client";
// App shell blocks: ManualApp (title + sections as tabs), Section, Callout, Text, Table, DocReader,
// DocSearch. The section tabs render into the workspace's contents rail (desktop) and tab strip
// (phones) through portals, so the app sheet itself stays one printed page.

import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useStateField } from "@openuidev/react-lang";
import { SectionIndexContext, useDoc } from "@/lib/doc-context";
import { ppLabel, pageRange, useChrome, useEnter } from "@/lib/app-chrome";
import { usePersisted } from "@/lib/persist";
import { readRoute, setRoute, shownApp, slug } from "@/lib/route";
import { text } from "@/lib/sub";
import { shapeApp, type Node, type Tab } from "@/lib/structure";
import { Icon, type IconName } from "../Icon";
import { Cite, CiteLine, useWeak } from "./Cite";
import { PlayerPicker, playerAxis, usePlayerCount } from "./Players";
import { plainTitle } from "@/lib/format";

const KIND_LABEL: Record<string, string> = {
  manual: "Manual",
  procedure: "Procedure",
  form: "Form",
  code: "Rules",
  rulebook: "Rulebook",
  other: "Document",
};

/** The app's tabs, for parts that point at another tab ("Go to final scoring"). */
export const TabsContext = createContext<{ titles: string[][]; open: (i: number) => void } | null>(null);

/** The tab whose title, or one of whose parts' titles, matches; -1 when none does. */
export function findTab(titles: string[][], re: RegExp): number {
  const byTab = titles.findIndex((t) => re.test(t[0] ?? ""));
  return byTab >= 0 ? byTab : titles.findIndex((t) => t.slice(1).some((x) => re.test(x)));
}

export function ManualAppView({
  title,
  subtitle,
  docKind,
  sections: raw,
  renderSection,
}: {
  title: string;
  subtitle: string;
  docKind: string;
  sections: unknown;
  renderSection: (node: unknown) => ReactNode;
}) {
  const chrome = useChrome();
  const { tabs: sections, skipped } = useMemo(() => shapeApp(raw, docKind, chrome.building), [raw, docKind, chrome.building]);
  // A part placed straight in the app (not inside a Section) still gets a section heading.
  const render = (node: Node, title: string) => (node.typeName === "Section" ? renderSection(node) : <SectionView title={title}>{renderSection(node)}</SectionView>);
  const renderTab = (t: Tab) => (t.more ? t.more.map((m, k) => <Fragment key={k}>{render(m.node, m.title)}</Fragment>) : render(t.node, t.title));
  const [tab, setTab] = usePersisted<number>("app:tab", undefined, 0);
  const active = Math.min(tab, Math.max(0, sections.length - 1));
  const enter = useEnter();
  const stacked = chrome.building || sections.length < 2;
  const pending = chrome.building ? Math.max(0, chrome.partsTotal - sections.length) : 0;

  // The open tab is in the URL: a tab change adds a history entry, Back and Forward and a reload
  // open the tab the URL names (only when the URL names this app).
  const activeRef = useRef(active);
  activeRef.current = active;
  const slugs = sections.map((t, i) => slug(t.title || `part-${i + 1}`));
  const slugKey = slugs.join("|");
  useEffect(() => {
    if (stacked) return;
    const apply = () => {
      const r = readRoute();
      if (!r.app || r.app !== shownApp() || !r.tab) return;
      const at = slugs.indexOf(r.tab);
      if (at >= 0 && at !== activeRef.current) setTab(at);
    };
    apply();
    window.addEventListener("popstate", apply);
    return () => window.removeEventListener("popstate", apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stacked, slugKey]);
  // A tab the reader opens goes into the URL. The first time, the URL only gets the tab when it
  // names none (a tab it names is being opened by the effect above).
  const prevActive = useRef<number | null>(null);
  useEffect(() => {
    if (stacked) return;
    const r = readRoute();
    if (!r.app || r.app !== shownApp()) return;
    const prev = prevActive.current;
    prevActive.current = active;
    const want = slugs[active];
    if (!want) return;
    if (prev === null) {
      if (!r.tab || !slugs.includes(r.tab)) setRoute({ app: r.app, tab: want }, true);
      return;
    }
    if (prev !== active && r.tab !== want) setRoute({ app: r.app, tab: want });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, stacked, slugKey]);

  // Tell the workspace what was left out (for its status line), once per change.
  const skippedKey = skipped.join("|");
  const onShape = chrome.onShape;
  useEffect(() => {
    if (!chrome.building) onShape?.(skipped);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skippedKey, chrome.building, onShape]);

  // The workspace asks for a part (after an edit, or from the compare view): open its tab.
  const focus = chrome.focus;
  useEffect(() => {
    if (!focus) return;
    const has = (t: Tab, id: string) =>
      [t, ...(t.more ?? [])].some((x) => x.node.statementId === id || (Array.isArray(x.node.props.children) && (x.node.props.children as Node[]).some((c) => c?.statementId === id)));
    const at = sections.findIndex((t) => (focus.part ? has(t, focus.part) : false) || (focus.section ? has(t, focus.section) : false));
    if (at >= 0 && at !== active) setTab(at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  const titleOf = (n: unknown) => text((n as Node | null)?.props?.title);
  const tabsCtx = {
    titles: sections.map((t) => [t.title, ...[t, ...(t.more ?? [])].flatMap((x) => (Array.isArray(x.node.props.children) ? (x.node.props.children as unknown[]).map(titleOf) : [titleOf(x.node)]))]),
    open: (i: number) => {
      setTab(i);
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
  };

  return (
    <TabsContext.Provider value={stacked ? null : tabsCtx}>
    <article className="mm-app" data-kind={docKind}>
      <header className={`mm-app__head${enter}`}>
        <div className="mm-app__kind">
          <span className="mm-tag">{KIND_LABEL[docKind] ?? "Document"}</span>
          {subtitle ? <span>{subtitle}</span> : null}
        </div>
        <h1 className="mm-h1">{plainTitle(title)}</h1>
      </header>
      {docKind === "other" && !chrome.building ? <NotAManual /> : null}
      <div className="mm-app__body">
        {stacked
          ? sections.map((s, i) => (
              <SectionIndexContext.Provider key={i} value={i}>
                {renderTab(s)}
              </SectionIndexContext.Provider>
            ))
          : sections.map((s, i) => (
              <div key={i} role="tabpanel" id={`mm-panel-${i}`} aria-labelledby={`mm-tab-rail-${i}`} hidden={i !== active} className="mm-app__panel">
                <SectionIndexContext.Provider value={i}>{renderTab(s)}</SectionIndexContext.Provider>
              </div>
            ))}
        {Array.from({ length: pending }, (_, i) => (
          <SkeletonSection key={`skel-${i}`} />
        ))}
      </div>
      {!stacked && chrome.railEl ? createPortal(<SectionTabs variant="rail" sections={sections} active={active} onPick={setTab} />, chrome.railEl) : null}
      {!stacked && chrome.tabsEl ? createPortal(<SectionTabs variant="strip" sections={sections} active={active} onPick={setTab} />, chrome.tabsEl) : null}
      {stacked && sections.length === 1 && chrome.railEl ? createPortal(<SectionTabs variant="rail" sections={sections} active={0} onPick={() => {}} single />, chrome.railEl) : null}
    </article>
    </TabsContext.Provider>
  );
}

/** The parts of one section, each tagged with its statement name (for "go to the change"). */
export function SectionParts({ parts, render }: { parts: unknown[]; render: (node: unknown) => ReactNode }) {
  const { revisedParts, spot } = useChrome();
  return (
    <>
      {parts.map((p, i) => {
        const sid = (p as Node | null)?.statementId;
        const revised = !!sid && revisedParts.has(sid);
        const spotted = !!sid && spot?.part === sid;
        return (
          <div key={sid ?? i} className={`mm-part${revised ? " is-revised" : ""}${spotted ? " is-spot" : ""}`} data-mm-part={sid} data-spot={spotted ? spot?.nonce : undefined}>
            {revised ? <span className="mm-part__mark">Changed</span> : spotted ? <span className={`mm-part__mark mm-part__mark--spot${spot?.closest ? " is-closest" : ""}`}>{spot?.closest ? "Closest part" : "Answers your question"}</span> : null}
            {render(p)}
          </div>
        );
      })}
    </>
  );
}

/** The section list as tabs: a dotted-leader contents list on desktop, a pill strip on phones. */
function SectionTabs({ variant, sections, active, onPick, single }: { variant: "rail" | "strip"; sections: Tab[]; active: number; onPick: (i: number) => void; single?: boolean }) {
  const { sectionPages, revisedSections } = useChrome();
  const changed = (t: Tab) => [t, ...(t.more ?? [])].some((x) => !!x.node.statementId && revisedSections.has(x.node.statementId));
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const rail = variant === "rail";
  if (single)
    return (
      <div className="mm-contents__list">
        <span className="mm-contents__item" aria-current="true">
          {sections[0]?.title || "Part 1"}
          {sectionPages[0]?.length ? <span className="mm-contents__pp">{pageRange(sectionPages[0])}</span> : null}
        </span>
      </div>
    );
  const onKey = (e: KeyboardEvent) => {
    const prev = rail ? "ArrowUp" : "ArrowLeft";
    const next = rail ? "ArrowDown" : "ArrowRight";
    const n = sections.length;
    const to = e.key === next ? (active + 1) % n : e.key === prev ? (active - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    onPick(to);
    refs.current[to]?.focus();
  };
  return (
    <div className={rail ? "mm-contents__list" : "mm-tabs__list"} role="tablist" aria-label="Sections" aria-orientation={rail ? "vertical" : "horizontal"} onKeyDown={onKey}>
      {sections.map((s, i) => (
        <button
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="tab"
          id={`mm-tab-${variant}-${i}`}
          aria-selected={i === active}
          aria-controls={`mm-panel-${i}`}
          aria-current={i === active ? "true" : undefined}
          tabIndex={i === active ? 0 : -1}
          className={`${rail ? "mm-contents__item" : "mm-tabs__tab"}${changed(s) ? " is-revised" : ""}`}
          onClick={() => {
            onPick(i);
            if (!rail) window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        >
          <span className="mm-contents__name">{s.title || `Part ${i + 1}`}</span>
          {changed(s) ? (
            <span className="mm-revdot" title="Changed by your last edit">
              <span className="mm-sr">, changed by your last edit</span>
            </span>
          ) : null}
          {rail && sectionPages[i]?.length ? <span className="mm-contents__pp">{pageRange(sectionPages[i])}</span> : null}
        </button>
      ))}
    </div>
  );
}

function SkeletonSection() {
  return (
    <section className="mm-section mm-section--skel" aria-busy="true" aria-label="Still being written">
      <span className="mm-skel mm-skel--title" />
      <div>
        <span className="mm-skel" style={{ width: "86%" }} />
        <span className="mm-skel" style={{ width: "64%" }} />
      </div>
      <span className="mm-skel mm-skel--block" />
    </section>
  );
}

function NotAManual() {
  const { goHome } = useChrome();
  return (
    <div className="mm-app-note mm-app-note--top" role="note">
      <h2 className="mm-h3">
        <Icon name="page" />
        This doesn’t read like a manual
      </h2>
      <p>There are no steps, codes or rules here to turn into tools, so Manual Mode made a reader with every page instead.</p>
      {goHome ? (
        <div className="mm-row">
          <button type="button" className="mm-btn mm-btn--quiet" onClick={goHome}>
            Choose another PDF
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function SectionView({ title, intro, children, sid }: { title: string; intro?: string; children: ReactNode; sid?: string }) {
  const i = useContext(SectionIndexContext);
  const chrome = useChrome();
  const enter = useEnter();
  const pages = i != null ? (chrome.sectionPages[i] ?? []) : [];
  const streaming = chrome.building && i != null && chrome.streamingSection === i;
  const revised = !!sid && chrome.revisedSections.has(sid);
  return (
    <section className={`mm-section${streaming ? " is-streaming" : ""}${revised ? " mm-revised" : ""}${enter}`} id={i != null ? `mm-sec-${i}` : undefined} aria-busy={streaming || undefined}>
      <div className="mm-section__head">
        <h2 className="mm-h2">{title}</h2>
        {pages.length ? (
          <button type="button" className={`mm-chip mm-chip--range${streaming ? " is-pending" : ""}`} onClick={() => chrome.openPage(pages[0])} aria-label={`This part cites ${ppLabel(pages).replace("pp.", "pages").replace("p.", "page")}. Open page ${pages[0]}`}>
            {ppLabel(pages)}
          </button>
        ) : null}
      </div>
      {intro ? <p className="mm-section__intro">{intro}</p> : null}
      {children}
      {streaming ? <span className="mm-streamline">Writing this part</span> : null}
    </section>
  );
}

const DANGER = /\b(stop|danger|never|fire|shock|electric|burn|scald|unplug)\b/i;

export function CalloutView({ kind, title, body, page, quote }: { kind: string; title: string; body?: string; page?: number; quote?: string }) {
  const weak = useWeak(page, quote);
  const enter = useEnter();
  const base = ["warning", "tip", "note"].includes(kind) ? kind : "note";
  // The library has three kinds; a warning about immediate harm reads as danger.
  const k = base === "warning" && DANGER.test(title) ? "danger" : base;
  const icon: IconName = k === "danger" ? "stop" : k === "warning" ? "warn" : k === "tip" ? "tip" : "info";
  return (
    <aside className={`mm-callout mm-callout--${k}${weak ? " is-unverified" : ""}${enter}`} role="note" aria-label={`${k === "tip" ? "Tip" : k === "note" ? "Note" : "Warning"}: ${title}`}>
      <Icon name={icon} className="mm-icon--lg mm-callout__icon" />
      <div>
        <div className="mm-callout__title">{title}</div>
        {body ? <p className="mm-callout__body">{body}</p> : null}
        {page != null ? (
          <div className="mm-callout__foot">
            <CiteLine page={page} quote={quote} showQuote={!body} />
          </div>
        ) : null}
      </div>
    </aside>
  );
}

export function TextView({ content, tone }: { content: string; tone?: string }) {
  const enter = useEnter();
  return <p className={`mm-text mm-text--${tone ?? "body"}${enter}`}>{content}</p>;
}

/** Reads the extracted document page by page: the honest fallback for documents that aren't manuals. */
export function DocReaderView({ title }: { title: string }) {
  const { doc } = useDoc();
  const enter = useEnter();
  const [n, setN] = usePersisted<number>("reader:page", undefined, 1);
  if (!doc) return null;
  const page = doc.pages.find((p) => p.n === n) ?? doc.pages[0];
  if (!page) return null;
  return (
    <div className={`mm-reader mm-panel${enter}`}>
      <div className="mm-reader__bar">
        <h3 className="mm-h3">{title}</h3>
        <div className="mm-reader__nav">
          <button type="button" className="mm-btn mm-btn--icon" disabled={page.n <= 1} onClick={() => setN(page.n - 1)} aria-label="Previous page">
            <Icon name="left" />
          </button>
          <span className="mm-meta mm-num" aria-live="polite">
            Page {page.n} of {doc.pageCount}
          </span>
          <button type="button" className="mm-btn mm-btn--icon" disabled={page.n >= doc.pageCount} onClick={() => setN(page.n + 1)} aria-label="Next page">
            <Icon name="right" />
          </button>
        </div>
      </div>
      {page.scanned ? <p className="mm-codes__empty">This page is a scan: its text can’t be read here.</p> : <div className="mm-reader__text">{page.text}</div>}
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
  const enter = useEnter();
  const [draft, setDraft] = useState<string>(text(field.value));
  const hits: Hit[] = Array.isArray(results) ? (results as Hit[]).filter((h) => h && typeof h.page === "number") : [];
  const asked = text(field.value);
  return (
    <div className={`mm-rules${enter}`}>
      <h3 className="mm-h3">{title}</h3>
      <form
        className="mm-search mm-search--submit"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          field.setValue(draft);
        }}
      >
        <Icon name="search" className="mm-search__icon" />
        <label className="mm-sr" htmlFor="mm-doc-search">
          {title}
        </label>
        <input id="mm-doc-search" className="mm-input" type="search" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Type a word or phrase" />
        <button className="mm-btn mm-btn--ink mm-btn--sm mm-search__go" type="submit">
          Search
        </button>
      </form>
      {asked && !hits.length ? <p className="mm-codes__empty">No page mentions “{asked}”. Try a shorter word.</p> : null}
      {hits.length ? (
        <ul className="mm-rules__list">
          {hits.map((h, i) => (
            <li key={i} className="mm-rule">
              <p className="mm-rule__a">{h.snippet}</p>
              <div className="mm-rule__foot">
                <Cite page={h.page} quote={h.snippet} />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function TableView({ title, headers, rows, page, quote }: { title?: string; headers: string[]; rows: string[][]; page?: number; quote?: string }) {
  const weak = useWeak(page, quote);
  const enter = useEnter();
  // A table by player count shows the row (or column) for the chosen count; no model call.
  const players = useMemo(() => playerAxis(headers, rows), [headers, rows]);
  const [count, setCount] = usePlayerCount();
  const chosen = players && count && players.all.includes(count) ? count : 0;
  const fits = (i: number) => !chosen || !!players?.counts.get(i)?.includes(chosen);
  const keepRow = (i: number) => players?.kind !== "rows" || !players.counts.has(i) || fits(i);
  const keepCol = (j: number) => players?.kind !== "cols" || !players.counts.has(j) || fits(j);
  return (
    <figure className={`mm-table${weak ? " is-unverified" : ""}${chosen ? " is-filtered" : ""}${enter}`}>
      {title || page || players ? (
        <figcaption className="mm-blockhead">
          {title ? <h3 className="mm-h3">{title}</h3> : <span />}
          <span className="mm-blockhead__side">
            {players ? <PlayerPicker counts={players.all} value={chosen} onPick={setCount} /> : null}
            <Cite page={page} quote={quote} />
          </span>
        </figcaption>
      ) : null}
      <div className="mm-table__scroll" tabIndex={0} role="region" aria-label={title || "Table"}>
        <table>
          {headers.length ? (
            <thead>
              <tr>
                {headers.map((h, i) =>
                  keepCol(i) ? (
                    <th key={i} scope="col">
                      {h}
                    </th>
                  ) : null,
                )}
              </tr>
            </thead>
          ) : null}
          <tbody>
            {rows.map((r, i) =>
              keepRow(i) ? (
                <tr key={i}>
                  {r.map((c, j) =>
                    !keepCol(j) ? null : j === 0 ? (
                      <th key={j} scope="row">
                        {c}
                      </th>
                    ) : (
                      <td key={j}>{c}</td>
                    ),
                  )}
                </tr>
              ) : null,
            )}
          </tbody>
        </table>
      </div>
      {chosen ? (
        <p className="mm-table__note mm-meta">
          Showing {chosen} players.{" "}
          <button type="button" className="mm-linkbtn" onClick={() => setCount(0)}>
            Show every count
          </button>
        </p>
      ) : null}
    </figure>
  );
}
