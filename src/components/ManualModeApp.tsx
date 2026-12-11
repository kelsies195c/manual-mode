"use client";
// Top level: Home (drop a PDF, samples, saved apps) or the Workspace (build view -> app view).

import { useState } from "react";
import { Home } from "./Home";
import { Workspace, type WorkSource } from "./Workspace";

export function ManualModeApp() {
  const [source, setSource] = useState<WorkSource | null>(null);
  const [key, setKey] = useState(0);
  const open = (s: WorkSource) => {
    setSource(s);
    setKey((k) => k + 1);
    window.scrollTo(0, 0);
  };
  return source ? <Workspace key={key} source={source} onHome={() => setSource(null)} /> : <Home onOpen={open} />;
}
