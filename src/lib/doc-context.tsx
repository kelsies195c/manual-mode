"use client";
// What every generated component can reach: the document's pages, the quote matcher, the source
// drawer, and a registry of citations (so the pages column can light up cited pages).

import { createContext, useContext, useEffect, useMemo } from "react";
import type { DocData } from "./pdf";
import { createMatcher, type Matcher, type QuoteMatch } from "./verify";

export interface SourceRequest {
  quote: string;
  match: QuoteMatch;
}

export interface CiteRegistry {
  add(id: string, match: QuoteMatch): void;
  remove(id: string): void;
}

export interface DocContextValue {
  doc: DocData | null;
  matcher: Matcher;
  openSource(req: SourceRequest): void;
  cites: CiteRegistry;
}

const noop: DocContextValue = {
  doc: null,
  matcher: createMatcher([]),
  openSource: () => {},
  cites: { add: () => {}, remove: () => {} },
};

export const DocContext = createContext<DocContextValue>(noop);
export const useDoc = () => useContext(DocContext);

export function useMatcher(doc: DocData | null): Matcher {
  return useMemo(() => createMatcher(doc?.pages ?? []), [doc]);
}

let seq = 0;

/**
 * Verify one citation and register it while mounted. Returns the match; `weak` is true when the
 * quote could not be found (the owning item renders de-emphasized).
 */
export function useCite(page: unknown, quote: unknown): { match: QuoteMatch; weak: boolean; quote: string } {
  const { matcher, cites } = useDoc();
  const q = typeof quote === "string" ? quote : "";
  const p = typeof page === "number" ? page : typeof page === "string" && /^\d+$/.test(page) ? Number(page) : null;
  const match = useMemo(() => matcher.match(p, q), [matcher, p, q]);
  const id = useMemo(() => `c${++seq}`, []);
  useEffect(() => {
    if (match.status === "missing" && match.cited == null) return;
    cites.add(id, match);
    return () => cites.remove(id);
  }, [cites, id, match]);
  // A page with no quote can't be checked, so it is treated like a quote that wasn't found.
  return { match, weak: match.status === "not-found" || (match.status === "missing" && match.cited != null), quote: q };
}
