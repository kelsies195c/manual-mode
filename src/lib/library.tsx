// Manual Mode's OpenUI component library. The model builds every app from these components only.
// Arguments are positional: the key order of each props object is the order in the program.

import { createLibrary, defineComponent, reactive } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { Cite } from "../components/blocks/Cite";
import { CalloutView, DocReaderView, DocSearchView, ManualAppView, SectionParts, SectionView, TableView, TextView } from "../components/blocks/Layout";
import { TroubleshootTreeView } from "../components/blocks/Troubleshoot";
import { StepWizardView } from "../components/blocks/StepWizard";
import { ChecklistView } from "../components/blocks/Checklist";
import { CodeLookupView, RuleLookupView } from "../components/blocks/Lookup";
import { CalculatorView } from "../components/blocks/Calculator";
import { FormWizardView } from "../components/blocks/FormWizard";
import { TurnTrackerView } from "../components/blocks/TurnTracker";
import { QuizView } from "../components/blocks/Quiz";
import { InterviewView } from "../components/blocks/Interview";
import { BettingTrackerView } from "../components/blocks/BettingTracker";
import { DeadlineView } from "../components/blocks/Deadline";

const page = z.number().describe("page number from the [[pN]] marker");
const quote = z.string().describe("6-15 consecutive words copied exactly from that page (every word kept, no rewording)");
const formField = z
  .string()
  .optional()
  .describe("only when the document lists FILLABLE FIELDS: the key of the field this fills (e.g. \"f1_06\"), the one whose label is this line");
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const strs = (v: unknown) => (Array.isArray(v) ? v.map(str) : []);
const rows = (v: unknown) => (Array.isArray(v) ? v.map((r) => strs(r)) : []);

// ── Citations and text ──

const PageChip = defineComponent({
  name: "PageChip",
  description: "A standalone page citation. The app checks the quote against the PDF and opens the page on click.",
  props: z.object({ page, quote }),
  component: ({ props }) => <Cite page={props.page} quote={props.quote} />,
});

const Text = defineComponent({
  name: "Text",
  description: "One or two short sentences of plain text (an intro or a summary). Not for steps or rules: those need a cited component.",
  props: z.object({ content: z.string(), tone: z.enum(["body", "muted", "lead"]).optional() }),
  component: ({ props }) => <TextView content={str(props.content)} tone={props.tone} />,
});

const Callout = defineComponent({
  name: "Callout",
  description: "A boxed warning, tip or note from the document (safety warnings, important exceptions).",
  props: z.object({
    kind: z.enum(["warning", "tip", "note"]),
    title: z.string(),
    page: page.optional(),
    quote: quote.optional(),
    body: z.string().optional(),
  }),
  component: ({ props }) => <CalloutView kind={props.kind} title={str(props.title)} body={props.body} page={props.page} quote={props.quote} />,
});

const Table = defineComponent({
  name: "Table",
  description: "A small reference table copied from the document (limits by category, settings by level). rows are arrays of cell strings; the first cell of each row is its label.",
  props: z.object({
    title: z.string(),
    headers: z.array(z.string()),
    rows: z.array(z.array(z.string())),
    page: page.optional(),
    quote: quote.optional(),
  }),
  component: ({ props }) => <TableView title={str(props.title)} headers={strs(props.headers)} rows={rows(props.rows)} page={props.page} quote={props.quote} />,
});

// ── Troubleshooting ──

const Cause = defineComponent({
  name: "Cause",
  description: "One thing to check for a problem, phrased as a question, with the fix steps from the document.",
  props: z.object({ check: z.string(), fix: z.array(z.string()), page, quote }),
  component: () => null,
});

const Problem = defineComponent({
  name: "Problem",
  description: "A symptom the user can see, with its causes in the order the document lists them.",
  props: z.object({ symptom: z.string(), causes: z.array(Cause.ref), page: page.optional(), quote: quote.optional() }),
  component: () => null,
});

