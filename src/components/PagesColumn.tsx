"use client";
// The document's pages in the build view: pages being read, pages cited, and the page the stream
// is citing right now (lit, with a highlighter band where the quote sits). On phones it becomes a
// horizontal strip.

import { useEffect, useRef } from "react";
import type { PageInfo } from "@/lib/pdf";

export function PagesColumn({
  pages,
  total,
  reading,
  perPage,
  cited,
  lit,
  band,
  onOpen,
}: {
  pages: PageInfo[];
  total: number;
  /** page number being extracted now */
  reading: number | null;
  perPage: Map<number, number>;
  cited: number;
  lit: number | null;
  band: { top: number; h: number; key: string } | null;
  onOpen: (n: number) => void;
}) {
  const box = useRef<HTMLElement>(null);
  // Keep the lit page centred by scrolling the column itself, never the window.
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(`[data-page="${lit ?? reading}"]`);
    const col = box.current;
    if ((lit == null && reading == null) || !col || !el) return;
    if (col.scrollWidth > col.clientWidth + 4) col.scrollTo({ left: el.offsetLeft - col.clientWidth / 2 + el.offsetWidth / 2, behavior: "smooth" });
    else col.scrollTo({ top: el.offsetTop - col.clientHeight / 2 + el.offsetHeight / 2, behavior: "smooth" });
  }, [lit, reading]);

  const count = Math.max(total, pages.length);
  const slots = Array.from({ length: count }, (_, i) => pages[i] ?? null);
  return (
    <aside ref={box} className="mm-pages" aria-label="Document pages">
      <div className="mm-pages__head">
        <span className="mm-label">{reading != null ? `Reading ${Math.min(reading, count)} of ${count}` : `${count} page${count === 1 ? "" : "s"} read`}</span>
        <span className="mm-meta">{cited ? `${cited} cited so far` : reading != null ? "" : "none cited yet"}</span>
      </div>
      <ol className="mm-pages__grid">
        {slots.map((p, i) => {
          const n = i + 1;
          const cites = perPage.get(n) ?? 0;
          const isLit = lit === n;
          const cls = `mm-page${p ? " is-read" : ""}${reading === n ? " is-reading" : ""}${cites ? " is-cited" : ""}${isLit ? " is-lit" : ""}`;
          return (
            <li key={n} data-page={n}>
              <button
                type="button"
                className={cls}
                aria-current={isLit ? "true" : undefined}
                disabled={!p}
                onClick={() => onOpen(n)}
                aria-label={`Page ${n}${isLit ? ", being cited now" : cites ? `, cited ${cites} time${cites === 1 ? "" : "s"}` : ""}${p?.scanned ? ", scanned page, text not readable" : p?.ocr ? ", scanned page, text read from the image" : ""}`}
              >
                <span className="mm-page__img">
                  {p?.thumb ? <img src={p.thumb} alt="" /> : null}
                  {p?.scanned ? <span className="mm-page__scan">No text</span> : p?.ocr ? <span className="mm-page__scan mm-page__scan--ocr">Scan, read</span> : null}
                  {isLit && band ? <span key={band.key} className="mm-page__band" style={{ ["--mm-band-top" as string]: `${band.top}%`, ["--mm-band-h" as string]: `${band.h}%` }} /> : null}
                </span>
                <span className="mm-page__no">
                  {n}
                  {isLit ? <span className="mm-page__cites">citing now</span> : cites ? <span className="mm-page__cites">{cites === 1 ? "1 cite" : `${cites} cites`}</span> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
