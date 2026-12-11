"use client";
// The page chip: every cited item shows one. It verifies its quote against the PDF text and opens
// the source drawer on click.

import type { ReactNode } from "react";
import { useCite, useDoc } from "@/lib/doc-context";

export function Cite({ page, quote, compact }: { page: unknown; quote: unknown; compact?: boolean }) {
  const { openSource } = useDoc();
  const { match, quote: q } = useCite(page, quote);
  if (match.status === "missing" && match.cited == null) return null;
  const shown = match.page ?? match.cited;
  const label =
    match.status === "verified"
      ? `Page ${shown}, quote verified`
      : match.status === "moved"
        ? `Found on page ${shown} (cited as page ${match.cited})`
        : match.status === "missing"
          ? `Page ${shown}, no quote to check`
          : `Page ${shown}: quote not found in document`;
  return (
    <button
      type="button"
      className={`mm-chip mm-chip--${match.status}${compact ? " mm-chip--compact" : ""}`}
      onClick={(e) => {
        e.stopPropagation();
        openSource({ quote: q, match });
      }}
      title={q ? `${label}\n“${q}”` : label}
      aria-label={label}
    >
      <span className="mm-chip__mark" aria-hidden="true">
        {match.status === "verified" || match.status === "moved" ? "✓" : "?"}
      </span>
      <span className="mm-chip__page">p.&nbsp;{shown ?? "?"}</span>
      {match.status === "not-found" && !compact ? <span className="mm-chip__note">not found in document</span> : null}
      {match.status === "missing" && !compact ? <span className="mm-chip__note">no quote</span> : null}
    </button>
  );
}

/** A block of content owned by one citation: de-emphasized when the citation can't be verified. */
export function Cited({ page, quote, className, children, as = "div" }: { page: unknown; quote: unknown; className?: string; children: ReactNode; as?: "div" | "li" }) {
  const { weak } = useCite(page, quote);
  const Tag = as;
  return <Tag className={`${className ?? ""}${weak ? " is-weak" : ""}`}>{children}</Tag>;
}

/** Hook form for components that need the weak flag on their own element. */
export const useWeak = (page: unknown, quote: unknown) => useCite(page, quote).weak;
