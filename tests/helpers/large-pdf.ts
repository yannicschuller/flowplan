import { createHash } from "node:crypto";

// A scanner's PDF: a picture on each page, the description of a page between
// the pictures, the list of pages and the table of objects at the very end.
// Nothing but the pictures is large, and no two are the same – or all of one
// grey (0 to 255), to be told apart on the screen.
export function largePdf(pages: number, pageBytes: number, seed: string | number = "a") {
  const parts: Buffer[] = [];
  let at = 0;
  const offsets: number[] = [];
  const write = (...bytes: (string | Buffer)[]) => {
    for (const each of bytes) {
      const part = typeof each === "string" ? Buffer.from(each, "latin1") : each;
      parts.push(part);
      at += part.length;
    }
  };
  const object = (n: number, ...body: (string | Buffer)[]) => {
    offsets[n] = at;
    write(`${n} 0 obj\n`, ...body, "\nendobj\n");
  };
  write("%PDF-1.4\n");
  // Grey values, 256 in a row, not packed: as many bytes as asked for.
  const rows = Math.ceil(pageBytes / 256);
  const picture = (page: number) => {
    const block = typeof seed === "number" ? seed : createHash("sha512").update(`${seed} ${page}`).digest();
    return Buffer.alloc(rows * 256, block);
  };
  const first = 3;
  for (let i = 0; i < pages; i++) {
    const n = first + i * 3;
    object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /I ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`);
    object(n + 1, `<< /Type /XObject /Subtype /Image /Width 256 /Height ${rows} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${rows * 256} >>\nstream\n`, picture(i), "\nendstream");
    const draw = "q 595 0 0 842 0 0 cm /I Do Q";
    object(n + 2, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
  }
  object(2, `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${first + i * 3} 0 R`).join(" ")}] >>`);
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  const table = at,
    size = first + pages * 3;
  write(`xref\n0 ${size}\n0000000000 65535 f \n`);
  for (let n = 1; n < size; n++) write(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
  write(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  return Buffer.concat(parts);
}