const TroubleshootTree = defineComponent({
  name: "TroubleshootTree",
  description:
    "Interactive troubleshooting: the user picks a symptom, then walks its causes one at a time (That fixed it / Still not working). fallback = what the document says to do when nothing works (e.g. contact service), with its page and quote.",
  props: z.object({
    title: z.string(),
    problems: z.array(Problem.ref),
    fallback: z.string().optional(),
    fallbackPage: page.optional(),
    fallbackQuote: quote.optional(),
  }),
  component: ({ props, statementId }) => (
    <TroubleshootTreeView title={str(props.title)} problems={props.problems} fallback={props.fallback} fallbackPage={props.fallbackPage} fallbackQuote={props.fallbackQuote} sid={statementId} />
  ),
});

// ── Procedures ──

const Step = defineComponent({
  name: "Step",
  description: "One step of a procedure: a short imperative title, optional detail, optional caution.",
  props: z.object({ title: z.string(), page, quote, detail: z.string().optional(), caution: z.string().optional() }),
  component: () => null,
});

const StepWizard = defineComponent({
  name: "StepWizard",
  description: "A procedure shown one step at a time with progress (setup, cleaning, descaling, submitting): 2 or more steps in the document's order (a single piece of advice is a Callout). doneText = one line shown when finished.",
  props: z.object({ title: z.string(), steps: z.array(Step.ref), doneText: z.string().optional(), current: reactive(z.any()).optional() }),
  component: ({ props, statementId }) => <StepWizardView title={str(props.title)} steps={props.steps} doneText={props.doneText} current={props.current} sid={statementId} />,
});

const CheckItem = defineComponent({
  name: "CheckItem",
  description: "One checklist line. group = optional heading that consecutive items share.",
  props: z.object({ label: z.string(), page, quote, group: z.string().optional() }),
  component: () => null,
});

const Checklist = defineComponent({
  name: "Checklist",
  description: "Tickable checklist; ticks are saved with the app. done = a $binding declared as \"\" (e.g. $setupDone = \"\").",
  props: z.object({
    title: z.string(),
    items: z.array(CheckItem.ref),
    done: reactive(z.any()).optional(),
    pick: z
      .string()
      .optional()
      .describe("when the groups are alternatives of one setup (one group per player count, tier or model), the question that picks one, e.g. \"How many players?\"; the app shows a picker and only the chosen group (groups named \"2 players\", \"3 players\"… get it automatically)"),
  }),
  component: ({ props, statementId }) => <ChecklistView title={str(props.title)} items={props.items} done={props.done} pick={props.pick} sid={statementId} />,
});

// ── Lookups ──

const Code = defineComponent({
  name: "Code",
  description: "One error/status code or indicator: the code exactly as displayed, what it means, what to do.",
  props: z.object({ code: z.string(), meaning: z.string(), action: z.string(), page, quote }),
  component: () => null,
});

const CodeLookup = defineComponent({
  name: "CodeLookup",
  description: "Searchable list of error codes, status lights or symbols. Include every code the document lists.",
  props: z.object({ title: z.string(), codes: z.array(Code.ref), placeholder: z.string().optional() }),
  component: ({ props, statementId }) => <CodeLookupView title={str(props.title)} codes={props.codes} placeholder={props.placeholder} sid={statementId} />,
});

const Rule = defineComponent({
  name: "Rule",
  description: "One rule as a question a user would ask (\"Can I …?\", \"What happens when …?\") and the document's answer, from the passage that explains it (what to do, how, the exceptions), with the numbers and times its quote prints and its yes or no (may / must not, renews / does not renew). quote = a whole sentence that says the answer (8+ words), never a heading, a label or an option a form offers to tick. A sign is asked by the caption printed under it, never by what it looks like. topic = optional short tag.",
  props: z.object({ question: z.string(), answer: z.string(), page, quote, topic: z.string().optional() }),
  component: () => null,
});

const RuleLookup = defineComponent({
  name: "RuleLookup",
  description: "Searchable rules Q&A (game rules, policy rules, FAQs, edge cases).",
  props: z.object({ title: z.string(), rules: z.array(Rule.ref), placeholder: z.string().optional() }),
  component: ({ props, statementId }) => <RuleLookupView title={str(props.title)} rules={props.rules} placeholder={props.placeholder} sid={statementId} />,
});

// ── Calculators and forms ──

