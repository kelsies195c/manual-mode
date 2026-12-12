# Manual Mode sample documents

Real paperwork, filled back, and the rules you play by: a tax form, a SaaS contract, a court form and poker night. None of them was written for Manual Mode, and all four may be copied and shared under the terms below. The home screen lists them from `public/samples/manifest.json`; `scripts/build-samples.sh` rebuilds the PDFs (it downloads the three published PDFs and checks their SHA-256).

| PDF | Pages | Characters (pdftotext) | What it is |
|---|---:|---:|---|
| `irs-form-w4-2026.pdf` | 5 | ~25,900 | IRS Form W-4 (2026), Employee's Withholding Certificate, with its instructions and worksheets, unmodified (fillable) |
| `common-paper-csa-v1.0.pdf` | 9 | ~40,600 | Common Paper Cloud Service Agreement, Version 1.0: Cover Page (fillable) and Standard Terms, unmodified |
| `hmcts-te13-unpaid-penalty-charge.pdf` | 5 | ~6,200 | HMCTS form TE13, Witness statement – unpaid penalty charge (10.26), unmodified (fillable), plus one page with the GOV.UK "How to challenge" text |
| `roberts-rules-of-poker-holdem.pdf` | 14 | ~43,100 | Robert's Rules of Poker, Version 11, by Robert Ciaffone: the introduction and Sections 3, 4, 5 and 14, word for word |

All four stay under the 60,000 characters the model reads whole (`FULL_DOC_CHARS`), so no part of them is excerpted.

## 1. IRS Form W-4 (2026)

- File: `irs-form-w4-2026.pdf`, downloaded on 2026-12-11 from https://www.irs.gov/pub/irs-pdf/fw4.pdf (PDF title "2026 Form W-4", 5 pages). Not modified. SHA-256 `92444d8856ce55d9e25dca8b6d1420634fc68b11e1ab1f760916ea29ddd312b2` (the same file as `eval/docs/irs-fw4.pdf`).
- License: public domain. It is a work of the United States federal government, which has no copyright protection under 17 U.S.C. § 105.
- Manual Mode is not affiliated with the IRS. The app helps fill the form; it is not tax advice.

## 2. Common Paper Cloud Service Agreement, Version 1.0

