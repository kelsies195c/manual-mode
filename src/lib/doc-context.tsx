"use client";
// What every generated component can reach: the document's pages, the quote matcher, the source
// drawer, and a registry of citations (so the pages column, the contents rail and the trust meter
// can follow them).

import { createContext, useContext, useEffect, useMemo } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { DocData } from "./pdf";
import type { FormField } from "./form-fields";
import { createMatcher, type Matcher, type QuoteMatch } from "./verify";

export interface SourceRequest {
  quote: string;
  match: QuoteMatch;
  /** the citation that asked, so its chip can show as open */
  id?: string;
}

export interface CiteRegistry {
  add(id: string, match: QuoteMatch, section: number | null): void;
  remove(id: string): void;
}

export interface DocContextValue {
  doc: DocData | null;
  matcher: Matcher;
  openSource(req: SourceRequest): void;
  cites: CiteRegistry;
  /** id of the citation whose page is open in the source drawer */
  activeCite: string | null;
  /** the PDF's fillable fields ([] when it has none) */
  fields: FormField[];
  /** the original PDF file, for filling in (null until it is loaded) */
  pdfBytes(): ArrayBuffer | null;
  /** the open PDF, for page renders (pictures next to quotes); null until it is loaded */
  pdf?: PDFDocumentProxy | null;
}

const noop: DocContextValue = {
  doc: null,
  matcher: createMatcher([]),
  openSource: () => {},
  cites: { add: () => {}, remove: () => {} },
  activeCite: null,
  fields: [],
  pdfBytes: () => null,
};

export const DocContext = createContext<DocContextValue>(noop);
export const useDoc = () => useContext(DocContext);

/** Index of the Section (tab) a component is rendered in, so citations can be counted per section. */
export const SectionIndexContext = createContext<number | null>(null);

export function useMatcher(doc: DocData | null): Matcher {
  return useMemo(() => createMatcher(doc?.pages ?? []), [doc]);
}

let seq = 0;

/**
 * Verify one citation and register it while mounted. Returns the match; `weak` is true when the
 * quote could not be found (the owning item renders de-emphasized). Only the chip registers, so an
 * item that both greys itself out and shows a chip is counted once.
 */
export function useCite(page: unknown, quote: unknown, register = true): { match: QuoteMatch; weak: boolean; quote: string; id: string } {
  const { matcher, cites } = useDoc();
  const section = useContext(SectionIndexContext);
  const q = typeof quote === "string" ? quote : "";
  const p = typeof page === "number" ? page : typeof page === "string" && /^\d+$/.test(page) ? Number(page) : null;
  const match = useMemo(() => matcher.match(p, q), [matcher, p, q]);
  const id = useMemo(() => `c${++seq}`, []);
  useEffect(() => {
    if (!register || (match.status === "missing" && match.cited == null)) return;
    cites.add(id, match, section);
    return () => cites.remove(id);
  }, [cites, id, match, section, register]);
  // A page with no quote can't be checked, so it is treated like a quote that wasn't found.
  return { match, weak: match.status === "not-found" || (match.status === "missing" && match.cited != null), quote: q, id };
}
