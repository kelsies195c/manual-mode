"use client";
// "What changed": shown when the dropped PDF is another version of a document already on the desk
// (next year's W-4). The changes are read from the two PDFs' text (src/lib/versions.ts), no model.

import type { VersionNote } from "@/lib/versions";
import { Icon } from "./Icon";

const clip = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function VersionCard({ note, open, onToggle, onOpenPrev, onOpenPage }: { note: VersionNote; open: boolean; onToggle: () => void; onOpenPrev?: () => void; onOpenPage: (page: number) => void }) {
  const d = note.diff;
  if (d.identical) return null;
  const counts = [d.changed ? `${plural(d.changed, "line")} changed` : "", d.added ? `${d.added} new` : "", d.removed ? `${d.removed} gone` : ""].filter(Boolean).join(", ");
  return (
    <section className={`mm-version mm-stage__note${open ? "" : " is-closed"}`} aria-labelledby="mm-version-title">
      <div className="mm-version__head">
        <Icon name="info" className="mm-icon--lg" />
        <div>
          <h2 className="mm-h3" id="mm-version-title">
            What changed since “{note.prevTitle}”
          </h2>
          <p className="mm-version__sub">
            This PDF is another version of a document on your desk ({note.prevName}). Compared word for word: {counts}.
          </p>
        </div>
        <button type="button" className="mm-btn mm-btn--quiet mm-btn--sm" onClick={onToggle} aria-expanded={open}>
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {open ? (
        <>
          <ul className="mm-version__list">
            {d.top.slice(0, 5).map((c, i) => (
              <li key={i} className={`mm-version__item is-${c.kind}`}>
                <span className="mm-version__what">
                  {c.kind === "changed" ? (c.numbers?.length ? c.numbers.slice(0, 2).map(([a, b]) => `${a} → ${b}`).join(", ") : "Reworded") : c.kind === "added" ? "New" : "Gone"}
                </span>
                <span className="mm-version__text">“{clip(c.text)}”</span>
                {c.kind === "removed" ? (
                  <span className="mm-meta">was on p.&nbsp;{c.page}</span>
                ) : (
                  <button type="button" className="mm-chip" onClick={() => onOpenPage(c.page)} aria-label={`Open page ${c.page} of the new version`}>
                    p.&nbsp;{c.page}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {onOpenPrev ? (
            <div className="mm-row">
              <button type="button" className="mm-btn mm-btn--sm" onClick={onOpenPrev}>
                Open your saved “{clip(note.prevTitle, 40)}”
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
