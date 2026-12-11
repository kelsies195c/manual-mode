// Where the reader is, in the URL hash: "#app=sample:brewline&tab=care". Opening an app or a tab
// adds a history entry, so browser Back and Forward move between them and a reload reopens the app.

export interface Route {
  /** "sample:<name>" for a ready-made app, a saved app's id, "new" for an unsaved build */
  app: string | null;
  /** the open tab, as a slug of its title */
  tab: string | null;
}

let shown: string | null = null;
/** The app on screen, as the URL names it (set by the top level, read by the tabs). */
export const shownApp = () => shown;
export const setShownApp = (app: string | null) => {
  shown = app;
};

export const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export function readRoute(): Route {
  if (typeof window === "undefined") return { app: null, tab: null };
  const p = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  return { app: p.get("app") || null, tab: p.get("tab") || null };
}

function href(r: Route): string {
  if (!r.app) return window.location.pathname + window.location.search;
  const p = new URLSearchParams({ app: r.app });
  if (r.tab) p.set("tab", r.tab);
  return `#${p.toString().replace(/%3A/gi, ":")}`;
}

/** Go to a route: a new history entry, or `replace` the current one. Nothing when already there. */
export function setRoute(r: Route, replace = false) {
  const now = readRoute();
  if (now.app === r.app && now.tab === r.tab) return;
  window.history[replace ? "replaceState" : "pushState"](null, "", href(r));
}
