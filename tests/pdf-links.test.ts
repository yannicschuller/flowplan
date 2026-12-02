// Links and the outline of imported PDFs (#813, lib/pdf-links.ts): read
// with pdf.js from a PDF made at test time (tests/helpers/pdf-links.ts),
// with the caps for untrusted PDFs, the address filter, the mapping of PDF
// pages to notebook sheets and the merge into a notebook's contents.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkedPdf, LINK_RECTS } from "./helpers/pdf-links";
import {
  cleanPdfTitle,
  externalTarget,
  linkBox,
  linkLabel,
  MAX_LINKS_PER_PAGE,
  MAX_OUTLINE_ITEMS,
  namedTarget,
  pageLinks,
  pdfOutline,
  pdfPageSheet,
  resolveDest,
  safeExternalUrl,
  type PdfDocLike,
} from "../lib/pdf-links";
import { mergePdfOutline, type OutlineEntry } from "../lib/notebook-organize-model";

async function open(data: Uint8Array): Promise<PdfDocLike & { destroy(): Promise<void> }> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data, isEvalSupported: false, verbosity: 0 });
  const doc = (await task.promise) as unknown as PdfDocLike;
  return Object.assign(Object.create(doc), { destroy: () => task.destroy() }) as never;
}

test("only absolute http(s) and mailto addresses open; the rest is ignored", () => {
  assert.equal(safeExternalUrl("https://example.com/a?b=1#c"), "https://example.com/a?b=1#c");
  assert.equal(safeExternalUrl("http://example.com"), "http://example.com/");
  assert.equal(safeExternalUrl("mailto:info@example.com"), "mailto:info@example.com");
  for (const bad of [
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "file:///etc/passwd",
    "data:text/html,<b>x</b>",
    "vbscript:x",
    "ftp://example.com/",
    "www.example.com",
    "/relative/path",
    "https://bank.example@evil.example/",
    "https://user:pw@example.com/",
    "https://exa mple.com/",
    "https://example.com/\u0000",
    "mailto:",
    `https://example.com/${"a".repeat(3000)}`,
    42,
    null,
  ])
    assert.equal(safeExternalUrl(bad), null, String(bad));
  assert.equal(linkLabel("https://www.example.com:8080/x"), "www.example.com:8080");
  assert.equal(linkLabel("mailto:info@example.com"), "info@example.com");
});

test("JavaScript, launch and attachment links are dropped even with a web address", () => {
  assert.equal(externalTarget({ unsafeUrl: "https://example.com/" }), "https://example.com/");
  // pdf.js recovers app.launchURL from JavaScript and reads Launch/GoToR
  // files – both with newWindow.
  assert.equal(externalTarget({ unsafeUrl: "https://evil.example/", newWindow: true }), null);
  assert.equal(externalTarget({ unsafeUrl: "https://evil.example/", newWindow: false }), null);
  assert.equal(externalTarget({ unsafeUrl: "https://evil.example/", attachment: { filename: "x.exe" } }), null);
  // Only the raw address counts, not pdf.js's repaired one.
  assert.equal(externalTarget({ unsafeUrl: "www.example.com", url: "http://www.example.com/" } as never), null);
});

test("titles are one clean line; named page actions stay in the PDF", () => {
  assert.equal(cleanPdfTitle("  Kapitel\u0000 1\n‮evil  "), "Kapitel 1 evil");
  assert.equal(cleanPdfTitle("x".repeat(500)).length, 200);
  assert.equal(cleanPdfTitle(7), "");
  assert.deepEqual(namedTarget("NextPage", 2, 3), { page: 3 });
  assert.equal(namedTarget("NextPage", 3, 3), null);
  assert.deepEqual(namedTarget("LastPage", 1, 9), { page: 9 });
  assert.equal(namedTarget("Print", 1, 9), null);
});

test("a link's rectangle becomes fractions of the page as shown", () => {
  const viewport = {
    width: 600,
    height: 800,
    convertToViewportPoint: (x: number, y: number) => [x, 800 - y],
  };
  assert.deepEqual(linkBox([60, 700, 180, 760], viewport), { x: 0.1, y: 0.05, w: 0.2, h: 0.075 });
  // Clipped to the page; too small or broken: none.
  assert.deepEqual(linkBox([-100, 790, 60, 900], viewport), { x: 0, y: 0, w: 0.1, h: 0.0125 });
  assert.equal(linkBox([10, 10, 10.5, 50], viewport), null);
  assert.equal(linkBox([0, 0, Infinity, 5], viewport), null);
  assert.equal(linkBox("x", viewport), null);
});

