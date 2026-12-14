// Makes a "scanned" copy of a PDF for the OCR test: each page drawn at 150 dpi, turned slightly as a
// scanner would, and saved as a JPEG-only PDF with no text layer. Run (bundled by scripts/check-ocr.sh):
//   scripts/check-ocr.sh --make <in.pdf> <out.pdf> [pages, e.g. 1-2]
import fs from "node:fs";

export async function makeScan(input: string, output: string, pages: number[]) {
  const m = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await m.getDocument({ data: new Uint8Array(fs.readFileSync(input)), verbosity: 0 }).promise;
  type Factory = { create: (w: number, h: number) => { canvas: { toBuffer: (t: string, q?: number) => Buffer; width: number; height: number }; context: CanvasRenderingContext2D } };
  const factory = (pdf as unknown as { canvasFactory: Factory }).canvasFactory;
  const images: { jpg: Buffer; w: number; h: number; pw: number; ph: number }[] = [];
  for (const n of pages) {
    const page = await pdf.getPage(n);
    const v1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 150 / 72 });
    const w = Math.ceil(vp.width);
    const h = Math.ceil(vp.height);
    const src = factory.create(w, h);
    src.context.fillStyle = "#fff";
    src.context.fillRect(0, 0, w, h);
    await page.render({ canvasContext: src.context, viewport: vp, canvas: src.canvas as unknown as HTMLCanvasElement }).promise;
    // the scanner: a slightly grey sheet, turned 0.4 degrees
    const out = factory.create(w, h);
    out.context.fillStyle = "#f4f3ef";
    out.context.fillRect(0, 0, w, h);
    out.context.translate(w / 2, h / 2);
    out.context.rotate((0.4 * Math.PI) / 180);
    out.context.translate(-w / 2, -h / 2);
    out.context.globalCompositeOperation = "multiply";
    out.context.drawImage(src.canvas as unknown as CanvasImageSource, 0, 0);
    images.push({ jpg: out.canvas.toBuffer("image/jpeg", 72), w, h, pw: v1.width, ph: v1.height });
  }
  await pdf.destroy();
  fs.writeFileSync(output, imagePdf(images));
}

/** A PDF whose pages are only JPEG images (no text layer). */
function imagePdf(images: { jpg: Buffer; w: number; h: number; pw: number; ph: number }[]): Buffer {
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let len = 0;
  const push = (b: Buffer | string) => {
    const buf = typeof b === "string" ? Buffer.from(b, "latin1") : b;
    parts.push(buf);
    len += buf.length;
  };
  const obj = (id: number, body: (Buffer | string)[]) => {
    offsets[id] = len;
    push(`${id} 0 obj\n`);
    body.forEach(push);
    push("\nendobj\n");
  };
  push("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");
  const pageIds = images.map((_, i) => 3 + i * 3);
  obj(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
  obj(2, [`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${images.length} >>`]);
  images.forEach((im, i) => {
    const [p, c, x] = [3 + i * 3, 4 + i * 3, 5 + i * 3];
    const pw = im.pw.toFixed(2);
    const ph = im.ph.toFixed(2);
    obj(p, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${x} 0 R >> >> /Contents ${c} 0 R >>`]);
    const draw = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
    obj(c, [`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`]);
    obj(x, [`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.jpg.length} >>\nstream\n`, im.jpg, "\nendstream"]);
  });
  const xref = len;
  const n = 3 + images.length * 3;
  push(`xref\n0 ${n}\n0000000000 65535 f \n`);
  for (let id = 1; id < n; id++) push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}
