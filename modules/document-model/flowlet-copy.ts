// A Flowlet's block (#1318) in copies, templates and imports, and in what
// leaves for visitors (docs/specs/flowlets.md "Snapshots, templates"). Still
// pictures never need handling here: they are not part of the document
// (modules/flowlets/flowlet-snapshots.ts).
import { z } from "zod";
import { all } from "@/modules/platform/db";
import { cleanHtml } from "./document-server";
import { escapeText } from "./flowlet-snapshot";
import { decodeBindings } from "@/modules/shared/flowlet-manifest";

// The bindings of a copied block: a database copied along is followed,
// every other one is cleared. View and property ids stay, as copies of a
// database keep them.
export function remapBindings(text: Parameters<typeof decodeBindings>[0], pages: ReadonlyMap<string, string>) {
  const next = Object.fromEntries(
    Object.entries(decodeBindings(text)).flatMap(([source, binding]) =>
      pages.has(binding.database) ? [[source, { ...binding, database: pages.get(binding.database)! }]] : [],
    ),
  );
  return Object.keys(next).length ? JSON.stringify(next) : "";
}
// The same on a block's attributes; blocks of other kinds are left alone.
export function remapFlowletBindings(attrs: Record<string, string>, pages: ReadonlyMap<string, string>) {
  if (!("data-plugin-bindings" in attrs)) return attrs;
  const next = remapBindings(attrs["data-plugin-bindings"], pages);
  if (next) attrs["data-plugin-bindings"] = next;
  else delete attrs["data-plugin-bindings"];
  return attrs;
}
type TemplatePayload = { html?: string; database?: { page_id?: string }; rows?: { content?: string }[]; rowTemplates?: { html?: string }[] };
const isText = (value: string | undefined): value is string => z.util.getParsedType(value) === "string";
// A page template's content (modules/templates/page-templates.ts): only bindings to the
// template's own database stay; used, they follow it to the new page (`to`).
export function templateFlowlets(payload: string, to?: string) {
  if (!payload.includes("data-plugin-bindings")) return payload;
  const data: TemplatePayload = JSON.parse(payload);
  const own = data.database?.page_id;
  const pages = new Map(own ? [[own, to ?? own]] : []);
  const html = (value: string) => (value.includes("data-plugin-bindings") ? cleanHtml(value, (tagName, attribs) => ({ tagName, attribs: remapFlowletBindings({ ...attribs }, pages) })) : value);
  if (isText(data.html)) data.html = html(data.html);
  for (const row of data.rows ?? []) if (isText(row.content)) row.content = html(row.content);
  for (const template of data.rowTemplates ?? []) if (isText(template.html)) template.html = html(template.html);
  return JSON.stringify(data);
}

// The blocks of extensions in cleaned HTML (modules/document-model/document-server.ts writes
// every "<", ">" and quote inside an attribute as an entity).
const BLOCK = /<div\b[^>]*\sdata-plugin="([^"]*)"[^>]*>([\s\S]*?)<\/div>/g;
const unescape = (value: string) =>
  value.replace(/&(quot|amp|lt|gt|#39|#x27|apos);/g, (_, e: string) => ({ quot: '"', amp: "&", lt: "<", gt: ">", "#39": "'", "#x27": "'", apos: "'" })[e] ?? "");
export type PluginBlockMatch = { html: string; tag: string; id: string; type: string; label: string; blockId: string; text: string };
export function mapPluginBlocks(html: string, map: (block: PluginBlockMatch) => string) {
  if (!html.includes("data-plugin=")) return html;
  return html.replace(BLOCK, (match: string, id: string, text: string) => {
    const tag = match.slice(0, match.indexOf(">") + 1);
    const attribute = (name: string) => unescape(new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? "");
    return map({ html: match, tag, id: unescape(id), type: attribute("data-plugin-type"), label: attribute("data-plugin-label"), blockId: attribute("data-block-id"), text: unescape(text) });
  });
}
export function pluginBlocks(html: string) {
  const found: PluginBlockMatch[] = [];
  mapPluginBlocks(html, (block) => (found.push(block), block.html));
  return found;
}

// Which of the document's extension blocks are Flowlets: all but those of a
// registered block extension on another address (modules/marketplace/plugins.ts). A block
// whose extension is gone counts as one, so nothing of it leaves either;
// one that names no extension at all (not an id) never was a Flowlet.
export async function flowletIdsIn(html: string): Promise<Set<string>> {
  const ids = [...new Set(pluginBlocks(html).map((b) => b.id))].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  const out = new Set(ids);
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    for (const row of await all<{ id: string }>(`SELECT id FROM plugins WHERE kind<>'bundle' AND id IN (${part.map(() => "?").join(",")})`, ...part)) out.delete(row.id);
  }
  return out;
}

// The block with its name alone: no state, bindings or text.
const bareBlock = (block: PluginBlockMatch) =>
  `${block.tag.replace(/\sdata-plugin-bindings="[^"]*"/g, "").replace(/\sdata-plugin-data="[^"]*"/g, ' data-plugin-data="null"')}${escapeText(block.label || "Flowlet")}</div>`;
// The document as visitors get it: a Flowlet's block without its state, its
// bindings and the text it handed over for search (all of them may come from
// records the visitor may not see).
export async function withoutFlowletData(html: string) {
  if (!html.includes("data-plugin=")) return html;
  const flowlets = await flowletIdsIn(html);
  if (!flowlets.size) return html;
  return mapPluginBlocks(html, (block) => (flowlets.has(block.id) ? bareBlock(block) : block.html));
}
// What a guest saves through a link gets back what they were not shown: the
// block as the members have it. A Flowlet's block the members do not have
// stays without state and bindings.
export async function withFlowletData(html: string, original: string) {
  if (!html.includes("data-plugin=")) return html;
  // (Ids in `html` alone are looked up too: a Flowlet the members do not have here.)
  const flowlets = await flowletIdsIn(html);
  if (!flowlets.size) return html;
  const kept = pluginBlocks(cleanHtml(original)).filter((b) => flowlets.has(b.id));
  const take = (block: PluginBlockMatch) => {
    const same = (b: PluginBlockMatch) => b.id === block.id && b.type === block.type;
    let at = block.blockId ? kept.findIndex((b) => b.blockId === block.blockId && same(b)) : -1;
    // Stored before blocks kept their id in the HTML.
    if (at < 0) at = kept.findIndex((b) => !b.blockId && same(b));
    return at < 0 ? null : kept.splice(at, 1)[0];
  };
  return mapPluginBlocks(html, (block) => {
    if (!flowlets.has(block.id)) return block.html;
    return take(block)?.html ?? bareBlock(block);
  });
}
