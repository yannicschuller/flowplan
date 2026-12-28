// The library (SuperDoc) reads some files into a document that breaks its own
// schema: a drawing it only carries along inside a text run, a field with the
// text it showed last. Alone it shows such a document all the same, but on
// its way through Yjs every node that does not fit is deleted, with
// everything around it. So it is made to fit before that.
import type { JsonMembers } from "@/modules/shared/json-value";

export type DocMark = { type: string; attrs?: JsonMembers };
export type DocJson = { type: string; attrs?: JsonMembers; marks?: DocMark[]; text?: string; content?: DocJson[] };
type NodeType = { isLeaf: boolean; isBlock: boolean; inlineContent: boolean };
type Schema = { nodes: Record<string, NodeType | undefined> };

export function repairDocument(json: DocJson, schema: Schema): DocJson {
  const type = schema.nodes[json.type];
  if (!json.content || !type) return json;
  if (type.isLeaf) {
    const { content: _content, ...rest } = json;
    return rest;
  }
  const content = json.content.flatMap((child): DocJson[] => {
    const known = schema.nodes[child.type];
    // A kind it has no node for: what is in it stays.
    if (!known) return (child.content ?? []).map((inner) => repairDocument(inner, schema));
    if (type.inlineContent && child.type === "passthroughBlock") return [{ ...child, type: "passthroughInline" }];
    if (!type.inlineContent && child.type === "passthroughInline") return [{ ...child, type: "passthroughBlock" }];
    return [repairDocument(child, schema)];
  });
  return { ...json, content };
}

// The other way round: the library shows references to endnotes but has
// nothing that writes them. As a piece it only carries along they stay.
export function keepEndnotes(json: DocJson): DocJson {
  if (json.type === "endnoteReference") {
    const { id, customMarkFollows } = json.attrs ?? {};
    const attributes = { "w:id": String(id), ...(!!customMarkFollows && { "w:customMarkFollows": "1" }) };
    return { type: "passthroughInline", attrs: { originalName: "w:endnoteReference", originalXml: { type: "element", name: "w:endnoteReference", attributes, elements: [] } } };
  }
  return json.content ? { ...json, content: json.content.map(keepEndnotes) } : json;
}