const Option = defineComponent({
  name: "Option",
  description: "One choice of a SelectInput: the label shown and the value the formula reads (a number; a category name as a string also works, e.g. \"Tier 2\").",
  props: z.object({
    label: z.string(),
    value: z.union([z.number(), z.string()]),
    page: z.number().optional().describe("page of this choice's own row or sentence (optional)"),
    quote: z
      .string()
      .optional()
      .describe("this choice's own row copied exactly from that page, with the numbers the result shows (e.g. \"Very hard 181+ ppm H4 Every 150 brews or 4 weeks\"); the app shows it under the result while this choice is picked"),
  }),
  component: () => null,
});

const NumberInput = defineComponent({
  name: "NumberInput",
  description: "A number the user types. name = identifier used in the formula (letters, digits, _).",
  props: z.object({ name: z.string(), label: z.string(), unit: z.string().optional(), min: z.number().optional(), max: z.number().optional(), initial: z.number().optional() }),
  component: () => null,
});

const SelectInput = defineComponent({
  name: "SelectInput",
  description: "A choice from a list (e.g. a level or category from the document). name = identifier used in the formula.",
  props: z.object({ name: z.string(), label: z.string(), options: z.array(Option.ref) }),
  component: () => null,
});

const Calculator = defineComponent({
  name: "Calculator",
  description:
    "Computes one value from inputs with a rule stated in the document. For a lookup table (a value per level/category), use one SelectInput whose Option values ARE the table's numbers and formula = that input's name. Otherwise formula = expression over input names: + - * / ( ), comparisons, && ||, cond ? a : b, min() max() round(x, digits) ceil() floor(); strings in double quotes are allowed as results. The formula may only use the input names. Every constant must appear on the cited page (the app checks). page/quote = where the rule is.",
  props: z.object({
    title: z.string(),
    inputs: z.array(z.union([NumberInput.ref, SelectInput.ref])),
    formula: z.string(),
    resultLabel: z.string(),
    unit: z.string().optional(),
    page,
    quote,
  }),
  component: ({ props, statementId }) => (
    <CalculatorView title={str(props.title)} inputs={props.inputs} formula={str(props.formula)} resultLabel={str(props.resultLabel)} unit={props.unit} page={props.page} quote={props.quote} sid={statementId} />
  ),
});

const Field = defineComponent({
  name: "Field",
  description:
    "One form field. kind: text | number | date | select | yesno. options = choices for select. max = a cap the document states for this amount for everyone (numbers only); a cap that depends on a category (a tier, a region) is a FormRule instead. name = identifier used in FormRule conditions. page/quote only when the field has a max or options from the document; plain inputs (name, date, description) have none. A date is only recorded, never computed.",
  props: z.object({
    name: z.string(),
    label: z.string(),
    kind: z.enum(["text", "number", "date", "select", "yesno"]),
    options: z.array(z.string()).optional(),
    max: z.number().optional(),
    unit: z.string().optional(),
    page: page.optional(),
    quote: quote.optional(),
    help: z.string().optional(),
    field: formField,
  }),
  component: () => null,
});

const FormRule = defineComponent({
  name: "FormRule",
  description:
    "A rule shown in the review when its condition is true, e.g. who must approve. when = expression over this form's field names and numbers from the document (same syntax as Calculator formulas), e.g. amount > 500. No dates, no today(), no other names. quote = the table row or sentence that holds this rule's threshold (a row like \"Level 2  400 mL  Weekly\"), never the table's header row.",
  props: z.object({
    when: z.string(),
    message: z.string(),
    page,
    quote,
    capOf: z
      .string()
      .optional()
      .describe("when this rule is a cap on one number field (an amount over it is not paid), that field's name, e.g. \"meals\" for when = region == \"Tier 2\" && meals > 100; the review then says \"$20 over the $100 cap, reimbursed $100\""),
  }),
  component: () => null,
});

const FormWizard = defineComponent({
  name: "FormWizard",
  description: "A form the document asks the user to fill (a claim, a request, a registration): fields with the document's limits, then a review with the summary and the FormRules that apply.",
  props: z.object({ title: z.string(), fields: z.array(Field.ref), rules: z.array(FormRule.ref).optional(), submitLabel: z.string().optional() }),
  component: ({ props, statementId }) => <FormWizardView title={str(props.title)} fields={props.fields} rules={props.rules} submitLabel={props.submitLabel} sid={statementId} />,
});

// ── Games ──

const Phase = defineComponent({
  name: "Phase",
  description: "One phase of a turn, in order: name and a one-line summary of what the player does.",
  props: z.object({ name: z.string(), detail: z.string(), page, quote }),
  component: () => null,
});

