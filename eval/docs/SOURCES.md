# Robustness documents (evaluation only)

Real documents we did not write, used only by `scripts/eval.mts` to check that Manual Mode is not tuned to its own samples. They are not shown in the app or bundled into `public/`.

| File | What it is | Source (downloaded with curl, 2026-12-11) | License |
|---|---|---|---|
| `irs-fw4.pdf` | IRS Form W-4 (2026), Employee's Withholding Certificate, with its instructions and worksheets. 5 pages, ~26k characters. A real form with limits and worksheets (procedure). | https://www.irs.gov/pub/irs-pdf/fw4.pdf | Public domain: a work of the US federal government (17 U.S.C. § 105). |
| `lulzbot-sidekick-user-guide.pdf` | LulzBot TAZ SideKick 3D printer User Guide v1.2 (2022). 100 pages, ~112k characters, so it exercises the long-document path (per-page excerpts + search). | https://download.lulzbot.com/SideKick/Documents/SK_User_Guide.pdf | CC BY-SA 4.0, stated on page 4 of the guide ("Permission is granted to copy, distribute and/or modify this document under the terms of the Creative Commons ... (CC BY-SA 4.0)"). © LulzBot / FAME 3D, LLC. LulzBot is a registered trademark of FAME 3D, LLC. Unmodified. |
| `gift-of-the-magi.txt` | "The Gift of the Magi" by O. Henry (1905), a short story. Checks the honest "this is not a manual" fallback. The eval cuts it into ~2,500-character pages. | https://www.gutenberg.org/cache/epub/7256/pg7256.txt (Project Gutenberg eBook #7256) | Public domain in the US. The Project Gutenberg header, footer and license were removed (only the story text is kept), as the Project Gutenberg license allows for public-domain works. |

SHA-256:

```
92444d8856ce55d9e25dca8b6d1420634fc68b11e1ab1f760916ea29ddd312b2  irs-fw4.pdf
9ef45d18ff84f91cee609b584bac2a16299b00cb321474e771c2f520ffaf55b6  lulzbot-sidekick-user-guide.pdf
fcbbd771fa10e57340cbbbdd11d854e6d2bb11b8d8472b1dc505bdc9992f889d  gift-of-the-magi.txt
```
