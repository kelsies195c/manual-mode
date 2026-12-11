"use client";
// The document's pages: thumbnails, how often each page is cited, and the page being cited now.

import { useEffect, useRef } from "react";
import type { DocData } from "@/lib/pdf";

export function PagesColumn({ doc, perPage, active, onOpen }: { doc: DocData; perPage: Map<number, number>; active: number | null; onOpen: (n: number) => void }) {
  const nav = useRef<HTMLElement>(null);
  const list = useRef<HTMLOListElement>(null);
  // Keep the active page in view by scrolling the column itself, never the window.
  useEffect(() => {
    const box = nav.current;
    const el = list.current?.querySelector<HTMLElement>(`[data-page="${active}"]`);
    if (active == null || !box || !el) return;
    if (box.scrollWidth > box.clientWidth) box.scrollTo({ left: el.offsetLeft - box.clientWidth / 2 + el.clientWidth / 2, behavior: "smooth" });
    else box.scrollTo({ top: el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2, behavior: "smooth" });
  }, [active]);
  return (
    <nav ref={nav} className="mm-pages" aria-label="Document pages">
      <ol ref={list}>
        {doc.pages.map((p) => {
          const n = perPage.get(p.n) ?? 0;
          return (
            <li key={p.n} data-page={p.n} className={`mm-pages__page${n ? " is-cited" : ""}${active === p.n ? " is-active" : ""}${p.scanned ? " is-scanned" : ""}`}>
              <button type="button" onClick={() => onOpen(p.n)} aria-label={`Page ${p.n}${n ? `, cited ${n} times` : ""}${p.scanned ? ", scanned page, text not readable" : ""}`}>
                {p.thumb ? <img src={p.thumb} alt="" width={p.width > 0 ? 132 : undefined} /> : <span className="mm-pages__blank" />}
                <span className="mm-pages__n">{p.n}</span>
                {n ? <span className="mm-pages__count">{n}</span> : null}
                {p.scanned ? <span className="mm-pages__scan">scanned page — text not readable</span> : null}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
