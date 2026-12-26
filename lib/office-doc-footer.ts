// Page numbers in the footers of a docx (components/office/document/page.ts):
// what a footer has of them, and the footer with others. A footer is the
// library's JSON of its XML; what else is in it stays.
export type XmlNode = { type?: string; name?: string; attributes?: Record<string, string>; elements?: XmlNode[]; text?: string };
export type NumberPlace = "left" | "center" | "right";
export type PageNumbers = { place: NumberPlace; total: boolean };
// "own": a page number between other words, which is not made here.
export type FooterNumbers = PageNumbers | "own" | null;

const el = (name: string, attributes: Record<string, string> = {}, elements: XmlNode[] = []): XmlNode => ({ type: "element", name, attributes, elements });
const all = (node: XmlNode, name: string): XmlNode[] => [...(node.name === name ? [node] : []), ...(node.elements ?? []).flatMap((child) => all(child, name))];
const textOf = (node: XmlNode): string => (node.type === "text" ? (node.text ?? "") : (node.elements ?? []).map(textOf).join("")).replaceAll("[[sdspace]]", "");
const codes = (node: XmlNode) => [...all(node, "w:instrText").map(textOf), ...all(node, "w:fldSimple").map((field) => field.attributes?.["w:instr"] ?? "")].join(" ");
const counts = (node: XmlNode) => /(^|\s)PAGE(\s|$)/.test(codes(node));

// What is written beside the fields of a paragraph.
function beside(paragraph: XmlNode): string {
  let depth = 0,
    text = "";
  const walk = (node: XmlNode) => {
    if (node.name === "w:fldChar") depth += { begin: 1, end: -1 }[node.attributes?.["w:fldCharType"] ?? ""] ?? 0;
    else if (node.name === "w:fldSimple") return;
    else if (node.name === "w:t" && !depth) text += textOf(node);
    else if (node.name && /^w:(drawing|pict|object)$/.test(node.name)) text += "picture";
    else node.elements?.forEach(walk);
  };
  walk(paragraph);
  return text;
}
// "3", "Seite 3 von 9", "Page 3 of 9", "3 / 9", "- 3 -": at most one word
// before and between the numbers. Chinese has its own: "第 3 页，共 9 页".
const plain = (paragraph: XmlNode) => /^[\s\p{P}|]*(([\p{L}\p{M}]{1,12}[\s\p{P}|]*){0,2}|[第页頁共\s\p{P}]*)$/u.test(beside(paragraph));
const placeOf = (paragraph: XmlNode): NumberPlace => {
  const value = all(paragraph, "w:jc")[0]?.attributes?.["w:val"];
  return value === "center" ? "center" : value === "right" || value === "end" ? "right" : "left";
};
const linesOf = (footer: XmlNode) => all(footer, "w:p").filter(counts);
const root = (part: XmlNode) => part.elements?.find((node) => node.name === "w:ftr");

export function footerNumbers(part: XmlNode | undefined): FooterNumbers {
  const lines = part ? linesOf(root(part) ?? {}) : [];
  if (!lines.length) return null;
  if (lines.length > 1 || !plain(lines[0])) return "own";
  return { place: placeOf(lines[0]), total: /(^|\s)NUMPAGES(\s|$)/.test(codes(lines[0])) };
}

const run = (...elements: XmlNode[]) => el("w:r", {}, elements);
const words = (text: string): XmlNode => el("w:t", { "xml:space": "preserve" }, [{ type: "text", text }]);
const field = (code: string) => [
  run(el("w:fldChar", { "w:fldCharType": "begin" })),
  run(el("w:instrText", { "xml:space": "preserve" }, [{ type: "text", text: ` ${code} ` }])),
  run(el("w:fldChar", { "w:fldCharType": "separate" })),
  run(words("1")),
  run(el("w:fldChar", { "w:fldCharType": "end" })),
];
// `pattern`: "Seite # von ##", in the language of whoever sets it.
function line({ place, total }: PageNumbers, pattern: string): XmlNode {
  const pieces = (total ? pattern : "#").split(/(##?)/).filter(Boolean);
  return el("w:p", {}, [el("w:pPr", {}, [el("w:jc", { "w:val": place })]), ...pieces.flatMap((piece) => (piece === "##" ? field("NUMPAGES") : piece === "#" ? field("PAGE") : [run(words(piece))]))]);
}
export const emptyFooter = (): XmlNode => ({ type: "element", name: "document", elements: [el("w:ftr", { "xmlns:w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main", "xmlns:r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships" }, [el("w:p")])] });

// Without the line that has only the page number, in whatever holds it
// (Word puts it into a control of its own).
function without(node: XmlNode): XmlNode | null {
  if (node.name === "w:p") return counts(node) && plain(node) ? null : node;
  if (!node.elements) return node;
  const elements = node.elements.map(without).filter((child) => child !== null);
  if (elements.length === node.elements.length) return { ...node, elements };
  // A control or its content without anything in it is no longer valid.
  if (/^w:(sdt|sdtContent)$/.test(node.name ?? "") && !elements.some((child) => /^w:(p|tbl|sdt|sdtContent)$/.test(child.name ?? ""))) return null;
  return { ...node, elements };
}
// The number may also stand in a cell, which needs a paragraph at its end.
const whole = (node: XmlNode): XmlNode => {
  if (!node.elements) return node;
  const elements = node.elements.map(whole);
  return node.name === "w:tc" && elements.at(-1)?.name !== "w:p" ? { ...node, elements: [...elements, el("w:p")] } : { ...node, elements };
};
export function withNumbers(part: XmlNode, numbers: PageNumbers | null, pattern: string): XmlNode {
  const footer = root(part);
  if (!footer) return withNumbers(emptyFooter(), numbers, pattern);
  let rest = whole(without(footer) ?? footer).elements ?? [];
  // The empty line a new footer consists of.
  const blank = (node: XmlNode) => node.name === "w:p" && !all(node, "w:r").length;
  if (rest.every((node) => blank(node))) rest = [];
  const elements = numbers ? [...rest, line(numbers, pattern)] : rest.some((node) => node.name === "w:p") ? rest : [...rest, el("w:p")];
  return { ...part, elements: part.elements!.map((node) => (node === footer ? { ...footer, elements } : node)) };
}
