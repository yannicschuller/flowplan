// XML for WebDAV (#1663): a small reader for what clients send (property
// names, a lock's kind and owner) and the writer of the answers. No document
// type, no entities but the five of XML and numbers, limits for size, depth
// and the number of elements: nothing here can expand or fetch anything.
export const DAV_NS = "DAV:";
export const XML_LIMITS = { bytes: 256 * 1024, depth: 32, elements: 2_000 };

export type XmlElement = { ns: string; name: string; children: XmlElement[]; text: string };
export class XmlError extends Error {}

const ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);
const decode = (text: string) =>
  text.replace(/&([^;&]{0,12});?/g, (_, entity: string) => {
    const known = ENTITIES.get(entity);
    if (known !== undefined) return known;
    const code = /^#x([0-9a-f]{1,6})$/i.exec(entity)?.[1] ?? null;
    const point = code !== null ? Number.parseInt(code, 16) : Number(/^#(\d{1,7})$/.exec(entity)?.[1] ?? Number.NaN);
    if (!(point > 0 && point <= 0x10ffff)) throw new XmlError("entity");
    return String.fromCodePoint(point);
  });

const NAME = "[^\\s/>=\"'<&]+";
export function parseXml(source: string): XmlElement {
  const text = source.replace(/^\ufeff/, "");
  const token = new RegExp(`<!--[\\s\\S]*?-->|<\\?[\\s\\S]*?\\?>|<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|<(/?)(${NAME})((?:\\s+${NAME}\\s*=\\s*(?:"[^"<]*"|'[^'<]*'))*)\\s*(/?)>`, "y");
  const attribute = new RegExp(`(${NAME})\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "g");
  type Open = { element: XmlElement; tag: string; names: Map<string, string> };
  const stack: Open[] = [];
  let root: XmlElement | null = null,
    count = 0,
    at = 0;
  const characters = (value: string) => {
    const top = stack.at(-1);
    if (top) top.element.text += value;
    else if (value.trim()) throw new XmlError("text outside");
  };
  while (at < text.length) {
    const next = text.indexOf("<", at);
    const end = next < 0 ? text.length : next;
    if (end > at) characters(decode(text.slice(at, end)));
    if (next < 0) break;
    token.lastIndex = next;
    // A document type or anything else unusual ends here.
    const m = token.exec(text);
    if (!m) throw new XmlError("syntax");
    at = token.lastIndex;
    if (m[1] !== undefined) characters(m[1]);
    else if (m[3]) {
      const tag = m[3];
      if (m[2]) {
        if (stack.pop()?.tag !== tag) throw new XmlError("nesting");
        continue;
      }
      if (++count > XML_LIMITS.elements || stack.length >= XML_LIMITS.depth) throw new XmlError("limit");
      const names = new Map(stack.at(-1)?.names);
      for (const a of m[4].matchAll(attribute)) {
        const prefix = /^xmlns(?::(.+))?$/.exec(a[1]);
        if (!prefix) continue;
        const value = decode(a[2] ?? a[3] ?? "");
        // A prefix without a namespace (litmus "propfind_invalid2").
        if (prefix[1] && !value) throw new XmlError("namespace");
        names.set(prefix[1] ?? "", value);
      }
      const colon = tag.indexOf(":");
      const prefix = colon < 0 ? "" : tag.slice(0, colon);
      const ns = names.get(prefix);
      if (prefix && ns === undefined && prefix !== "xml") throw new XmlError("prefix");
      const element: XmlElement = { ns: ns ?? "", name: tag.slice(colon + 1), children: [], text: "" };
      if (stack.length) stack.at(-1)!.element.children.push(element);
      else if (root) throw new XmlError("second root");
      else root = element;
      if (!m[5]) stack.push({ element, tag, names });
    }
  }
  if (stack.length || !root) throw new XmlError("incomplete");
  return root;
}
export const childOf = (element: XmlElement, name: string) => element.children.find((c) => c.ns === DAV_NS && c.name === name);

// Everything XML cannot carry goes; the rest is escaped.
export const xmlText = (value: string) =>
  value
    .toWellFormed()
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
// An empty element of any namespace, for the names a client asked for.
export const emptyElement = (ns: string, name: string) => (ns === DAV_NS ? `<d:${name}/>` : ns ? `<x:${name} xmlns:x="${xmlText(ns)}"/>` : `<${name} xmlns=""/>`);
export const xmlDocument = (body: string) => `<?xml version="1.0" encoding="utf-8"?>\n${body}`;
export const multistatus = (responses: string[]) => xmlDocument(`<d:multistatus xmlns:d="DAV:">${responses.join("")}</d:multistatus>`);
// rclone and others show s:message to the person.
export const errorBody = (message: string, condition = "") => xmlDocument(`<d:error xmlns:d="DAV:" xmlns:s="http://sabredav.org/ns">${condition}<s:message>${xmlText(message)}</s:message></d:error>`);
