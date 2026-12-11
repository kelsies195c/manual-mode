"use client";
// Component state that survives saving and reopening an app: stored in the Renderer's state
// (a $binding when the model passed one, otherwise a named field), serialized as JSON text.

import { useStateField } from "@openuidev/react-lang";
import { useCallback, useRef } from "react";

/**
 * `name` may list several keys: the value is read from the first that holds one and written to all.
 * Components pass [by statement id, by title], so a "Change it" that renames a part (same id) or
 * rebuilds it under a new id (same title) keeps the reader's ticks and inputs.
 */
export function usePersisted<T>(name: string | string[], binding: unknown, initial: T): [T, (next: T | ((prev: T) => T)) => void] {
  const names = Array.isArray(name) ? name : [name];
  // Hooks run in a fixed order: the $binding (when the model passed one), then each key by name.
  const bound = useStateField(names[0], binding);
  const byId = useStateField(names[0], undefined);
  const byTitle = useStateField(names[1] ?? names[0], undefined);
  const has = (f: { value: unknown }) => f.value != null && f.value !== "";
  const field = has(bound) ? bound : has(byId) ? byId : names[1] && has(byTitle) ? byTitle : bound;
  const writers: { setValue: (v: never) => void }[] = [bound, ...(bound.isReactive ? [byId] : []), ...(names[1] ? [byTitle] : [])];
  let value = initial;
  const raw = field.value as unknown;
  if (typeof raw === "string" && raw) {
    try {
      value = JSON.parse(raw) as T;
    } catch {
      value = initial;
    }
  } else if (raw && typeof raw === "object") value = raw as T;
  const latest = useRef(value);
  latest.current = value;
  const fieldRef = useRef(writers);
  fieldRef.current = writers;
  const set = useCallback((next: T | ((prev: T) => T)) => {
    const v = typeof next === "function" ? (next as (p: T) => T)(latest.current) : next;
    latest.current = v;
    const json = JSON.stringify(v);
    for (const f of fieldRef.current) (f.setValue as (v: string) => void)(json);
  }, []);
  return [value, set];
}

/** A stable key from a title, for naming a component's stored state. */
export const keyOf = (kind: string, title: unknown) =>
  `${kind}:${String(title ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`;

/** Keys for a part's stored state: by its statement id first, then by its title. */
export const keysOf = (kind: string, title: unknown, sid?: string | null): string[] => (sid ? [`${kind}#${sid}`, keyOf(kind, title)] : [keyOf(kind, title)]);
