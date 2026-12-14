"use client";
// Top level: Home (drop a PDF, samples, saved apps) or the Workspace (build view -> app view).
// The open app is in the URL (see lib/route), so Back, Forward and reload work.

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchPrebuilt } from "@/lib/prebuilt";
import { readRoute, setRoute, setShownApp } from "@/lib/route";
import { loadApp } from "@/lib/store";
import { Home } from "./Home";
import { Workspace, type OpenAt, type WorkSource } from "./Workspace";

/** The URL name of an app: ready-made apps by sample, saved apps by id, unsaved builds as "new". */
const routeId = (s: WorkSource) => (s.kind === "prebuilt" ? `sample:${s.prebuilt.sample}` : s.kind === "saved" ? s.app.id : "new");

/** Reopen the app a URL names, with no model call. Null when it can't be (an unsaved build, a deleted app). */
async function restore(app: string): Promise<WorkSource | null> {
  try {
    if (app.startsWith("sample:")) {
      const name = app.slice("sample:".length);
      const manifest = (await (await fetch("/samples/manifest.json")).json()) as { samples?: { file: string; prebuilt?: string }[] };
      const sample = manifest.samples?.find((s) => s.prebuilt === `${name}.json`);
      if (!sample?.prebuilt) return null;
      const [res, prebuilt] = await Promise.all([fetch(`/samples/${sample.file}`), fetchPrebuilt(sample.prebuilt)]);
      if (!res.ok || !prebuilt) return null;
      return { kind: "prebuilt", name: sample.file, bytes: await res.arrayBuffer(), prebuilt };
    }
    if (app === "new") return null;
    const saved = await loadApp(app);
    return saved ? { kind: "saved", app: saved } : null;
  } catch {
    return null;
  }
}

export function ManualModeApp() {
  const [source, setSource] = useState<WorkSource | null>(null);
  const [key, setKey] = useState(0);
  const [at, setAt] = useState<OpenAt | undefined>(undefined);
  // Until the URL's app is reopened (or found gone), show nothing rather than flash the home screen.
  const [restoring, setRestoring] = useState(true);
  const current = useRef<string | null>(null);

  const show = useCallback((s: WorkSource | null) => {
    current.current = s ? routeId(s) : null;
    setShownApp(current.current);
    setSource(s);
    if (s) setKey((k) => k + 1);
    window.scrollTo(0, 0);
  }, []);

  // Follow the URL: on load and on Back/Forward.
  useEffect(() => {
    let alive = true;
    const follow = async () => {
      const { app } = readRoute();
      if (app === current.current) return;
      if (!app) return show(null);
      const s = await restore(app);
      if (!alive) return;
      if (s) {
        setAt(undefined);
        show(s);
      }
      else {
        setRoute({ app: null, tab: null }, true);
        show(null);
      }
    };
    void follow().finally(() => alive && setRestoring(false));
    const onPop = () => void follow();
    window.addEventListener("popstate", onPop);
    return () => {
      alive = false;
      window.removeEventListener("popstate", onPop);
    };
  }, [show]);

  const open = (s: WorkSource, where?: OpenAt) => {
    setRoute({ app: routeId(s), tab: null });
    setAt(where);
    show(s);
  };
  const home = () => {
    setAt(undefined);
    setRoute({ app: null, tab: null });
    show(null);
  };
  // Saving a build (Manual Mode saves each one when it finishes) gives it a name the URL can reopen.
  const saved = (id: string) => {
    current.current = id;
    setShownApp(id);
    setRoute({ app: id, tab: readRoute().tab }, true);
  };

  // "Unsave" right after a build: the URL names an unsaved build again.
  const unsaved = () => {
    current.current = "new";
    setShownApp("new");
    setRoute({ app: "new", tab: readRoute().tab }, true);
  };

  if (restoring && !source) return null;
  // Open a saved app from inside another (the "what changed" note links to the saved version).
  const openSaved = async (id: string) => {
    const app = await loadApp(id);
    if (app) open({ kind: "saved", app });
  };
  return source ? <Workspace key={key} source={source} at={at} onHome={home} onSaved={saved} onUnsaved={unsaved} onOpenSaved={(id) => void openSaved(id)} /> : <Home onOpen={open} />;
}
