"use client";
// The page chip: every cited item shows one. It verifies its quote against the PDF text and opens
// the source drawer on click. Verified: solid ink with a blue tick. Not found: dashed grey, labelled.

import { useState, type ReactNode } from "react";
import { useCite, useDoc } from "@/lib/doc-context";
import { useChrome } from "@/lib/app-chrome";
import { Icon } from "../Icon";

type CiteInfo = ReturnType<typeof useCite>;

function Chip({ c }: { c: CiteInfo }) {
  const { openSource, activeCite } = useDoc();
  const { building } = useChrome();
  // A chip that arrives while the app streams in plays the verify stroke once.
  const [born] = useState(building);
  const { match, quote, id } = c;
  const shown = match.page ?? match.cited;
  const ok = match.status === "verified" || match.status === "moved";
  const close = ok && match.level === "close";
  const label = ok
    ? match.status === "moved"
      ? `Page ${shown}, quote found${close ? " as a close match" : ""} (cited as page ${match.cited}). Open the page`
      : close
        ? `Page ${shown}, close match on the page. Open the page to compare`
        : `Page ${shown}, quote found word for word. Open the page`
    : match.status === "missing"
      ? `Page ${shown}, no quote to check. Open the page`
      : `Page ${shown}, quote not found in the document. Open the page`;
  const active = activeCite === id;
  return (
    <button
      type="button"
      className={`mm-chip${ok ? (born ? " is-verifying" : "") : " is-unverified"}${close ? " is-close" : ""}${active ? " is-active" : ""}`}
      onClick={(e) => {
        e.stopPropagation();
        openSource({ quote, match, id });
      }}
      title={quote ? `${close ? "Close match: " : ""}“${quote}”` : undefined}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={active}
    >
      p.&nbsp;{shown ?? "?"}
      {close ? (
        <span className="mm-chip__close" aria-hidden="true">
          ≈
        </span>
      ) : ok ? (
        <Icon name="check" className="mm-chip__tick" />
      ) : (
        <span className="mm-chip__miss">{match.status === "missing" ? "no quote" : "not found"}</span>
      )}
    </button>
  );
}

/** A page chip on its own. Renders nothing when there is no page to cite. */
export function Cite({ page, quote, register = true }: { page: unknown; quote: unknown; compact?: boolean; register?: boolean }) {
  const c = useCite(page, quote, register);
  if (c.match.status === "missing" && c.match.cited == null) return null;
  return <Chip c={c} />;
}

/** Chip plus the document's words with a highlighter stroke (struck through when not found). */
export function CiteLine({ page, quote, children, showQuote = true, register = true }: { page: unknown; quote: unknown; children?: ReactNode; showQuote?: boolean; register?: boolean }) {
  const c = useCite(page, quote, register);
  if (c.match.status === "missing" && c.match.cited == null) return children ? <span className="mm-cite">{children}</span> : null;
  const ok = c.match.status === "verified" || c.match.status === "moved";
  return (
    <span className={`mm-cite${ok ? "" : " is-unverified"}`}>
      <Chip c={c} />
      {showQuote && c.quote ? (
        <span className={`mm-cite__q mm-quote${ok ? "" : " is-unverified"}`}>
          <mark>{c.quote}</mark>
        </span>
      ) : null}
      {children ? <span className="mm-cite__q">{children}</span> : null}
    </span>
  );
}

/** A block of content owned by one citation: de-emphasized when the citation can't be verified. */
export function Cited({ page, quote, className, children, as = "div" }: { page: unknown; quote: unknown; className?: string; children: ReactNode; as?: "div" | "li" }) {
  const { weak } = useCite(page, quote, false);
  const Tag = as;
  return <Tag className={`${className ?? ""}${weak ? " is-unverified" : ""}`}>{children}</Tag>;
}

/** Hook form for components that need the weak flag on their own element. */
export const useWeak = (page: unknown, quote: unknown) => useCite(page, quote, false).weak;

function Reg({ page, quote }: { page: unknown; quote: unknown }) {
  useCite(page, quote, true);
  return null;
}

/**
 * Counts citations that are not all on screen at once (a tree walks one cause at a time, a search
 * hides rows). Components that use it show their chips with register={false}.
 */
export function RegisterCites({ cites }: { cites: { page?: unknown; quote?: unknown }[] }) {
  return (
    <>
      {cites.map((c, i) => (
        <Reg key={i} page={c.page} quote={c.quote} />
      ))}
    </>
  );
}