test("the links of a page: internal ones jump to their page, external ones are filtered", async () => {
  const doc = await open(await linkedPdf());
  try {
    const links = await pageLinks(doc, 1);
    const at = ([x1, , x2, y2]: number[]) => ({ x: Math.round((x1 / 612) * 1e4) / 1e4, y: Math.round(((792 - y2) / 792) * 1e4) / 1e4, w: Math.round(((x2 - x1) / 612) * 1e4) / 1e4 });
    assert.deepEqual(
      links.map((l) => l.target),
      [{ page: 3, y: 200 }, { page: 2 }, { url: "https://example.com/hilfe" }, { url: "mailto:info@example.com" }],
    );
    const first = links[0];
    assert.deepEqual({ x: first.x, y: first.y, w: first.w }, at(LINK_RECTS.page3));
    assert.deepEqual((await pageLinks(doc, 2)).map((l) => l.target), [{ page: 3 }]);
    assert.deepEqual(await pageLinks(doc, 3), []);
    // Destinations: by name, explicit, and nonsense.
    assert.deepEqual(await resolveDest(doc, "kapitel2"), { page: 2 });
    assert.equal(await resolveDest(doc, "fehlt"), null);
    assert.equal(await resolveDest(doc, [99]), null);
    assert.equal(await resolveDest(doc, [{ num: 9999, gen: 0 }, { name: "Fit" }]), null);
    assert.equal(await resolveDest(doc, "x".repeat(600)), null);
    assert.deepEqual(await resolveDest(doc, [0, { name: "Fit" }]), { page: 1 });
  } finally {
    await doc.destroy();
  }
});

test("a PDF with very many links: only the first ones are taken", async () => {
  const doc = await open(await linkedPdf({ extraLinks: MAX_LINKS_PER_PAGE + 50 }));
  try {
    const links = await pageLinks(doc, 1);
    assert.equal(links.length, MAX_LINKS_PER_PAGE);
  } finally {
    await doc.destroy();
  }
});

test("the outline: nested, with pages; items without a page take their first child's or go", async () => {
  const doc = await open(await linkedPdf());
  try {
    assert.deepEqual(await pdfOutline(doc), [
      { title: "Kapitel 1", level: 0, page: 1 },
      { title: "Abschnitt 1.1", level: 1, page: 2, y: 400 },
      { title: "Kapitel 2", level: 0, page: 2 },
      { title: "Anhang", level: 0, page: 3 },
      { title: "Anhang A", level: 1, page: 3 },
    ]);
  } finally {
    await doc.destroy();
  }
  const big = await open(await linkedPdf({ extraOutline: MAX_OUTLINE_ITEMS + 100 }));
  try {
    assert.equal((await pdfOutline(big)).length, MAX_OUTLINE_ITEMS);
  } finally {
    await big.destroy();
  }
});

test("a PDF page leads to the notebook sheet made from it", () => {
  const file = "00000000-0000-4000-8000-0000000000AA";
  const sheets = [
    { id: "a", background: null },
    { id: "b", background: { file: file.toLowerCase(), page: 1 } },
    { id: "c", background: { file: file.toLowerCase(), page: 3 } },
    { id: "d", background: { file: "00000000-0000-4000-8000-0000000000bb", page: 2 } },
    { id: "e", background: { file: file.toLowerCase(), page: 3 } },
  ];
  assert.equal(pdfPageSheet(sheets, file, 1), "b");
  assert.equal(pdfPageSheet(sheets, file, 3), "c");
  // Page 2 of this PDF is not in the notebook (deleted, or another PDF's).
  assert.equal(pdfPageSheet(sheets, file, 2), null);
});

test("the PDF's outline joins the contents in sheet order, without doubles", () => {
  let n = 0;
  const newId = () => `n${++n}`;
  const manual: OutlineEntry[] = [
    { id: "m1", sheet: "s0", title: "Vorwort", level: 0 },
    { id: "m2", sheet: "p2", title: "Kapitel 2", level: 0 },
  ];
  const order = ["s0", "p1", "p2", "p3", "s9"];
  const merged = mergePdfOutline(
    manual,
    [
      { title: "Kapitel 1", level: 0, page: 1 },
      { title: "Abschnitt 1.1", level: 1, page: 2, y: 400 },
      { title: "kapitel 2", level: 0, page: 2 },
      { title: "Tief", level: 7, page: 3 },
      { title: "Seite fehlt", level: 0, page: 4 },
      { title: "", level: 0, page: 1 },
      { title: "Kaputt", page: "x" },
      null,
    ],
    ["p1", "p2", "p3"],
    order,
    newId,
  );
  assert.deepEqual(
    merged.map((e) => [e.sheet, e.title, e.level, e.y]),
    [
      ["s0", "Vorwort", 0, undefined],
      ["p1", "Kapitel 1", 0, undefined],
      ["p2", "Kapitel 2", 0, undefined],
      ["p2", "Abschnitt 1.1", 1, 400],
      ["p3", "Tief", 2, undefined],
    ],
  );
  assert.deepEqual(mergePdfOutline(manual, "nonsense", ["p1"], order, newId), manual);
  // Among themselves the PDF's items keep its order (and nesting), even
  // where a later chapter starts higher up on the same sheet.
  const pdfOrder = mergePdfOutline(
    [],
    [
      { title: "Kapitel 1", level: 0, page: 1 },
      { title: "Abschnitt 1.1", level: 1, page: 2, y: 400 },
      { title: "Kapitel 2", level: 0, page: 2 },
    ],
    ["p1", "p2"],
    ["p1", "p2"],
    newId,
  );
  assert.deepEqual(pdfOrder.map((e) => [e.title, e.level]), [["Kapitel 1", 0], ["Abschnitt 1.1", 1], ["Kapitel 2", 0]]);
});
