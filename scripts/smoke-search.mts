// Smoke test for the long-document search (the app's Query tool), with no model call:
// 1. search_doc finds common words on the 100-page LulzBot guide, and every result snippet verifies
//    on its page (the result's page chip is word for word);
// 2. however the model wires the search tab (right, an undeclared $variable, a plain string, no
//    Query, no search tab at all), the route's guards leave a DocSearch whose query is a $binding the
//    search_doc Query reads, and running that Query with the lang-core query manager returns hits.
// Run: scripts/smoke-search.sh   (exit code 1 on any failure)

import path from "node:path";
import { createParser, createQueryManager, type LibraryJSONSchema } from "@openuidev/lang-core";
import spec from "../src/generated/spec.json";
import { applyGuards, enforceStructure } from "../src/app/api/build/structure";
import { searchDoc, makeToolProvider } from "../src/lib/tools";
import { createMatcher } from "../src/lib/verify";
import { splitStatements, statementNames } from "../src/lib/program-text";
import { readPages } from "./eval-pdf.mts";

const parser = createParser((spec as unknown as { schema: LibraryJSONSchema }).schema, "ManualApp");
const pages = await readPages(path.join(process.cwd(), "eval/docs/lulzbot-sidekick-user-guide.pdf"));
const doc = { name: "lulzbot-sidekick-user-guide.pdf", size: 0, pageCount: pages.length, pages: pages.map((p) => ({ ...p, items: [], width: 0, height: 0, thumb: "", scanned: !!p.scanned })), chars: 0 };
const matcher = createMatcher(pages);
let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};

// 1. The search itself.
for (const q of ["filament", "nozzle", "Z-offset", "cold pull", "Bed leveling"]) {
  const hits = searchDoc(doc as never, q);
  const verified = hits.filter((h) => matcher.match(h.page, h.snippet).status === "verified").length;
  check(hits.length > 0 && verified === hits.length, `search "${q}": ${hits.length} hits (pages ${hits.map((h) => h.page).join(", ")}), ${verified} snippets verified`);
}

// 2. The wiring, as the model may write it.
const base = `root = ManualApp("SideKick helper", "From the user guide", "manual", [fix, find])
fix = Section("Fix it", [codes])
codes = CodeLookup("Errors", [e1])
e1 = Code("MINTEMP", "No thermistor", "Check the wiring", 89, "Temperature dropping below 0°C")`;
const variants: Record<string, string> = {
  "as in the prompt": `find = Section("Search", [search])\n$q = ""\nhits = Query("search_doc", {query: $q}, {results: []})\nsearch = DocSearch("Search the document", $q, hits.results)`,
  "undeclared $variable": `find = Section("Search", [search])\n$q = ""\nhits = Query("search_doc", {query: $q}, {results: []})\nsearch = DocSearch("Search the document", $query, hits.results)`,
  "plain string query": `find = Section("Search", [search])\nhits = Query("search_doc", {query: ""}, {results: []})\nsearch = DocSearch("Search the document", "", hits.results)`,
  "no Query": `find = Section("Search", [search])\nsearch = DocSearch("Search the document", $q, results)`,
  "no search tab": `find = Section("Errors 2", [codes2])\ncodes2 = CodeLookup("More errors", [e1])`,
};
const tools = makeToolProvider(doc as never) as Record<string, (a: Record<string, unknown>) => Promise<unknown>>;
for (const [label, tail] of Object.entries(variants)) {
  const sent = splitStatements(`${base}\n${tail}`);
  const g = applyGuards(sent, { excerpt: true, docText: pages.map((p) => p.text).join("\n") });
  sent.push(...g.statements);
  sent.push(...enforceStructure(sent, { excerpt: true }).statements);
  const latest = new Map<string, string>();
  for (const st of sent) latest.set(statementNames(st)[0], st);
  const r = parser.parse([...latest.values()].join("\n"));
  const all: { typeName: string; props: Record<string, unknown> }[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object" && (v as { type?: string }).type === "element") {
      all.push(v as never);
      Object.values((v as { props: object }).props).forEach(walk);
    }
  };
  walk(r.root);
  const ds = all.find((n) => n.typeName === "DocSearch");
  const qv = (ds?.props.query as { k?: string; n?: string } | undefined)?.n;
  const ref = ((ds?.props.results as { obj?: { n?: string } } | undefined)?.obj)?.n;
  const stmt = r.queryStatements.find((q) => q.statementId === ref);
  const wired = !!qv && qv in r.stateDeclarations && !!stmt && JSON.stringify(stmt.argsAST).includes(`"n":"${qv}"`);
  let hits = 0;
  if (wired && stmt) {
    const qm = createQueryManager({ callTool: (name: string, args: Record<string, unknown>) => tools[name](args) } as never);
    qm.activate();
    const state: Record<string, unknown> = { ...r.stateDeclarations, [qv!]: "nozzle" };
    qm.evaluateStatements(r.queryStatements, { getState: (n: string) => state[n], resolveRef: (n: string) => qm.getResult(n), functions: {}, actions: {} } as never);
    for (let i = 0; i < 50 && !hits; i++) {
      await new Promise((res) => setTimeout(res, 10));
      hits = ((qm.getResult(stmt.statementId) as { results?: unknown[] } | null)?.results ?? []).length;
    }
    qm.dispose();
  }
  check(wired && hits > 0, `wiring "${label}": ${g.notes.join("; ") || "unchanged"} -> query ${qv ?? "none"}, results from ${ref ?? "none"}, "nozzle" gives ${hits} hits`);
}

console.log(failed ? `${failed} check(s) failed` : "all search checks passed");
process.exit(failed ? 1 : 0);
