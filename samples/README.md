# Manual Mode sample documents

These are the three source documents used by the Manual Mode demo. They are deliberately complete, text-based PDFs so the app can extract exact rules, values, steps, and quotations per page.

## Documents

- **Brewline C3 User Manual** (`brewline-c3-manual.pdf`, A4) — an appliance manual for a fictional home espresso machine, including setup, brewing, milk, maintenance, water-hardness intervals, a two-stage descale procedure, status lights, error codes E1–E9, troubleshooting, specifications, warranty, and service details.
- **Northwind Traders Travel & Expense Procedure** (`northwind-expense-procedure.pdf`, US Letter) — a fictional corporate procedure covering trip approval, transport, per diem, lodging limits, mileage, evidence, claim routing, currency conversion, controls, a worked claim, and FAQ.
- **Lantern Harbor Rulebook** (`lantern-harbor-rules.pdf`, A4) — the rules for a fictional 2–5 player board game, including components, player-count setup, turn phases, actions, contracts, lantern majorities, edge cases, scoring, and a one-page reference.

All company names, products, people, addresses, contact details, and game systems in these documents are fictional. Any resemblance to real entities is coincidental.

## Source and license

Print sources live in:

```text
samples/src/brewline-c3/
samples/src/northwind-expense/
samples/src/lantern-harbor/
```

The sample-document text is dedicated to the public domain under **CC0 1.0**; its source and generated files live in this same repository. The HTML, CSS, and original inline SVG diagrams follow the repository’s project license.

No external fonts, scripts, images, or CDNs are required. The layouts use system font stacks and inline SVG.

## Rebuild

From the repository root, run:

```bash
./scripts/build-samples.sh
```

The script requires Google Chrome at `/opt/google/chrome/chrome`. It prints one document at a time with headless Chrome and writes the three PDFs into `samples/`.

The source uses explicit print pages plus CSS `@page` sizing, page breaks, running section headers, and numbered footers. Expected page counts are:

| PDF | Pages |
|---|---:|
| `brewline-c3-manual.pdf` | 18 |
| `northwind-expense-procedure.pdf` | 11 |
| `lantern-harbor-rules.pdf` | 16 |

For a quick extraction check when Poppler is installed:

```bash
pdftotext -layout samples/brewline-c3-manual.pdf -
pdftotext -layout samples/northwind-expense-procedure.pdf -
pdftotext -layout samples/lantern-harbor-rules.pdf -
```
