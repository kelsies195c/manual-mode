// Writes samples/src/roberts-rules/index.html: the Hold'em chapters of Robert's Rules of Poker,
// Version 11, by Robert Ciaffone, word for word.
// RobsPkrRules11.txt is the text of the author's own RobsPkrRules11.doc (pokercoach.us, archived by
// the Internet Archive on 2009-10-14), converted with LibreOffice and not edited.
// Kept: the title, the author's introduction and permission notice, and the chapters a home Hold'em
// game needs (Section 3 General Poker Rules, Section 4 Button and Blind Use, Section 5 Holdem,
// Section 14 No-limit and Pot-limit). Left out: the cardroom, stud, draw, lowball, tournament,
// explanation and glossary chapters (the PDF says so).
//
// Run: node samples/src/roberts-rules/build-html.mjs   (then scripts/build-samples.sh)

import fs from "node:fs";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname);
const lines = fs.readFileSync(path.join(here, "RobsPkrRules11.txt"), "utf8").replace(/^﻿/, "").split(/\r?\n/);
const KEEP = [3, 4, 5, 14];

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const isSection = (l) => /^SECTION \d+\s*-/.test(l);
const isHeading = (l) => /^[A-Z][A-Z ’'-]{3,}$/.test(l.trim());

// the front matter: everything before the table of contents, minus the cardroom's own welcome
const front = [];
for (const l of lines) {
  if (/^THIS IS THE OFFICIAL RULEBOOK/.test(l) || /^TABLE OF CONTENTS/.test(l)) break;
  if (l.trim()) front.push(l.trim());
}

const body = [];
let keep = false;
for (const l of lines) {
  if (isSection(l)) keep = KEEP.includes(Number(l.match(/^SECTION (\d+)/)[1]));
  else if (/^GLOSSARY/.test(l)) keep = false;
  if (!keep || !l.trim()) continue;
  const t = l.trim();
  if (isSection(t)) body.push(`<h2>${esc(t)}</h2>`);
  else if (isHeading(t)) body.push(`<h3>${esc(t)}</h3>`);
  else if (/^\d+\.\s/.test(t)) {
    const [, n, rest] = t.match(/^(\d+)\.\s+([\s\S]*)$/);
    body.push(`<p class="rule"><span class="n">${n}.</span> ${esc(rest)}</p>`);
  } else if (/^\([a-z]\)/.test(t)) body.push(`<p class="sub">${esc(t)}</p>`);
  else body.push(`<p>${esc(t)}</p>`);
}

const [title, version, ...intro] = front;
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Robert’s Rules of Poker, Version 11: Hold’em chapters</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<section class="cover">
  <p class="kicker">Hold’em chapters · reproduced word for word for Manual Mode</p>
  <h1>${esc(title)}</h1>
  <p class="version">${esc(version)} · by Robert Ciaffone</p>
  ${intro.map((p) => `<p>${esc(p)}</p>`).join("\n  ")}
  <p class="note">This extract reproduces, unchanged, the author’s introduction and Sections 3, 4, 5 and 14 of “Robert’s Rules of Poker” Version 11, from RobsPkrRules11.doc as published on the author’s website pokercoach.us (archived copy: https://web.archive.org/web/20091014040607/http://www.pokercoach.us:80/RobsPkrRules11.doc). The other sections (proper behavior, house policies, Omaha, stud, lowball, draw, kill pots, tournaments, explanations and the glossary) are left out. Free to read and share; not for sale.</p>
</section>
${body.join("\n")}
</body>
</html>
`;
fs.writeFileSync(path.join(here, "index.html"), html);
console.log(`wrote ${path.join(here, "index.html")} (${html.length} characters, ${body.length} blocks)`);
