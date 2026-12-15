const entities = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
} satisfies Record<string, string>;
const isEntity = (name: string): name is keyof typeof entities => Object.hasOwn(entities, name);
// XML text with its entities resolved: the text of Office files for the
// search index (modules/files/office-text.ts) and the spreadsheet and Office
// previews (modules/viewers). A reference to no character stays as it is.
export const decode = (text: string) =>
  text.replace(/&(#x?[0-9a-f]+|\w+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const point =
        code[1] === "x" || code[1] === "X"
          ? parseInt(code.slice(2), 16)
          : Number(code.slice(1));
      return point <= 0x10ffff ? String.fromCodePoint(point) : match;
    }
    return isEntity(code) ? entities[code] : match;
  });