const TurnTracker = defineComponent({
  name: "TurnTracker",
  description: "For games: players, round counter and the phases of a turn, stepped one at a time. minPlayers/maxPlayers from the rules. endCondition = how the game ends, with its page/quote.",
  props: z.object({
    title: z.string(),
    phases: z.array(Phase.ref),
    minPlayers: z.number().optional(),
    maxPlayers: z.number().optional(),
    endCondition: z.string().optional(),
    endPage: page.optional(),
    endQuote: quote.optional(),
    maxRounds: z.number().optional().describe("the last round when the rules fix the game length (e.g. 6 for \"the game ends after round 6\"); the tracker stops there and shows game over"),
    rotateFirst: z.boolean().optional().describe("true when the rules pass the first player (start player, first captain) on to the next player each round"),
  }),
  component: ({ props, statementId }) => (
    <TurnTrackerView
      title={str(props.title)}
      phases={props.phases}
      minPlayers={props.minPlayers}
      maxPlayers={props.maxPlayers}
      endCondition={props.endCondition}
      endPage={props.endPage}
      endQuote={props.endQuote}
      maxRounds={props.maxRounds}
      rotateFirst={props.rotateFirst}
      sid={statementId}
    />
  ),
});

// ── Forms that decide lines from answers ──

const Ask = defineComponent({
  name: "Ask",
  description:
    "One question of an Interview, in the form's order, asking a box's condition with the form's own words and counts. name = identifier the formulas read (Outcome formulas and showIf use this name, never the statement name like a1). kind: yesno | number | select (options = the form's own choices, each a whole choice as printed, e.g. its filing statuses; a \"tick only one\" list of grounds is one select; never pieces of one printed sentence like \"or\") | text (a detail the form asks for: a name, an address, a reference number) | date. showIf = optional condition over earlier answers (same syntax as Calculator formulas), e.g. jobs == \"Two\" or kids > 0; the question is skipped when false. A number left empty counts as 0. page/quote when the question is a line or rule of the document. group = the plain question of the step this box is asked in (\"Who are the two parties?\"): Asks with the same group are asked together on one card, and question is then the box's own short label (\"Provider's company name\"). example = a made-up example answer shown in the empty box (\"Acme Cloud Inc.\", \"12 months\").",
  props: z.object({
    name: z.string(),
    question: z.string(),
    kind: z.enum(["yesno", "number", "select", "text", "date"]),
    options: z.array(z.string()).optional(),
    showIf: z.string().optional(),
    help: z.string().optional(),
    unit: z.string().optional(),
    page: page.optional(),
    quote: quote.optional(),
    group: z.string().optional(),
    example: z.union([z.string(), z.number()]).optional(),
  }),
  component: () => null,
});

const Outcome = defineComponent({
  name: "Outcome",
  description:
    "One line the person writes on the form, computed from the answers with the document's own arithmetic. label = the line as the form names it (\"Step 3: dependents and other credits\"). formula over the Asks' name arguments (never their statement names), numbers from the cited page and cond ? a : b; a checkbox line is a yes/no condition (true = check the box); a detail line copies its text or date answer (formula = that Ask's name). Every constant must appear on the cited page (the app checks). showIf = optional, only when the line applies.",
  props: z.object({ label: z.string(), formula: z.string(), page, quote, unit: z.string().optional(), showIf: z.string().optional(), field: formField }),
  component: () => null,
});

const Interview = defineComponent({
  name: "Interview",
  description:
    "A form or worksheet whose lines depend on the person's situation (a tax form, an eligibility check, an application with worksheets): its questions one at a time, skipping those that don't apply, while the lines it fills (results) update beside them. doneText = one line shown at the end.",
  props: z.object({ title: z.string(), questions: z.array(Ask.ref), results: z.array(Outcome.ref), doneText: z.string().optional() }),
  component: ({ props, statementId }) => <InterviewView title={str(props.title)} questions={props.questions} results={props.results} doneText={props.doneText} sid={statementId} />,
});

// ── Practice ──

