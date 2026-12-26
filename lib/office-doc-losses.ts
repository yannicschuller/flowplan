// What saving a docx from Flowplan's editor would lose
// (components/office/document-editor.tsx). Charts, SmartArt, equations,
// embedded files, fields, notes, templates' parts … are kept even where the
// editor does not show them (tried with files made of each of them). What is
// not: Yjs documents carry marks (a link, a tracked change) only on text, so
// a picture loses them; and no editor can keep a signature.
type Entry = { name: string; packed: boolean; size: number; at: number };

// The directory at a ZIP's end; nothing is unpacked.
export function zipEntries(file: Uint8Array): Entry[] {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let end = file.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) return [];
  const entries: Entry[] = [];
  let at = view.getUint32(end + 16, true);
  while (at + 46 <= end && view.getUint32(at, true) === 0x02014b50) {
    const length = view.getUint16(at + 28, true);
    entries.push({
      name: new TextDecoder().decode(file.subarray(at + 46, at + 46 + length)),
      packed: view.getUint16(at + 10, true) === 8,
      size: view.getUint32(at + 20, true),
      at: view.getUint32(at + 42, true),
    });
    at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}
async function read(file: Uint8Array, entry: Entry): Promise<string> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const from = entry.at + 30 + view.getUint16(entry.at + 26, true) + view.getUint16(entry.at + 28, true);
  const data = file.slice(from, from + entry.size);
  if (!entry.packed) return new TextDecoder().decode(data);
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
}

// Is there a picture inside an element of one of these names?
export function pictureIn(xml: string, names: string[]): boolean {
  let depth = 0;
  for (const [, close, name, , empty] of xml.matchAll(/<(\/?)w:([A-Za-z]+)(\s[^>]*?)?(\/?)>/g)) {
    if (names.includes(name)) depth += close ? -1 : empty ? 0 : 1;
    else if (depth > 0 && !close && (name === "drawing" || name === "pict")) return true;
  }
  return false;
}

export async function docxLosses(file: Uint8Array, t: (de: string, en: string) => string): Promise<string[]> {
  const entries = zipEntries(file);
  const text = entries.find(({ name }) => name === "word/document.xml");
  const xml = text ? await read(file, text).catch(() => "") : "";
  const losses: string[] = [];
  if (entries.some(({ name }) => /^_xmlsignatures\/.+\.xml$/i.test(name))) losses.push(t("die digitale Signatur (sie gilt nur für das unveränderte Dokument)", "the digital signature (it only holds for the unchanged document)"));
  if (pictureIn(xml, ["hyperlink"])) losses.push(t("Links auf Bildern", "links on pictures"));
  if (pictureIn(xml, ["ins", "del", "moveFrom", "moveTo"])) losses.push(t("bei eingefügten oder gelöschten Bildern die Markierung als Änderung", "the mark as a tracked change on inserted or deleted pictures"));
  return losses;
}
