# Manual Mode design system

## Rationale

1. The app should feel like the document became usable: a printed sheet (`--mm-sheet`) on an uncoated-paper desk (`--mm-paper`), ink-black type, hairline and 2 px printed rules.
2. One accent, blue pencil `#2a44c6`, marks only what you act on or where you are: primary buttons, current step, current player, current band.
3. Highlighter yellow `#ffd23f` is reserved for citations: quoted text, the lit page, the open chip. It never decorates.
4. The page chip is the signature: a small tab with a folded-corner page glyph. Verified is solid ink with a blue tick; not found is dashed grey and de-emphasises its item.
5. One typeface, Archivo (OFL), used along its width axis: 114 % wide and heavy for titles and step numbers, 100 % for text, 84 % condensed for meta, chips and table heads. IBM Plex Mono only for codes the machine shows (E1–E9).
6. Structure carries information: page ranges in a dotted-leader contents rail, numbers only where the content is a real sequence (steps, phases, rounds, approval order).
7. Radii follow hierarchy (chip 3, control 7, panel 10, sheet 14); shadows are paper on a desk, never floating cards.
8. Built for standing next to the machine: 44 px minimum targets, step mode with Back and Done under the thumb, the source drawer becomes a bottom sheet on phones.
9. Motion has one orchestrated moment (parts printing in while the cited page lights up); everything else answers a user action. See `motion.md`.
10. Honest by default: every state has a designed failure (not found, not a manual, no text, parse error), written as direction, not apology.

## Applying it

- Import `design/tokens.css` then `design/components.css` once at the app root (Next.js: in `app/layout.tsx` or `globals.css`) and copy `design/fonts/` next to `tokens.css` so the relative `url("fonts/...")` paths resolve (or rewrite them to `/fonts/...` under `public/`). Put `class="mm-root"` on `<body>`.
- Components map one to one: `ManualApp` is `.mm-app` (+ `.mm-app__head`, `.mm-app__body`), `Section` is `.mm-section`, `TroubleshootTree` `.mm-tree`, `StepWizard` `.mm-wizard` + `.mm-step`, `Checklist` `.mm-checklist`, `CodeLookup` `.mm-codes`, `Calculator` `.mm-calc`, `FormWizard` `.mm-form` + `.mm-limit`, approval routing `.mm-route` + `.mm-bands`, `RuleLookup` `.mm-rules` + `.mm-rule`, `TurnTracker` `.mm-turns`, `Callout` `.mm-callout--{danger,warning,tip,note}`, `PageChip` `.mm-chip` (+ `.mm-quote`, `.mm-cite`).
- State is a class or ARIA attribute, never a new class name: `is-streaming`, `is-pending`, `is-verifying`, `is-unverified`, `is-active`, `is-done`, `is-error`, `is-empty`, `aria-pressed`, `aria-current`, `aria-checked`. `design/mockups/states.html` shows every one.
- Screens: home `mockups/home.html` (phone: `home-mobile.html`), build `build.html` (`.mm-build` shell, `.mm-pages`, `.mm-status`), app `app-*.html` (`.mm-appview`, `.mm-contents`, `.mm-change`), source `source-drawer.html` (`.mm-drawer` with `.mm-hl` positioned by `--x --y --w --h` in % of the page image), step mode `app-brewline-mobile.html` (`.mm-focus`, `.mm-actionbar`), compare `compare-chat.html`.
- Use only tokens in new CSS. If a value is missing, add a token rather than a literal.
- When every item in a checklist group cites the same page, show one chip in the group head instead of one per row.
- Screenshots of every mockup at 1440×900 and 390×844 are in `design/shots/`, with `sheet.png` as the overview.
