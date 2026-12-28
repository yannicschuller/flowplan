// A small XML tree for the parts of a pptx: attributes and texts stay exactly
// as they are written, so a part that is read and written back differs only
// where it was changed. Works in the browser and in Node (tests).
export type XNode = { name: string; attrs: [string, string][]; kids: (XNode | string)[] };

// A part: what stands before its first tag, and the tree.
export type XmlPart = { head: string; root: XNode };

const ENTITIES = new Map([["lt", "<"], ["gt", ">"], ["amp", "&"], ["quot", '"'], ["apos", "'"]]);
export const unescapeXml = (s: string) =>
  s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(+dec) : (ENTITIES.get(name) ?? all)));
// Without the control characters XML 1.0 forbids.
export const escapeXml = (s: string) =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export function parseXml(text: string): XmlPart {
  const holder: XNode = { name: "", attrs: [], kids: [] };
  const stack = [holder];
  let at = 0,
    head = "";
  const add = (kid: XNode | string) => {
    if (stack.length > 1) stack[stack.length - 1].kids.push(kid);
    else if (!isNode(kid)) {
      if (!holder.kids.length) head += kid;
    } else holder.kids.push(kid);
  };
  while (at < text.length) {
    const open = text.indexOf("<", at);
    if (open < 0) break;
    if (open > at) add(text.slice(at, open));
    // Comments, CDATA, processing instructions and the like: as they are.
    const special = text.startsWith("<!--", open) ? "-->" : text.startsWith("<![CDATA[", open) ? "]]>" : text.startsWith("<?", open) ? "?>" : text.startsWith("<!", open) ? ">" : null;
    if (special) {
      const end = text.indexOf(special, open);
      if (end < 0) throw new Error("XML");
      add(text.slice(open, end + special.length));
      at = end + special.length;
      continue;
    }
    // A ">" may stand in an attribute.
    let end = open + 1;
    for (let quote = ""; end < text.length; end++) {
      const c = text[end];
      if (quote) {
        if (c === quote) quote = "";
      } else if (c === '"' || c === "'") quote = c;
      else if (c === ">") break;
    }
    if (end >= text.length) throw new Error("XML");
    at = end + 1;
    if (text[open + 1] === "/") {
      if (stack.length < 2 || stack.pop()!.name !== text.slice(open + 2, end).trim()) throw new Error("XML");
      continue;
    }
    const closed = text[end - 1] === "/";
    const tag = text.slice(open + 1, closed ? end - 1 : end);
    const name = /^[^\s]+/.exec(tag)?.[0];
    if (!name) throw new Error("XML");
    const node: XNode = { name, attrs: [], kids: [] };
    for (const m of tag.slice(name.length).matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs.push([m[1], m[2] ?? m[3].replace(/"/g, "&quot;")]);
    add(node);
    if (!closed) stack.push(node);
  }
  const root = holder.kids[0];
  if (stack.length !== 1 || !root || !isNode(root)) throw new Error("XML");
  return { head, root };
}

export function writeXml(node: XNode | string): string {
  if (!isNode(node)) return node;
  let out = `<${node.name}`;
  for (const [k, v] of node.attrs) out += ` ${k}="${v}"`;
  if (!node.kids.length) return `${out}/>`;
  out += ">";
  for (const kid of node.kids) out += writeXml(kid);
  return `${out}</${node.name}>`;
}

export const isNode = (kid: XNode | string): kid is XNode => typeof kid !== "string";
export const nodes = (node: XNode | null | undefined): XNode[] => (node ? node.kids.filter(isNode) : []);
export const named = (node: XNode | null | undefined, name: string): XNode[] => nodes(node).filter((k) => k.name === name);
// The first child along a path of names ("p:spPr", "a:xfrm").
export function find(node: XNode | null | undefined, ...path: string[]): XNode | undefined {
  let at: XNode | undefined = node ?? undefined;
  for (const name of path) at = at?.kids.find((k): k is XNode => isNode(k) && k.name === name);
  return at;
}
// Every descendant of that name, in document order.
export function deep(node: XNode | null | undefined, name: string, out: XNode[] = []): XNode[] {
  for (const kid of nodes(node)) {
    if (kid.name === name) out.push(kid);
    deep(kid, name, out);
  }
  return out;
}
export function attr(node: XNode | null | undefined, name: string): string | undefined {
  const found = node?.attrs.find(([k]) => k === name);
  return found && unescapeXml(found[1]);
}
export const num = (node: XNode | null | undefined, name: string): number | undefined => {
  const value = attr(node, name);
  return value === undefined || value === "" || !Number.isFinite(+value) ? undefined : +value;
};
export const isOn = (value: string | undefined) => value === "1" || value === "true";
export function setAttr(node: XNode, name: string, value: string | number | undefined) {
  const i = node.attrs.findIndex(([k]) => k === name);
  if (value === undefined) {
    if (i >= 0) node.attrs.splice(i, 1);
  } else if (i >= 0) node.attrs[i][1] = escapeXml(String(value));
  else node.attrs.push([name, escapeXml(String(value))]);
}
export const textOf = (node: XNode | null | undefined): string =>
  (node?.kids ?? []).map((k) => (isNode(k) ? textOf(k) : k.startsWith("<![CDATA[") ? k.slice(9, -3) : k.startsWith("<") ? "" : unescapeXml(k))).join("");
export const make = (name: string, attrs: Record<string, string | number | undefined> = {}, ...kids: (XNode | string)[]): XNode => ({
  name,
  attrs: Object.entries(attrs).flatMap(([k, v]): [string, string][] => (v === undefined ? [] : [[k, escapeXml(String(v))]])),
  kids,
});
export const copyNode = (node: XNode): XNode => ({ name: node.name, attrs: node.attrs.map(([k, v]) => [k, v]), kids: node.kids.map((k) => (isNode(k) ? copyNode(k) : k)) });
// A fragment in the namespaces of its slide.
export const fragment = (xml: string): XNode => parseXml(xml).root;
// Puts `child` where the schema wants it: before the first child that comes
// later in `order`. Replaces what `replaces` names.
export function put(parent: XNode, child: XNode | null, order: string[], replaces: string[] = child ? [child.name] : []) {
  parent.kids = parent.kids.filter((k) => !isNode(k) || !replaces.includes(k.name));
  if (!child) return;
  const place = order.indexOf(child.name);
  const i = parent.kids.findIndex((k) => isNode(k) && order.indexOf(k.name) > place);
  if (i < 0) parent.kids.push(child);
  else parent.kids.splice(i, 0, child);
}
