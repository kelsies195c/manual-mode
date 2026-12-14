"use client";
// The desk on the home screen: "Next up" (every open thing across the saved documents, dated ones
// first, each linking into its part and citing its page), the document cards with their progress
// and next step, and "Your details". All read from IndexedDB and localStorage; nothing is sent.

import { useState } from "react";
import type { DeskItem, DeskSummary } from "@/lib/desk";
import { daysUntil, fmtDate } from "@/lib/deadline";
import type { SavedApp } from "@/lib/store";
import { hasProfile, PROFILE_FIELDS, useProfile } from "@/lib/profile";
import type { QuoteMatch } from "@/lib/verify";
import type { OpenAt } from "./Workspace";
import { Icon, type IconName } from "./Icon";
import { ProfileForm } from "./Profile";

const KIND_ICON: Record<DeskItem["kind"], IconName> = {
  deadline: "calendar",
  interview: "steps",
  download: "download",
  left: "pen",
  form: "pen",
  check: "check",
  quiz: "tip",
  steps: "steps",
};

export const DOC_KIND: Record<string, string> = { manual: "Manual", procedure: "Procedure", form: "Form", code: "Code", rulebook: "Rulebook", other: "Document" };

/** A page chip on the desk: the quote was checked against the saved PDF text. */
function DeskChip({ page, match, onOpen }: { page?: number | null; match?: QuoteMatch; onOpen: () => void }) {
  const shown = match?.page ?? match?.cited ?? page;
  if (shown == null) return null;
  const ok = match?.status === "verified" || match?.status === "moved";
  return (
    <button
      type="button"
      className={`mm-chip${ok ? "" : " is-unverified"}`}
      onClick={onOpen}
      aria-label={ok ? `Page ${shown}, quote found. Open the page` : `Page ${shown}, quote not found in the document. Open the page`}
    >
      p.&nbsp;{shown}
      {ok ? <Icon name="check" className="mm-chip__tick" /> : <span className="mm-chip__miss">not found</span>}
    </button>
  );
}

