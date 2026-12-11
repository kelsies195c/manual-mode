// Writes samples/src/highway-code/index.html from the official gov.uk pages of The Highway Code
// (the GOV.UK Content API returns the same HTML body as https://www.gov.uk/guidance/the-highway-code/...).
// The text is kept as published; links are made plain text, images keep their gov.uk asset URLs.
// One addition, marked as such in the PDF: the "Typical stopping distances" diagram of rule 126 is an
// image on gov.uk (and an image-only PDF on assets.publishing.service.gov.uk), so its figures are
// transcribed under it as a table.
//
// Run: node samples/src/highway-code/fetch.mjs   (needs network; then scripts/build-samples.sh)

import fs from "node:fs";
import path from "node:path";

const SECTIONS = [
  "general-rules-techniques-and-advice-for-all-drivers-and-riders-103-to-158",
  "driving-in-adverse-weather-conditions-226-to-237",
  "light-signals-controlling-traffic",
  "traffic-signs",
];
const API = "https://www.gov.uk/api/content/guidance/the-highway-code/";
const here = path.dirname(new URL(import.meta.url).pathname);

const STOPPING = `
<div class="transcript">
  <p class="transcript__label">Typical stopping distances (the figures of the gov.uk diagram above, transcribed as text for this sample)</p>
  <table>
    <thead><tr><th>Speed</th><th>Thinking distance</th><th>Braking distance</th><th>Overall stopping distance</th></tr></thead>
    <tbody>
      <tr><td>20 mph (32 km/h)</td><td>6 m</td><td>6 m</td><td>12 metres (40 feet) or three car lengths</td></tr>
      <tr><td>30 mph (48 km/h)</td><td>9 m</td><td>14 m</td><td>23 metres (75 feet) or six car lengths</td></tr>
      <tr><td>40 mph (64 km/h)</td><td>12 m</td><td>24 m</td><td>36 metres (118 feet) or nine car lengths</td></tr>
      <tr><td>50 mph (80 km/h)</td><td>15 m</td><td>38 m</td><td>53 metres (175 feet) or thirteen car lengths</td></tr>
      <tr><td>60 mph (96 km/h)</td><td>18 m</td><td>55 m</td><td>73 metres (240 feet) or eighteen car lengths</td></tr>
      <tr><td>70 mph (112 km/h)</td><td>21 m</td><td>75 m</td><td>96 metres (315 feet) or twenty-four car lengths</td></tr>
    </tbody>
  </table>
  <p>The distances shown are a general guide. The distance will depend on your attention (thinking distance), the road surface, the weather conditions and the condition of your vehicle at the time. Average car length = 4 metres (13 feet).</p>
</div>`;

function tidy(body) {
  return (
    body
      // links become their text (the PDF is read, not clicked)
      .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/g, "$1")
      .replace(/<abbr\b[^>]*>([\s\S]*?)<\/abbr>/g, "$1")
      // the "Download ... (PDF, 124KB)" attachment boxes point at files outside this extract
      .replace(/<div class="attachment[\s\S]*?<\/div>\s*<\/div>/g, "")
      .replace(/<p>\s*Download[^<]*\(PDF[^<]*\)\s*<\/p>/g, "")
      .replace(/<p>\s*<a[^>]*>\s*Download[\s\S]*?<\/a>\s*<\/p>/g, "")
      .replace(/<div class="form-download">\s*<\/div>/g, "")
      // an image with its caption becomes one figure; a run of figures becomes one grid
      .replace(/<p>\s*(<img\b[^>]*>)\s*<\/p>\s*<figcaption>([\s\S]*?)<\/figcaption>/g, "<figure>$1<figcaption>$2</figcaption></figure>")
      .replace(/(?:<figure>[\s\S]*?<\/figure>\s*)+/g, (run) => `<div class="figs">${run.trim()}</div>\n`)
  );
}

const parts = [];
for (const slug of SECTIONS) {
  const res = await fetch(API + slug);
  if (!res.ok) throw new Error(`${slug}: ${res.status}`);
  const d = await res.json();
  let body = tidy(d.details.body);
  if (slug.startsWith("general-rules")) {
    // the transcript goes right after the stopping-distances diagram
    const at = body.indexOf("the-highway-code-stopping-distance.jpg");
    if (at < 0) throw new Error("stopping distances diagram not found");
    const end = body.indexOf(">", at) + 1;
    body = body.slice(0, end) + STOPPING + body.slice(end);
  }
  const cls = slug === "traffic-signs" || slug === "light-signals-controlling-traffic" ? " section--signs" : "";
  parts.push(`<section class="section${cls}">\n<h1>${d.title.trim()}</h1>\n<p class="updated">GOV.UK, last updated ${d.public_updated_at.slice(0, 10)}</p>\n${body}\n</section>`);
  console.log(`${slug}: ${d.title.trim()} (${d.public_updated_at.slice(0, 10)})`);
}

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>The Highway Code: driving theory extract</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<section class="cover">
  <p class="kicker">Extract for Manual Mode · printed from GOV.UK on ${new Date().toISOString().slice(0, 10)}</p>
  <h1>The Highway Code</h1>
  <p class="lead">General rules, techniques and advice for all drivers and riders (rules 103 to 158), driving in adverse weather conditions (rules 226 to 237), light signals controlling traffic and traffic signs. Applies to England, Scotland and Wales.</p>
  <p class="source">Source: https://www.gov.uk/guidance/the-highway-code (Department for Transport and Driver and Vehicle Standards Agency). Text and images as published on GOV.UK; links shown as plain text. The figures of the "Typical stopping distances" diagram (rule 126) are also given as a transcribed table, marked as such.</p>
  <p class="licence">Contains public sector information licensed under the Open Government Licence v3.0 (https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). © Crown copyright.</p>
</section>
${parts.join("\n")}
</body>
</html>
`;
fs.writeFileSync(path.join(here, "index.html"), html);
console.log(`wrote ${path.join(here, "index.html")} (${html.length} characters)`);
