// A small PDF with links and an outline (#813), made at test time with
// pdf-lib – no binary fixtures. Pages 612 × 792 pt, "Seite n" on each.
//   page 1: a link to page 3 (explicit /XYZ destination 200 pt from the
//           top), a link to the named destination "kapitel2" (page 2),
//           https://example.com/hilfe, mailto:info@example.com, and the
//           links that must be ignored: javascript:, JavaScript and Launch
//           actions, file://, a URL with credentials, a zero-size link
//   page 2: a "NextPage" named action
//   outline: Kapitel 1 (p. 1) > Abschnitt 1.1 (p. 2, /XYZ); Kapitel 2
//           (named, p. 2); Anhang (no destination) > Anhang A (p. 3);
//           Extern (only a URL) – dropped
import { PDFArray, type PDFContext, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRef, PDFString, StandardFonts } from "pdf-lib";
import { z } from "zod";

type PdfFields = NonNullable<Parameters<PDFContext["stream"]>[1]>;

// The link areas on page 1, in PDF points (bottom left origin).
export const LINK_RECTS = {
  page3: [72, 650, 272, 680],
  named: [72, 600, 272, 630],
  web: [72, 550, 272, 580],
  mail: [72, 500, 272, 530],
};

export async function linkedPdf({ pages = 3, extraLinks = 0, extraOutline = 0 }: { pages?: number; extraLinks?: number; extraOutline?: number } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const list = Array.from({ length: pages }, (_, i) => {
    const page = doc.addPage([612, 792]);
    page.drawText(`Seite ${i + 1}`, { x: 72, y: 720, size: 24, font });
    return page;
  });
  const ctx = doc.context;
  const ref = (i: number) => list[i].ref;
  const dest = (i: number, ...rest: (string | number | null)[]) => {
    const arr = PDFArray.withContext(ctx);
    arr.push(ref(i));
    for (const v of rest) {
      const name = z.string().safeParse(v).data;
      arr.push(v === null ? PDFNull : name === undefined ? PDFNumber.of(Number(v)) : PDFName.of(name));
    }
    return arr;
  };
  const annot = (rect: number[], fields: PdfFields) =>
    ctx.register(ctx.obj({ Type: "Annot", Subtype: "Link", Rect: rect, Border: [0, 0, 0], ...fields }));
  const action = (fields: PdfFields) => ctx.obj(fields);

  // Named destinations.
  const names = ctx.obj({}) as PDFDict;
  names.set(PDFName.of("kapitel2"), dest(1, "Fit"));
  doc.catalog.set(PDFName.of("Dests"), names);

  const first: PDFRef[] = [
    annot(LINK_RECTS.page3, { Dest: dest(2, "XYZ", 0, 592, null) }),
    annot(LINK_RECTS.named, { Dest: PDFString.of("kapitel2") }),
    annot(LINK_RECTS.web, { A: action({ S: "URI", URI: PDFString.of("https://example.com/hilfe") }) }),
    annot(LINK_RECTS.mail, { A: action({ S: "URI", URI: PDFString.of("mailto:info@example.com") }) }),
    // Ignored:
    annot([72, 450, 272, 480], { A: action({ S: "URI", URI: PDFString.of("javascript:alert(1)") }) }),
    annot([72, 400, 272, 430], { A: action({ S: "JavaScript", JS: PDFString.of("app.launchURL('https://evil.example/js', true);") }) }),
    annot([72, 350, 272, 380], { A: action({ S: "Launch", F: PDFString.of("calc.exe") }) }),
    annot([72, 300, 272, 330], { A: action({ S: "Launch", F: PDFString.of("https://evil.example/launch"), NewWindow: true }) }),
    annot([72, 250, 272, 280], { A: action({ S: "URI", URI: PDFString.of("file:///etc/passwd") }) }),
    annot([72, 200, 272, 230], { A: action({ S: "URI", URI: PDFString.of("https://bank.example@evil.example/") }) }),
    annot([72, 150, 72, 150], { A: action({ S: "URI", URI: PDFString.of("https://example.com/zero") }) }),
  ];
  for (let i = 0; i < extraLinks; i++) first.push(annot([10, 10 + (i % 700), 30, 11 + (i % 700)], { Dest: dest(1, "Fit") }));
  list[0].node.set(PDFName.of("Annots"), ctx.obj(first));
  if (pages > 1) list[1].node.set(PDFName.of("Annots"), ctx.obj([annot([72, 650, 272, 680], { A: action({ S: "Named", N: "NextPage" }) })]));

  // The outline.
  type Item = { title: string; dest?: PDFArray | PDFString; uri?: string; kids?: Item[] };
  const items: Item[] = [
    { title: "Kapitel 1", dest: dest(0, "Fit"), kids: [{ title: "Abschnitt 1.1", dest: dest(1, "XYZ", 0, 392, null) }] },
    { title: "Kapitel 2", dest: PDFString.of("kapitel2") },
    { title: "Anhang", kids: [{ title: "Anhang A", dest: dest(Math.min(2, pages - 1), "Fit") }] },
    { title: "Extern", uri: "https://example.com/" },
  ];
  for (let i = 0; i < extraOutline; i++) items.push({ title: `Mehr ${i + 1}`, dest: dest(0, "Fit") });
  const root = ctx.nextRef();
  const build = (level: Item[], parent: PDFRef): PDFRef[] => {
    const refs = level.map(() => ctx.nextRef());
    level.forEach((item, i) => {
      const dict: PdfFields = { Title: PDFHexString.fromText(item.title), Parent: parent };
      if (item.dest) dict.Dest = item.dest;
      if (item.uri) dict.A = action({ S: "URI", URI: PDFString.of(item.uri) });
      if (i > 0) dict.Prev = refs[i - 1];
      if (i < refs.length - 1) dict.Next = refs[i + 1];
      if (item.kids?.length) {
        const kids = build(item.kids, refs[i]);
        dict.First = kids[0];
        dict.Last = kids[kids.length - 1];
        dict.Count = kids.length;
      }
      ctx.assign(refs[i], ctx.obj(dict));
    });
    return refs;
  };
  const top = build(items, root);
  ctx.assign(root, ctx.obj({ Type: "Outlines", First: top[0], Last: top[top.length - 1], Count: top.length } as never));
  doc.catalog.set(PDFName.of("Outlines"), root);
  return doc.save();
}
