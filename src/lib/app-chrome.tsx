"use client";
// What the workspace tells the generated app about its surroundings: whether it is streaming in,
// which section is being written, the pages each section cites, which sections the last edit
// changed, and where to put the contents rail and the phone tab strip.

import { createContext, useContext, useState } from "react";

export interface AppChrome {
  /** a new app is streaming in (not an edit): sections stack, parts print in */
  building: boolean;
  /** sections listed in root so far */
  partsTotal: number;
  /** index of the section the model is writing now */
  streamingSection: number | null;
  /** sorted pages cited inside each section */
  sectionPages: number[][];
  /** statement names of the sections and parts the last "Change it" touched */
  revisedSections: Set<string>;
  revisedParts: Set<string>;
  /** open the tab holding this section or part (nonce: ask again for the same one) */
  focus: { section?: string | null; part?: string | null; nonce: number } | null;
  /** a part to point at (Ask, compare view): pulses once. item = the entry to open in it (a rule's
   *  question, a code, a problem, an interview question's name); option = the interview choice that
   *  answers; closest = the app has no part that really answers the question */
  spot: { part: string; item?: string; type?: string; option?: string; closest?: boolean; nonce: number } | null;
  /** the app reports the parts it left out because they can't render */
  onShape?: (skipped: string[]) => void;
  /** manual | procedure | rulebook | other, for wording */
  docKind?: string;
  /** DOM slots outside the app sheet */
  railEl: HTMLElement | null;
  tabsEl: HTMLElement | null;
  /** opens the source drawer on a page without a quote */
  openPage: (page: number) => void;
  /** the app's title, for the step-mode header */
  appTitle?: string;
  /** back to the home screen */
  goHome?: () => void;
}

export const AppChromeContext = createContext<AppChrome>({
  building: false,
  partsTotal: 0,
  streamingSection: null,
  sectionPages: [],
  revisedSections: new Set(),
  revisedParts: new Set(),
  focus: null,
  spot: null,
  railEl: null,
  tabsEl: null,
  openPage: () => {},
});

export const useChrome = () => useContext(AppChromeContext);

/** "mm-enter" for parts that mount while the app is streaming in; nothing for parts already there. */
export function useEnter(): string {
  const { building } = useChrome();
  const [born] = useState(building);
  return born ? " mm-enter" : "";
}

/** "p. 7", "pp. 13–14", "pp. 5, 12": runs of consecutive pages; long lists collapse to first–last. */
export function pageRange(pages: number[]): string {
  if (!pages.length) return "";
  const runs: [number, number][] = [];
  for (const p of pages) {
    const last = runs[runs.length - 1];
    if (last && p === last[1] + 1) last[1] = p;
    else runs.push([p, p]);
  }
  const fmt = ([a, b]: [number, number]) => (a === b ? `${a}` : `${a}–${b}`);
  const body = runs.length <= 2 ? runs.map(fmt).join(", ") : `${pages[0]}–${pages[pages.length - 1]}`;
  return body;
}

export const ppLabel = (pages: number[]) => (pages.length === 1 ? `p. ${pages[0]}` : `pp. ${pageRange(pages)}`);