function Leaf({ due }: { due: string }) {
  const left = daysUntil(due);
  return (
    <span className={`mm-leaf${left < 0 ? " is-overdue" : left <= 7 ? " is-soon" : ""}`} aria-hidden="true">
      <span className="mm-leaf__mon">{new Date(`${due}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", month: "short" })}</span>
      <span className="mm-leaf__day mm-num">{Number(due.slice(8, 10))}</span>
    </span>
  );
}

export function NextUp({
  items,
  total,
  more,
  apps,
  onOpen,
  onTick,
  calendar,
}: {
  items: DeskItem[];
  /** open things in all, listed or not */
  total: number;
  more: Map<string, number>;
  apps: SavedApp[];
  onOpen: (appId: string, at?: OpenAt) => void;
  onTick: (item: DeskItem) => Promise<void>;
  /** every dated deadline on the desk, as one calendar file */
  calendar?: { count: number; download: () => void };
}) {
  const [ticking, setTicking] = useState<Set<string>>(new Set());
  const tick = async (it: DeskItem) => {
    setTicking((s) => new Set(s).add(it.id));
    await new Promise((r) => setTimeout(r, 450));
    await onTick(it);
    setTicking((s) => {
      const n = new Set(s);
      n.delete(it.id);
      return n;
    });
  };
  return (
    <section className="mm-nextup" aria-labelledby="mm-nextup-title">
      <div className="mm-nextup__head">
        <h2 className="mm-h2" id="mm-nextup-title">
          Next up
        </h2>
        <span className="mm-meta">{total ? `${total} open across your documents` : "Across your documents"}</span>
        {calendar?.count ? (
          <button type="button" className="mm-btn mm-btn--quiet mm-btn--sm mm-nextup__cal" onClick={calendar.download} title="One calendar file with every due date on your desk. Download it again after a date changes: the events update, they don't double.">
            <Icon name="calendar" className="mm-icon--sm" />
            {calendar.count === 1 ? "Add the due date to your calendar" : `Add all ${calendar.count} due dates to your calendar`}
          </button>
        ) : null}
      </div>
      {items.length ? (
        <ol className="mm-nextup__list">
          {items.map((it) => {
            const left = it.due ? daysUntil(it.due) : null;
            const done = ticking.has(it.id);
            return (
              <li key={it.id} className={`mm-todo${it.due ? " is-dated" : ""}${left != null && left < 0 ? " is-overdue" : left != null && left <= 7 ? " is-soon" : ""}${done ? " is-ticked" : ""}`}>
                {it.tick ? (
                  <button type="button" role="checkbox" aria-checked={done} className="mm-todo__tick" aria-label={`Mark done: ${it.text}`} onClick={() => void tick(it)} disabled={done}>
                    <span className="mm-check__box" aria-hidden="true" />
                  </button>
                ) : (
                  <span className="mm-todo__kind" aria-hidden="true">
                    <Icon name={KIND_ICON[it.kind]} className="mm-icon--sm" />
                  </span>
                )}
                <div className="mm-todo__main">
                  <button type="button" className="mm-todo__text" onClick={() => onOpen(it.appId, { part: it.part })}>
                    {it.text}
                  </button>
                  <span className="mm-todo__meta">
                    {it.detail ? <span>{it.detail}</span> : null}
                    <span className="mm-todo__app">{it.appTitle}</span>
                  </span>
                </div>
                <span className="mm-todo__side">
                  {it.due ? <Leaf due={it.due} /> : null}
                  <DeskChip page={it.page} match={it.match} onOpen={() => onOpen(it.appId, { part: it.part, page: it.match?.page ?? it.match?.cited ?? it.page })} />
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="mm-nextup__empty">
          <Icon name="check" className="mm-icon--sm mm-icon--verified" />
          Nothing waiting. Your documents are below when you need them.
        </p>
      )}
      {more.size ? (
        <p className="mm-nextup__more">
          {[...more].map(([id, n]) => {
            const a = apps.find((x) => x.id === id);
            return a ? (
              <button key={id} type="button" className="mm-linkbtn" onClick={() => onOpen(id)}>
                {n} more in {a.title}
              </button>
            ) : null;
          })}
        </p>
      ) : null}
    </section>
  );
}

function when(t: number) {
  const d = new Date(t);
  const days = Math.round((new Date(new Date().toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
  if (days === 0) return `Today, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export function DocCard({ app, sum, copy, onOpen, onDelete }: { app: SavedApp; sum: DeskSummary; copy?: number; onOpen: (at?: OpenAt) => void; onDelete: () => void }) {
  const next = sum.items[0];
  const doneSteps = sum.steps.filter((s) => s.done).length;
  const trust = app.trust?.total ? app.trust : null;
  const finished = !sum.reference && !sum.items.length;
  return (
    <article className={`mm-doccard${finished ? " is-finished" : ""}`}>
      <button type="button" className="mm-doccard__cover" onClick={() => onOpen()} aria-label={`Open ${app.title}`}>
        {app.doc.pages[0]?.thumb ? <img src={app.doc.pages[0].thumb} alt="" /> : null}
      </button>
      <div className="mm-doccard__body">
        <div className="mm-doccard__top">
          <span className="mm-doccard__kind">{DOC_KIND[app.docKind] ?? "Document"}</span>
          <span className="mm-meta">{when(app.updatedAt)}</span>
        </div>
        <h3 className="mm-doccard__title">
          <button type="button" onClick={() => onOpen()}>
            {app.title}
            {copy ? <span className="mm-shelf__copy">{` (${copy})`}</span> : null}
          </button>
        </h3>
        <span className="mm-meta mm-doccard__file" title={app.docName}>
          {app.docName} · {app.doc.pageCount} pages
        </span>
        {sum.steps.length ? (
          <>
            <div className="mm-doccard__meter" role="img" aria-label={`${doneSteps} of ${sum.steps.length} done`}>
              {sum.steps.map((s, i) => (
                <span key={i} className={s.done ? "is-done" : undefined} />
              ))}
            </div>
            <ul className="mm-doccard__steps">
              {sum.steps.map((s, i) => (
                <li key={i} className={s.done ? "is-done" : undefined}>
                  <span className="mm-doccard__dot" aria-hidden="true">
                    {s.done ? <Icon name="check" className="mm-icon--sm" /> : null}
                  </span>
                  <span>
                    {s.label}
                    {s.detail ? <span className="mm-doccard__sd">{` ${s.detail}`}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <div className={`mm-doccard__next${finished ? " is-finished" : sum.reference ? " is-reference" : ""}`}>
          {next ? (
            <>
              <span className="mm-doccard__nextlabel">Next</span>
              <button type="button" className="mm-doccard__nexttext" onClick={() => onOpen({ part: next.part })}>
                {next.text}
                {next.due ? <span className="mm-doccard__due">{` · due ${fmtDate(next.due, { weekday: false })}`}</span> : null}
              </button>
            </>
          ) : finished ? (
            <>
              <Icon name="check" className="mm-icon--sm mm-icon--verified" />
              <span>All done here</span>
            </>
          ) : (
            <span>For reference: open it when you need it</span>
          )}
        </div>
        <div className="mm-doccard__foot">
          {trust ? (
            <span className="mm-shelf__trust">
              <Icon name={trust.found / trust.total >= 0.8 ? "check" : "warn"} className={`mm-icon--sm${trust.found / trust.total >= 0.8 ? " mm-icon--verified" : " mm-icon--low"}`} />
              <span>{`${trust.found} of ${trust.total} quotes found`}</span>
            </span>
          ) : (
            <span />
          )}
          <button type="button" className="mm-btn mm-btn--quiet mm-btn--icon mm-btn--sm mm-doccard__del" aria-label={`Delete ${app.title} from your desk`} onClick={onDelete}>
            <Icon name="trash" className="mm-icon--sm" />
          </button>
        </div>
      </div>
    </article>
  );
}

/** "Your details" on the desk: a short pitch when empty, a summary when filled, the form when editing. */
export function ProfileCard() {
  const p = useProfile();
  const [editing, setEditing] = useState(false);
  const any = hasProfile(p);
  const lines = PROFILE_FIELDS.filter((f) => p[f.key].trim()).map((f) => ({ label: f.label, value: f.key === "dob" ? fmtDate(p.dob, { weekday: false }) : p[f.key] }));
  return (
    <section className={`mm-profilecard${editing ? " is-editing" : ""}`} aria-labelledby="mm-profile-card-title" id="details">
      <div className="mm-profilecard__head">
        <h2 className="mm-h3" id="mm-profile-card-title">
          <Icon name="user" />
          Your details
        </h2>
        {any && !editing ? (
          <button type="button" className="mm-btn mm-btn--quiet mm-btn--sm" onClick={() => setEditing(true)}>
            Edit
          </button>
        ) : null}
      </div>
      {editing ? (
        <ProfileForm compact onDone={() => setEditing(false)} />
      ) : any ? (
        <>
          <dl className="mm-profilecard__list">
            {lines.map((l) => (
              <div key={l.label}>
                <dt>{l.label}</dt>
                <dd>{l.value}</dd>
              </div>
            ))}
          </dl>
          <p className="mm-profilecard__note">
            <Icon name="lock" className="mm-icon--sm" />
            In this browser only. Filled into the boxes that ask for them.
          </p>
        </>
      ) : (
        <>
          <p className="mm-profilecard__pitch">Fill once. Your name, address and contact details go into every form you fill here, in the boxes that ask for them.</p>
          <p className="mm-profilecard__note">
            <Icon name="lock" className="mm-icon--sm" />
            Kept only in this browser. Never sent.
          </p>
          <button type="button" className="mm-btn mm-btn--sm" onClick={() => setEditing(true)}>
            <Icon name="plus" className="mm-icon--sm" />
            Add your details
          </button>
        </>
      )}
    </section>
  );
}
