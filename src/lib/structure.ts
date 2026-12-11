// The app's shape, enforced in code (the prompt asks for it; this makes sure of it): only real
// parts become tabs, a part shows up once, parts that can't render are left out of view (and
// counted), and there are at most five tabs (extra ones are gathered under "More").

export interface Node {
  type: "element";
  typeName: string;
  statementId?: string;
  props: Record<string, unknown>;
}

export interface Tab {
  title: string;
  node: Node;
  /** sections gathered into this tab when the app has more than MAX_TABS */
  more?: { title: string; node: Node }[];
}

export const MAX_TABS = 5;

const isNode = (v: unknown): v is Node => !!v && typeof v === "object" && (v as Node).type === "element" && typeof (v as Node).typeName === "string";
const titleOf = (n: Node) => (typeof n.props.title === "string" ? n.props.title : "");

export function shapeApp(raw: unknown, docKind: string, building: boolean): { tabs: Tab[]; skipped: string[] } {
  const skipped: string[] = [];
  const entries = (Array.isArray(raw) ? raw : []).filter(isNode);
  const sectionIds = new Set<string>();
  const inSections = new Set<string>();
  for (const e of entries)
    if (e.typeName === "Section")
      for (const c of Array.isArray(e.props.children) ? e.props.children : []) if (isNode(c) && c.statementId) inSections.add(c.statementId);

  const shown = new Set<string>();
  const out: { title: string; node: Node }[] = [];
  for (const e of entries) {
    if (e.typeName === "Section") {
      if (e.statementId && sectionIds.has(e.statementId)) continue; // listed twice in root
      if (e.statementId) sectionIds.add(e.statementId);
      const kids = Array.isArray(e.props.children) ? e.props.children : [];
      const others = kids.filter((c) => isNode(c) && c.typeName !== "DocReader");
      const keep = kids.filter((c): c is Node => {
        if (!isNode(c)) return false;
        if (c.statementId && shown.has(c.statementId)) return false; // already in an earlier tab
        // The raw reader belongs to documents that aren't manuals; next to real tools it is noise.
        if (c.typeName === "DocReader" && docKind !== "other" && others.length) return false;
        return true;
      });
      keep.forEach((c) => c.statementId && shown.add(c.statementId));
      // Still streaming: an empty section is just not written yet.
      if (!keep.length && !building) {
        // Its parts were dropped by the parser (or it never had any): nothing to show.
        if (!kids.length || kids.some((k) => !isNode(k))) skipped.push(`${e.statementId ?? "section"} (Section "${titleOf(e)}")`);
        continue;
      }
      out.push({ title: titleOf(e), node: keep.length === kids.length ? e : { ...e, props: { ...e.props, children: keep } } });
    } else {
      // A part placed straight in root: dropped when a section already shows it.
      if (e.statementId && (inSections.has(e.statementId) || shown.has(e.statementId))) continue;
      if (e.statementId) shown.add(e.statementId);
      out.push({ title: titleOf(e), node: e });
    }
  }
  if (out.length <= MAX_TABS || building) return { tabs: out, skipped };
  const head = out.slice(0, MAX_TABS - 1);
  const rest = out.slice(MAX_TABS - 1);
  return { tabs: [...head, { title: "More", node: rest[0].node, more: rest }], skipped };
}