const Question = defineComponent({
  name: "Question",
  description:
    "One practice question about a fact of the document. choices = 3-4 short answers, the right one and plausible wrong ones (the document's other values or rules, never silly, never something the quote states); answer = the right choice copied exactly, saying what the quote says; explain = one sentence why; page/quote = the sentence that states the answer, about the thing the question asks (shown after answering). topic = optional short tag.",
  props: z.object({
    question: z.string(),
    choices: z.array(z.string()),
    answer: z.string(),
    explain: z.string(),
    page,
    quote,
    topic: z.string().optional(),
  }),
  component: () => null,
});

const Quiz = defineComponent({
  name: "Quiz",
  description:
    "Practice questions, one at a time, with a score and a saved list of mistakes to revise. Only for a document people are tested on or must know by heart (a highway code, an exam syllabus, safety rules); never for a form, a device manual or a procedure.",
  props: z.object({ title: z.string(), questions: z.array(Question.ref), intro: z.string().optional() }),
  component: ({ props, statementId }) => <QuizView title={str(props.title)} questions={props.questions} intro={props.intro} sid={statementId} />,
});

// ── Betting games ──

const BetRound = defineComponent({
  name: "BetRound",
  description: "One betting round of a hand, in order. firstToAct: \"blinds\" when the first player left of the blinds starts it (the first round of a blinds game), \"button\" when the first active player left of the button starts it. dealt = what is dealt before it (\"Three boardcards (the flop)\").",
  props: z.object({ name: z.string(), firstToAct: z.enum(["blinds", "button"]), page, quote, dealt: z.string().optional() }),
  component: () => null,
});

const BettingTracker = defineComponent({
  name: "BettingTracker",
  description:
    "For card games with a dealer button, blinds and betting rounds (poker): seats the players, places the button and the blinds, says whose turn it is, follows fold/check/call/bet/raise, closes each round and says who shows first. showdown/showPage/showQuote = the document's rule for who shows first; page/quote = where the document says who posts the blinds.",
  props: z.object({
    title: z.string(),
    rounds: z.array(BetRound.ref),
    minPlayers: z.number().optional(),
    maxPlayers: z.number().optional(),
    showdown: z.string().optional(),
    showPage: page.optional(),
    showQuote: quote.optional(),
    page: page.optional(),
    quote: quote.optional(),
  }),
  component: ({ props, statementId }) => (
    <BettingTrackerView
      title={str(props.title)}
      rounds={props.rounds}
      page={props.page}
      quote={props.quote}
      minPlayers={props.minPlayers}
      maxPlayers={props.maxPlayers}
      showdown={props.showdown}
      showPage={props.showPage}
      showQuote={props.showQuote}
      sid={statementId}
    />
  ),
});

// ── Reading ──

const DocReader = defineComponent({
  name: "DocReader",
  description: "Reads the extracted document page by page. Use it for documents that are not manuals, procedures or rulebooks.",
  props: z.object({ title: z.string() }),
  component: ({ props }) => <DocReaderView title={str(props.title)} />,
});

const DocSearch = defineComponent({
  name: "DocSearch",
  description: "Search box with page-cited results. query = a $binding; results = the search_doc Query's results field. Only when the search_doc tool is listed.",
  props: z.object({ title: z.string(), query: reactive(z.string()), results: z.any() }),
  component: ({ props }) => <DocSearchView title={str(props.title)} query={props.query} results={props.results} />,
});

// ── Dates ──

const Deadline = defineComponent({
  name: "Deadline",
  description:
    "A time limit the document sets for the person, shown as a due date with Add to calendar. label = what is due, as an action (\"Send the witness statement\"). rule = the time limit in the document's words. Two kinds, never mixed: (1) \"within 21 days of the notice\", \"no later than 30 days after\": days = that number (the app adds it to the start date; never compute a date yourself), from = the name of the date that starts it when the app asks for it (a Field of kind date of its FormWizard or an Ask of kind date of its Interview), page/quote = the sentence with its number of days. (2) \"by the date shown on the order\", \"before the date on your letter\": NO days (the date the person copies from the letter IS the due date), from = the date Ask where they enter that date, page/quote = the sentence that says \"by the date shown\". Without from, the person sets the date on the row. Only for a limit the document states; never invent one.",
  props: z.object({
    label: z.string(),
    rule: z.string(),
    days: z.number().optional(),
    from: z.string().optional(),
    page,
    quote,
  }),
  component: ({ props, statementId }) => (
    <DeadlineView label={str(props.label)} rule={str(props.rule)} days={props.days} from={props.from == null ? undefined : str(props.from)} page={props.page} quote={props.quote} sid={statementId} />
  ),
});

