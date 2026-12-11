# Manual Mode sample documents

Three real documents everyone has fought with: a tax form, the rules of the road, poker night. None of them was written for Manual Mode, and all three may be copied and shared under the terms below. The home screen lists them from `public/samples/manifest.json`; `scripts/build-samples.sh` rebuilds the PDFs from the sources in `samples/src/`.

| PDF | Pages | Characters (pdf.js) | What it is |
|---|---:|---:|---|
| `irs-form-w4-2026.pdf` | 5 | ~25,700 | IRS Form W-4 (2026), Employee's Withholding Certificate, with its instructions and worksheets, unmodified |
| `highway-code-extract.pdf` | 27 | ~48,600 | The Highway Code (England, Scotland and Wales): rules 103 to 158, rules 226 to 237, light signals and traffic signs, printed from GOV.UK |
| `roberts-rules-of-poker-holdem.pdf` | 14 | ~42,700 | Robert's Rules of Poker, Version 11, by Robert Ciaffone: the introduction and Sections 3, 4, 5 and 14, word for word |

All three stay under the 60,000 characters the model reads whole (`FULL_DOC_CHARS`), so no part of them is excerpted.

## 1. IRS Form W-4 (2026)

- File: `irs-form-w4-2026.pdf`, downloaded on 2026-12-11 from https://www.irs.gov/pub/irs-pdf/fw4.pdf (PDF title "2026 Form W-4", 5 pages). Not modified. SHA-256 `92444d8856ce55d9e25dca8b6d1420634fc68b11e1ab1f760916ea29ddd312b2` (the same file as `eval/docs/irs-fw4.pdf`).
- License: public domain. It is a work of the United States federal government, which has no copyright protection under 17 U.S.C. § 105.
- Manual Mode is not affiliated with the IRS. The app helps fill the form; it is not tax advice.

## 2. The Highway Code (extract)

- File: `highway-code-extract.pdf`, printed with headless Chrome from `samples/src/highway-code/index.html`, which `samples/src/highway-code/fetch.mjs` writes from the official GOV.UK pages (through the GOV.UK Content API, which returns the same page body as the website), fetched on 2026-12-11:
  - https://www.gov.uk/guidance/the-highway-code/general-rules-techniques-and-advice-for-all-drivers-and-riders-103-to-158 (last updated on GOV.UK 2023-09-17)
  - https://www.gov.uk/guidance/the-highway-code/driving-in-adverse-weather-conditions-226-to-237 (2021-09-14)
  - https://www.gov.uk/guidance/the-highway-code/light-signals-controlling-traffic (2021-09-14)
  - https://www.gov.uk/guidance/the-highway-code/traffic-signs (2025-10-22)
- What was changed: links are shown as plain text; the "Download … (PDF)" boxes are left out; each sign image and its caption are laid out as one figure in a grid; images are downsampled to 150 dpi (Ghostscript) to keep the PDF at 1 MB. **One addition:** the "Typical stopping distances" diagram of rule 126 is an image on GOV.UK (and an image-only PDF at https://assets.publishing.service.gov.uk/media/65f97642aa9b760011fbda4e/the-highway-code-stopping-distances.pdf), so its figures are transcribed under the diagram as a table, labelled "the figures of the gov.uk diagram above, transcribed as text for this sample". Quotes about stopping distances are checked against that transcription.
- Why an extract: the whole Code (rules 1 to 307, signs, markings and annexes) is several times the 60,000 characters the model reads whole. The extract keeps the parts a theory test leans on most: speed limits, stopping distances, signals, lines and lane markings, lights, adverse weather, light signals and traffic signs.
- License: Open Government Licence v3.0 (GOV.UK footer: "All content is available under the Open Government Licence v3.0, except where otherwise stated"; © Crown copyright). The licence (https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/) allows copying, publishing, adapting and combining the information, provided you "acknowledge the source of the Information in your product or application by including or linking to any attribution statement specified by the Information Provider(s) and, where possible, provide a link to this licence; If the Information Provider does not provide a specific attribution statement, you must use the following: Contains public sector information licensed under the Open Government Licence v3.0."
- **Required attribution** (on the PDF's first page, here, in the README and on the home screen card): *Contains public sector information licensed under the Open Government Licence v3.0.* Source: The Highway Code, Department for Transport and Driver and Vehicle Standards Agency, https://www.gov.uk/guidance/the-highway-code. Manual Mode is not endorsed by DfT or DVSA, and this extract is not the official Highway Code.

## 3. Robert's Rules of Poker, Version 11 (Hold'em chapters)

- File: `roberts-rules-of-poker-holdem.pdf`, printed with headless Chrome from `samples/src/roberts-rules/index.html`, which `samples/src/roberts-rules/build-html.mjs` writes from `samples/src/roberts-rules/RobsPkrRules11.txt`.
- Source: `RobsPkrRules11.doc`, "Robert's Rules of Poker, Version 11", as published by the author, Robert (Bob) Ciaffone, on his own website pokercoach.us. The site now redirects to an unrelated betting site (the author died in 2022), so the file was downloaded from the Internet Archive's copy of the author's site: https://web.archive.org/web/20091014040607/http://www.pokercoach.us:80/RobsPkrRules11.doc (SHA-256 `3300e9d02a989cb1b769f42a7eafd57704542d2b42ca021e75b95a2d470de5be`; document properties: last saved by Bob Ciaffone, 2007-07-08). Version 11 is the latest version the archive holds from the author's site. `RobsPkrRules11.txt` is that file converted to text with LibreOffice, not edited.
- What was kept: the title, the author's introduction and permission notice, and Sections 3 (General Poker Rules), 4 (Button and Blind Use), 5 (Holdem) and 14 (No-limit and Pot-limit), word for word. Left out (the PDF says so): Sections 1, 2, 6 to 13, 15, 16, the glossary, and the cardroom's welcome paragraph. The rulebook has no hand-ranking chart in any section.
- License, quoted from the rulebook itself: "This rulebook may be copied or downloaded by anyone, provided it is not sold for profit without written permission from the author, and the name “Robert’s Rules of Poker” is used or credited. Excerpts of less than a full chapter may be used without restriction or credit. People are welcome to use these rules, and even put their own business name on them, but this does not give a person or business any rights other than to use the rules in their own establishment, or to make copies available to someone else with the same restrictions applied to the recipient as stated here. Anyone may make copies of these rules and distribute them at no charge to recipients as a business promotion without obtaining permission."
- How we comply: the extract is distributed free, never sold, and credited as "Robert's Rules of Poker" by Robert Ciaffone on the PDF, here, in the README and on the home screen card. (The separate "private games" edition, RobsPkrRulesHome.doc, says "It may not be used for any commercial purpose without the specific consent of Robert Ciaffone", so it is not used.)

## Rebuild

```bash
node samples/src/highway-code/fetch.mjs        # refresh the GOV.UK text (optional)
node samples/src/roberts-rules/build-html.mjs  # rewrite the poker extract HTML (optional)
./scripts/build-samples.sh                     # download the W-4, print the two extracts
```

`build-samples.sh` needs network (the IRS PDF and the GOV.UK images), Google Chrome at `/opt/google/chrome/chrome` (or `CHROME=`) and Ghostscript. It checks the W-4's SHA-256 and stops if the IRS has published a different file.
