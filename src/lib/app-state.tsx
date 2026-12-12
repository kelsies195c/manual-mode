"use client";
// The open app's whole state (every part's answers and ticks), for the few parts that read another
// part's answers: a Deadline whose start date is a date the person entered in a form. The workspace
// feeds it from the Renderer's state updates; readers re-render only when what they read changes.

import { createContext, useContext, useSyncExternalStore } from "react";

export interface AppStateStore {
  get(): Record<string, unknown>;
  set(s: Record<string, unknown>): void;
  subscribe(fn: () => void): () => void;
}

export function createAppStateStore(initial: Record<string, unknown> = {}): AppStateStore {
  let state = initial;
  const subs = new Set<() => void>();
  return {
    get: () => state,
    set(s) {
      state = s;
      subs.forEach((f) => f());
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

const empty = createAppStateStore();
export const AppStateContext = createContext<AppStateStore>(empty);

/** A value read from the app's state; `pick` must return a primitive (compared with ===). */
export function useAppStateValue<T extends string | number | boolean | null>(pick: (s: Record<string, unknown>) => T): T {
  const store = useContext(AppStateContext);
  return useSyncExternalStore(
    store.subscribe,
    () => pick(store.get()),
    () => pick({}),
  );
}