const blockRefs = [
  Interview.ref,
  Quiz.ref,
  BettingTracker.ref,
  StepWizard.ref,
  TroubleshootTree.ref,
  Checklist.ref,
  CodeLookup.ref,
  RuleLookup.ref,
  Calculator.ref,
  FormWizard.ref,
  TurnTracker.ref,
  Table.ref,
  Callout.ref,
  Text.ref,
  PageChip.ref,
  DocReader.ref,
  DocSearch.ref,
  Deadline.ref,
] as const;

const Section = defineComponent({
  name: "Section",
  description: "One tab of the app (e.g. \"Fix a problem\", \"Descale\", \"Daily use\"). title is 1-3 words. intro = optional one-line description.",
  props: z.object({ title: z.string(), children: z.array(z.union(blockRefs)), intro: z.string().optional() }),
  component: ({ props, renderNode, statementId }) => (
    <SectionView title={str(props.title)} intro={props.intro} sid={statementId}>
      <SectionParts parts={Array.isArray(props.children) ? props.children : []} render={renderNode} />
    </SectionView>
  ),
});

const ManualApp = defineComponent({
  name: "ManualApp",
  description:
    "The whole app. title = what the app is for (e.g. \"<Product> helper\"), subtitle = one line naming the source document. docKind: manual | procedure | form | code | rulebook | other (code = rules people must follow or are tested on, like a highway code). sections = 2-5 Sections, shown as tabs; the first tab is the person's main job.",
  props: z.object({
    title: z.string(),
    subtitle: z.string(),
    docKind: z.enum(["manual", "procedure", "form", "code", "rulebook", "other"]),
    sections: z.array(Section.ref),
  }),
  component: ({ props, renderNode }) => (
    <ManualAppView title={str(props.title)} subtitle={str(props.subtitle)} docKind={str(props.docKind)} sections={props.sections} renderSection={(n) => renderNode(n)} />
  ),
});

export const library = createLibrary({
  root: "ManualApp",
  components: [
    ManualApp,
    Section,
    TroubleshootTree,
    Problem,
    Cause,
    StepWizard,
    Step,
    Checklist,
    CheckItem,
    CodeLookup,
    Code,
    RuleLookup,
    Rule,
    Calculator,
    NumberInput,
    SelectInput,
    Option,
    FormWizard,
    Field,
    FormRule,
    TurnTracker,
    Phase,
    Interview,
    Ask,
    Outcome,
    Quiz,
    Question,
    BettingTracker,
    BetRound,
    Table,
    Callout,
    Text,
    PageChip,
    DocReader,
    DocSearch,
    Deadline,
  ],
  componentGroups: [
    { name: "App", components: ["ManualApp", "Section"] },
    {
      name: "Interactive tools (the heart of the app)",
      components: ["TroubleshootTree", "Problem", "Cause", "StepWizard", "Step", "Checklist", "CheckItem", "CodeLookup", "Code", "RuleLookup", "Rule"],
      notes: ["- Every Cause, Step, CheckItem, Code and Rule carries page and quote."],
    },
    {
      name: "Numbers",
      components: ["Calculator", "NumberInput", "SelectInput", "Option", "FormWizard", "Field", "FormRule"],
      notes: ["- Limits, rates and thresholds come only from the document; the quote must contain the number."],
    },
    {
      name: "Forms that decide lines",
      components: ["Interview", "Ask", "Outcome"],
      notes: ["- An Outcome's constants come only from its cited page; a checkbox line is a yes/no condition."],
    },
    { name: "Practice", components: ["Quiz", "Question"], notes: ["- Every Question carries the page and the document's words that give its answer."] },
    { name: "Games", components: ["TurnTracker", "Phase", "BettingTracker", "BetRound"] },
    { name: "Reference and text", components: ["Table", "Callout", "Text", "PageChip"] },
    { name: "Reading", components: ["DocReader", "DocSearch"] },
    { name: "Dates", components: ["Deadline"], notes: ["- A Deadline's days and page/quote come from the sentence that sets the limit; the app works out the date. \"By the date shown on <a letter>\" has no days."] },
  ],
});