- File: `common-paper-csa-v1.0.pdf`, downloaded on 2026-12-12 from https://commonpaper.com/standards/cloud-service-agreement/1.0/cover-page-and-standard-terms-pdf (which redirects to https://commonpaper.com/wp-content/uploads/2022/07/Common-Paper-Cloud-Service-Agreement-v1-cover-page-and-standard-terms.pdf). 9 pages: the Cover Page with its fillable fields (pages 1-4) and the Standard Terms (pages 5-9). Not modified. SHA-256 `8e43ea4ac50463644cf9af7ad63b72a511db0b97e087ace8992864c4676f8f57`.
- License: Creative Commons Attribution 4.0 International (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/. The evidence, as read on 2026-12-12:
  - every page of the PDF ends with "Common Paper Cloud Service Agreement (Version 1.0) free to use under CC BY 4.0.";
  - https://commonpaper.com/standards/cloud-service-agreement/ says "Common Paper agreements are free to use and modify under CC BY 4.0" and "All Common Paper agreements are released under the Creative Commons CC BY 4.0 license, which enables you to use the agreements in any way, as long as you leave in the attribution";
  - https://commonpaper.com/standards/cloud-service-agreement/1.0/ says "Version 1.0 • Released February 4, 2022" and that it is "available for free under the CC BY 4.0 Creative Commons license".
- **Attribution** (here, in the README and on the home screen card): *Common Paper Cloud Service Agreement (Version 1.0), © Common Paper, Inc., https://commonpaper.com/standards/cloud-service-agreement/, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Not modified.* The filled copies the app produces keep the attribution footer on every page; the app only writes into the Cover Page's own form fields.
- Manual Mode is not affiliated with Common Paper. The app helps fill the cover page and find clauses; it is not legal advice.

## 3. HMCTS form TE13 (Witness statement – unpaid penalty charge)

- Form: `TE13_1026_save.pdf`, downloaded on 2026-12-12 from https://assets.publishing.service.gov.uk/media/6acc97d5a57ddfe32196aaa1/TE13_1026_save.pdf, linked from the GOV.UK page "Apply to challenge a traffic enforcement order: Form TE13" (HM Courts & Tribunals Service, https://www.gov.uk/government/publications/apply-to-challenge-a-traffic-enforcement-order-form-te13, first published 14 October 2026, last updated 6 November 2026). PDF title "TE13 - Witness statement – unpaid penalty charge", 4 pages, 43 fillable fields, footer "TE13 Witness statement – unpaid penalty charge (10.26)" and "©Crown copyright 2026". SHA-256 of the form `f3dfcc80a41a813b6a363229c73e190368bc1a527cccc1142eed589e0c60992c`.
- File: `hmcts-te13-unpaid-penalty-charge.pdf` = that form, pages 1-4 unchanged (its fields kept), plus **one added page 5**, printed with headless Chrome from `samples/src/te13/index.html`. Page 5 copies the "How to challenge" text of the GOV.UK page word for word ("Use this form to challenge a court order (‘order of recovery’) within 21 days.", the Traffic Enforcement Centre's address and email, "You may be able to get more time to challenge an order of recovery."), so the 21-day time limit can be cited from the PDF. It is headed "Added to this sample by Manual Mode: not part of form TE13" and names its source. The pages are joined with `qpdf`. SHA-256 of the sample `a0841d6c8d55f2c6a3374b3f06025651449954bcabf7f4f08bcb63effa505b00`.
- License: Open Government Licence v3.0 (GOV.UK footer: "All content is available under the Open Government Licence v3.0, except where otherwise stated"; © Crown copyright). The licence (https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/) allows copying, publishing, adapting and combining the information, provided you acknowledge the source with the attribution statement: "Contains public sector information licensed under the Open Government Licence v3.0."
- **Required attribution** (on page 5 of the PDF, here, in the README and on the home screen card): *Contains public sector information licensed under the Open Government Licence v3.0.* Source: form TE13, HM Courts & Tribunals Service, https://www.gov.uk/government/publications/apply-to-challenge-a-traffic-enforcement-order-form-te13. Manual Mode is not endorsed by HMCTS; it helps fill the form and is not legal advice.

## 4. Robert's Rules of Poker, Version 11 (Hold'em chapters)

- File: `roberts-rules-of-poker-holdem.pdf`, printed with headless Chrome from `samples/src/roberts-rules/index.html`, which `samples/src/roberts-rules/build-html.mjs` writes from `samples/src/roberts-rules/RobsPkrRules11.txt`.
- Source: `RobsPkrRules11.doc`, "Robert's Rules of Poker, Version 11", as published by the author, Robert (Bob) Ciaffone, on his own website pokercoach.us. The site now redirects to an unrelated betting site (the author died in 2022), so the file was downloaded from the Internet Archive's copy of the author's site: https://web.archive.org/web/20091014040607/http://www.pokercoach.us:80/RobsPkrRules11.doc (SHA-256 `3300e9d02a989cb1b769f42a7eafd57704542d2b42ca021e75b95a2d470de5be`; document properties: last saved by Bob Ciaffone, 2007-07-08). Version 11 is the latest version the archive holds from the author's site. `RobsPkrRules11.txt` is that file converted to text with LibreOffice, not edited.
- What was kept: the title, the author's introduction and permission notice, and Sections 3 (General Poker Rules), 4 (Button and Blind Use), 5 (Holdem) and 14 (No-limit and Pot-limit), word for word. Left out (the PDF says so): Sections 1, 2, 6 to 13, 15, 16, the glossary, and the cardroom's welcome paragraph. The rulebook has no hand-ranking chart in any section.
- License, quoted from the rulebook itself: "This rulebook may be copied or downloaded by anyone, provided it is not sold for profit without written permission from the author, and the name “Robert’s Rules of Poker” is used or credited. Excerpts of less than a full chapter may be used without restriction or credit. People are welcome to use these rules, and even put their own business name on them, but this does not give a person or business any rights other than to use the rules in their own establishment, or to make copies available to someone else with the same restrictions applied to the recipient as stated here. Anyone may make copies of these rules and distribute them at no charge to recipients as a business promotion without obtaining permission."
- How we comply: the extract is distributed free, never sold, and credited as "Robert's Rules of Poker" by Robert Ciaffone on the PDF, here, in the README and on the home screen card. (The separate "private games" edition, RobsPkrRulesHome.doc, says "It may not be used for any commercial purpose without the specific consent of Robert Ciaffone", so it is not used.)

## Rebuild

```bash
node samples/src/roberts-rules/build-html.mjs  # rewrite the poker extract HTML (optional)
./scripts/build-samples.sh                     # download the W-4, the CSA and TE13; print TE13's page 5 and the poker extract
```

`build-samples.sh` needs network, Google Chrome at `/opt/google/chrome/chrome` (or `CHROME=`) and qpdf. It checks the SHA-256 of each downloaded PDF and stops if a publisher has put out a different file.
