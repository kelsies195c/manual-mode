# Motion

Manual Mode has one orchestrated moment: the app arriving while the model streams. Everything else is a direct answer to something the user did. All durations and curves are tokens in `tokens.css`; `prefers-reduced-motion` collapses them to 1 ms and stops every loop.

## Tokens

| Token | Value | Used for |
|---|---|---|
| `--mm-dur-press` | 90 ms | button and code-key press |
| `--mm-dur-hover` | 140 ms | hover, chip colour change |
| `--mm-dur-reveal` | 200 ms | checkbox tick, toggle, accordion |
| `--mm-dur-enter` | 360 ms | a streamed part enters |
| `--mm-dur-drawer` | 320 ms | source drawer / bottom sheet |
| `--mm-dur-light` | 520 ms | cited page lights up, highlighter sweep |
| `--mm-dur-verify` | 600 ms | page chip verifies |
| `--mm-stagger` | 70 ms | delay between children of one part |
| `--mm-ease-print` | `cubic-bezier(.32,.72,0,1)` | entrances: fast start, long settle |
| `--mm-ease-ink` | `cubic-bezier(.5,0,.1,1)` | highlighter stroke |
| `--mm-ease-out` | `cubic-bezier(.2,.8,.2,1)` | hovers, small changes |

## 1. Parts entering while streaming

Each OpenUI statement that completes becomes one part. Add `mm-enter` to its root when it mounts.

- **Effect (`@keyframes mm-print`)**: the part unmasks top to bottom (`clip-path: inset(0 0 100% 0)` to `inset(0)`) while rising 6 px and fading in. It reads like a line coming off a printer, not a card popping in.
- **Duration** 360 ms, `--mm-ease-print`.
- **Stagger**: children of the same part set `style="--mm-i: n"` (0, 1, 2...) and start `n × 70 ms` later. Cap `n` at 5; anything later enters with the last child.
- **Order**: never animate a part that is already on screen again. Incremental edits from "Change it" do not re-enter; changed parts get the revision bar instead (below).
- **While a section is still streaming** add `is-streaming` to `.mm-section`: its title shows a blinking blue block caret (0.9 s, `steps(1)`), unfinished lines use `.mm-streamline` (a pulsing 18 px rule before the text), and parts not yet started are skeleton lines (`.mm-skel`, 1.4 s shimmer). Remove `is-streaming` when the section's last statement closes; the caret simply disappears.
- **Scroll**: do not auto-scroll the app while the user is reading above the stream. If they are within 120 px of the bottom, keep the newest part in view with `scrollIntoView({block: 'nearest', behavior: 'smooth'})`.

## 2. The cited page lights up (build view)

The page column mirrors the citations as they arrive.

1. While text is being extracted, the page being read has `is-reading`: a soft blue scan band moves top to bottom over its thumbnail (1.1 s loop). Pages not yet read sit at 55 % opacity and partly desaturated.
2. When extraction finishes, every page gets `is-read` (full opacity, 520 ms fade).
3. When a streamed quote names a page, that page gets `is-lit`: it lifts 2 px, scales to 1.03 and gains the highlighter glow (`--mm-marker-glow`) over 520 ms with `--mm-ease-print`. A `.mm-page__band` is placed at the quote's position (`--mm-band-top`, `--mm-band-h` in % of page height) and sweeps in left to right (`mm-sweep`, 520 ms, `--mm-ease-ink`).
4. Only one page is lit at a time. When the next quote names another page, the previous page drops to `is-cited`: the glow fades, a 4 px highlighter strip stays along its bottom edge and its label shows the cite count.
5. Scroll the page column (not the window) so the lit page is centred: `pages.scrollTo({top: lit.offsetTop - pages.clientHeight/2 + lit.offsetHeight/2, behavior: 'smooth'})`. On phones the column is a horizontal strip; centre horizontally.

## 3. Page chip verify

A chip is born `is-pending` while its quote is still streaming (outline only, a short pulsing dash). When the quote is complete the app runs the fuzzy match against the page text:

- **Found**: swap `is-pending` for `is-verifying` for one run of `mm-chip-verify` (600 ms): the outline fills from grey to ink, passing through the highlighter tint at 40 %, and the blue tick draws in (`stroke-dasharray` 14, starts 120 ms in). Then drop `is-verifying`; the resting verified chip is the default `.mm-chip`.
- **Not found**: swap to `is-unverified` with no celebration: dashed grey border, "not found" label, and the item it belongs to is de-emphasised (`.is-unverified` on the item: 62 % opacity for checklist items, muted text for rules). Never animate a failure as if it were a success.
- The trust counter in the contents rail ("31 of 32 quotes found") updates as each chip settles; its meter segments fill left to right without animation.

## 4. Responses to the user

- **Source drawer**: opens from the right in 320 ms (`mm-drawer-in`: 32 px slide plus fade); the scrim fades in alongside. The highlight box on the page sweeps in 160 ms after the drawer settles. On phones the drawer is a bottom sheet (`mm-sheet-in`, 40 px rise). Close is instant on Escape, 200 ms otherwise.
- **Step wizard**: Next swaps the step body with a 200 ms crossfade and a 6 px rise for the incoming text; the progress segment fills to ink at the same time. Back reverses direction (6 px fall).
- **Checklist tick**: the check mark scales from 0 with `--mm-ease-print` (200 ms); text strikes through immediately.
- **Change it**: while applying, the box border turns blue and the note line pulses. Parts that changed get `.mm-revised`: a 3 px blue bar in the left margin fades in over 520 ms and stays until the next edit. The rest of the app does not move.
- **Saved toast**: rises 8 px and fades in (200 ms), stays 4 s, leaves in 160 ms.

## Do not

- Animate hover on every card, or fade-and-slide every section on scroll.
- Loop anything once streaming has finished (the caret, scan band and pulses stop).
- Move layout under the user's finger: entering parts push content below them, never above the current scroll position.
