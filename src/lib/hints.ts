// Example requests shown as placeholders: "Change it" and "Compare with a chatbot". They follow what
// the app is (its kind and the tools it has) and what the document talks about, so the example is
// one this app could really take ("Track the pot" for a hand tracker without a pot), never a
// generic line that fits nothing.

const has = (program: string, type: string) => new RegExp(`=\\s*${type}\\(`).test(program);
const says = (program: string, re: RegExp) => re.test(program.replace(/^[^=]*=\s*\w+\(/gm, ""));

/** The statements of these component types. */
const statementsOf = (program: string, type: RegExp) => program.split("\n").filter((l) => new RegExp(`^\\s*\\w+\\s*=\\s*(?:${type.source})\\(`).test(l));
/** Does one of the Interview's questions (its wording or its options) match? */
const asks = (program: string, re: RegExp) => statementsOf(program, /Ask/).some((st) => re.test(st));

/** Words too general to be a topic ("vehicles", "conditions"). */
const GENERIC = new Set(
  "vehicles conditions systems drivers others persons people things details minutes seconds hours standards approaches lengths includes provides requires instructions products contents pages sections numbers letters examples parts items results answers questions options circumstances situations".split(" "),
);

/** The document's most frequent specific plural noun ("junctions", "motorways"), lower case. */
export function docTopic(docText: string): string | null {
  const counts = new Map<string, number>();
  for (const w of docText.toLowerCase().match(/\b[a-z]{6,}s\b/g) ?? []) if (!GENERIC.has(w) && !/(ss|us|is)$/.test(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 3 ? best[0] : null;
}

export function changeHint(program: string, kind: string, docText: string): string {
  const inDoc = (re: RegExp) => re.test(docText);
  if (has(program, "DocReader") || kind === "other") return "Add a short summary of each page";
  if (kind === "form") {
    if (has(program, "Interview")) {
      if (inDoc(/filing status/i) && !asks(program, /filing status|"\s*single\b/i)) return "Ask for my filing status too";
      if (inDoc(/\bauto-?renew|non-renewal/i) && !says(program, /renewal (checklist|reminder)/i)) return "Add a checklist before the renewal date";
      if (asks(program, /"(text|date)"/)) return "Add a checklist of what to send with the form";
      return "Ask the amount right after each yes";
    }
    return "Warn me when an amount is over the limit";
  }
  if (kind === "code") {
    const topic = docTopic(docText);
    if (has(program, "Quiz")) return topic ? `Add 5 harder questions on ${topic}` : "Add 5 harder questions";
    return topic ? `Add a practice quiz on ${topic}` : "Add a practice quiz";
  }
  if (kind === "rulebook") {
    if (has(program, "BettingTracker") && !statementsOf(program, /BettingTracker|BetRound/).some((st) => /\bpot\b/i.test(st))) return "Track the pot";
    if (has(program, "TurnTracker") && !says(program, /\bscor/i)) return "Add a score sheet for each round";
    if (!has(program, "Quiz")) return "Add a quiz on the rules for new players";
    return "Add the rules for a short game";
  }
  if (kind === "procedure") {
    if (inDoc(/mileage/i) && !says(program, /mileage/i)) return "Add a mileage line for my own car";
    if (!has(program, "Checklist")) return "Add a checklist of what to hand in";
    return "Show who approves each amount";
  }
  // manual
  if (!has(program, "Checklist")) return inDoc(/clean/i) ? "Add a checklist for daily cleaning" : "Add a checklist for first-time setup";
  if (!has(program, "TroubleshootTree") && !has(program, "CodeLookup")) return "Add a troubleshooter for common problems";
  if (inDoc(/clean/i) && !says(program, /clean/i)) return "Add a checklist for daily cleaning";
  return "Add a reminder for the next service";
}

const ASK_FALLBACK: Record<string, string> = {
  manual: "The light is blinking. What do I do?",
  procedure: "I spent $53 on dinner on a trip. What do I get back?",
  form: "Which lines do I fill in if I have two jobs?",
  code: "Which rules am I most likely to be tested on?",
  rulebook: "How do we set up for 3 players?",
  other: "What is this document about?",
};

/** A question the app can answer: one of its own rules or codes when it has them. */
export function askHint(program: string, kind: string): string {
  const rule = program.match(/^\s*\w+\s*=\s*Rule\(\s*"((?:[^"\\]|\\.){8,90})"/m)?.[1];
  if (rule && /\?$/.test(rule)) return rule.replace(/\\"/g, '"');
  const question = program.match(/^\s*\w+\s*=\s*Question\(\s*"((?:[^"\\]|\\.){8,90})"/m)?.[1];
  if (question && /\?$/.test(question)) return question.replace(/\\"/g, '"');
  return ASK_FALLBACK[kind] ?? ASK_FALLBACK.other;
}
