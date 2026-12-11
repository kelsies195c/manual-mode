"use client";
// Component state that survives saving and reopening an app: stored in the Renderer's state
// (a $binding when the model passed one, otherwise a named field), serialized as JSON text.

import { useStateField } from "@openuidev/react-lang";
import { useCallback, useRef } from "react";

export function usePersisted<T>(name: string, binding: unknown, initial: T): [T, (next: T | ((prev: T) => T)) => void] {
  const field = useStateField(name, binding);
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
  const fieldRef = useRef(field);
  fieldRef.current = field;
  const set = useCallback((next: T | ((prev: T) => T)) => {
    const v = typeof next === "function" ? (next as (p: T) => T)(latest.current) : next;
    latest.current = v;
    fieldRef.current.setValue(JSON.stringify(v));
  }, []);
  return [value, set];
}

/** A stable key from a title, for naming a component's stored state. */
export const keyOf = (kind: string, title: unknown) =>
  `${kind}:${String(title ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`;
