// The steps of an Interview as the person meets them: questions that share a group are one step,
// asked together at the place of the first of them; every other question is a step of its own.
// Shared by the Interview view, the route's repairs and the prebuild's gate, so all three count the
// same steps. Plus the test for a step's question: plain words to the person, not a printed label.

export function groupSteps<T>(items: T[], groupOf: (t: T) => string): { group: string; items: T[] }[] {
  const out: { group: string; items: T[] }[] = [];
  const by = new Map<string, { group: string; items: T[] }>();
  for (const t of items) {
    const g = groupOf(t).trim();
    const have = g ? by.get(g.toLowerCase()) : undefined;
    if (have) {
      have.items.push(t);
      continue;
    }
    const st = { group: g, items: [t] };
    if (g) by.set(g.toLowerCase(), st);
    out.push(st);
  }
  return out;
}

const flat = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Why a step's question is not a plain question to the person, or null when it is: it is the label the
 * form prints ("Cloud Service"), a printed lead-in or instruction ("The respondent, declares that: (tick
 * only one option)"), or not a question at all.
 */
export function plainProblem(head: string, printed: string[]): string | null {
  const h = head.trim();
  if (!h) return "no question";
  if (/\(\s*tick\b|\btick (?:only )?one\b|\bdeclares? that\b|\bplease (?:tick|print|complete)\b/i.test(h)) return "the form's printed instruction";
  if (/:\s*$/.test(h)) return "a printed label (it ends with a colon)";
  // a question, even one the form prints as such ("How was it paid?"), or a plain instruction ("Enter …")
  if (/\?\s*$/.test(h) || /^(?:step \S+:?\s+)?(?:enter|add|write|give|list|choose|pick|select|type|attach|tell us)\b/i.test(h)) return null;
  const f = flat(h);
  if (printed.some((p) => p && flat(p) === f)) return "the label the form prints";
  return "not a question";
}

/** Options of a choice that are not choices a person can read: a lone connector ("or"), a fragment starting mid-sentence ("x the fees …"). */
export function fragmentOptions(options: string[]): string[] {
  return options.filter((o) => {
    const t = o.trim();
    return !t || /^(?:or|and|of|to|the|a|an|x)$/i.test(t) || /^(?:x|or|and|of|to)\s/i.test(t) || /^the greater of$|^the lesser of$/i.test(t);
  });
}
