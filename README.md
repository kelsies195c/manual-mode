**Try it: https://main.d3cz7mk5luw3ev.amplifyapp.com**

# Manual Mode

**Don’t read the paperwork. Answer it.** Drop in a PDF (a tax form, a lease, a dishwasher manual, a rulebook) and Manual Mode streams the app that document should have been: an interview that fills in the real form, a troubleshooter, a rule lookup, a quiz. Every item cites its page, and every quote is checked against the PDF.

1. Open the ready-made **IRS Form W-4** app, answer its questions, and download the real W-4 with your answers in its own boxes.
2. Tap a question under **Ask** ("Can I still challenge this?"): the app opens the screen that answers it, with its page chip.
3. Drop in a PDF of your own, even a scan, and watch it build in named stages. The first tab is ready to use while the rest is written.

| Builds in named stages | Scans read in your browser | What changed in the new form |
|---|---|---|
| ![](docs/shots/v2/v2-live-planned-1440.png) | ![](docs/shots/v2/v2-ocr-page-1440.png) | ![](docs/shots/v2/v2-version-1440.png) |

- **20 real PDFs nobody tuned for** (forms, a lease, manuals up to 160 pages, a 1970s scan): all 20 build now (3 were refused before), 19 into a complete app. [docs/REAL-PDFS.md](docs/REAL-PDFS.md), rerun with `scripts/real-pdfs.sh`.
- **First usable screen in 4.1 s** (median over those PDFs; 19 of 20 under 10 s), and 93% of their quotes found in the PDF (88% before).
- **Fills the real form:** made-up answers land in the PDF's own boxes in all 10 fillable forms of the sweep; your details fill the next form.
- **Comes back:** every due date on your desk in one calendar file, and a newer version of a saved form opens with what changed ("$16,100 → $16,600" on the IRS's 2027 W-4 draft, `scripts/check-versions.sh`).

How it works, running it, hosting, the component library and the samples’ credits: [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md) (sources and licences: [samples/SOURCES.md](samples/SOURCES.md)). Demo video (1 min): https://youtu.be/h50NNhXipNo. Built for the Burn The Chat buildathon (OpenUI / Thesys), Application track.
