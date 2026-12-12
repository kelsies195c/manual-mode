"use client";
// Saved apps in IndexedDB: the merged OpenUI program, its $state, the extracted document and the PDF.
// Reopening a saved app makes no model call.

import type { DocData } from "./pdf";

export interface SavedApp {
  id: string;
  title: string;
  docKind: string;
  docName: string;
  program: string;
  state: Record<string, unknown>;
  doc: DocData;
  pdf: Blob;
  createdAt: number;
  updatedAt: number;
  /** quotes found / citations, when saved (for the shelf) */
  trust?: { found: number; total: number };
  /** section titles, when saved (for the shelf) */
  parts?: string[];
}

export type SavedSummary = Pick<SavedApp, "id" | "title" | "docKind" | "docName" | "updatedAt" | "trust" | "parts"> & { thumb: string | null; pages: number };

const DB = "manual-mode";
const STORE = "apps";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => {
      db.close();
      resolve(req.result);
    };
    t.onerror = () => {
      db.close();
      reject(t.error);
    };
  });
}

export const saveApp = (app: SavedApp) => tx("readwrite", (s) => s.put(app)).then(() => app.id);
export const loadApp = (id: string) => tx<SavedApp | undefined>("readonly", (s) => s.get(id));
export const deleteApp = (id: string) => tx("readwrite", (s) => s.delete(id)).then(() => undefined);

export async function listApps(): Promise<SavedSummary[]> {
  const all = await tx<SavedApp[]>("readonly", (s) => s.getAll());
  return all
    .map((a) => ({ id: a.id, title: a.title, docKind: a.docKind, docName: a.docName, updatedAt: a.updatedAt, trust: a.trust, parts: a.parts, thumb: a.doc.pages[0]?.thumb ?? null, pages: a.doc.pageCount }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export const newId = () => `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** Every saved app in full (the desk reads their programs, states and pages). */
export async function listFull(): Promise<SavedApp[]> {
  const all = await tx<SavedApp[]>("readonly", (s) => s.getAll());
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Change a saved app's state from outside the app (a tick on the desk), keeping the rest. */
export async function patchState(id: string, patch: Record<string, unknown>): Promise<SavedApp | null> {
  const app = await loadApp(id);
  if (!app) return null;
  const next = { ...app, state: { ...app.state, ...patch }, updatedAt: Date.now() };
  await saveApp(next);
  return next;
}
