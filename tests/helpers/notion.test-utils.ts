// An in-memory Notion (https://api.notion.com/v1, Notion-Version 2022-06-28)
// on a local port, for the export to Notion: it takes what the export
// writes (pages, databases, records, blocks, file uploads) and answers the
// reads of the Notion import with it, as Notion would – so a test can send a
// workspace to "Notion" and read it back.
//
// Only the parts the export and the import use; ids are random UUIDs,
// rich text gets plain_text and default annotations, and every page or
// database gets its child_page / child_database block in its parent.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { tcpAddress } from "./tcp-address";
import { z } from "zod";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type NotionMock = Awaited<ReturnType<typeof notionMock>>;

const richTextItems = z.array(z.looseObject({}));
const bare = (id: string) => id.replaceAll("-", "").toLowerCase();
const ANNOTATIONS = { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: "default" };

export async function notionMock(token: string) {
  const pages = new Map<string, Json>();
  const databases = new Map<string, Json>();
  const blocks = new Map<string, Json>();
  const children = new Map<string, string[]>();
  const uploads = new Map<string, { name: string; mime: string; data?: Buffer; parts: Buffer[]; status: string }>();
  const requests: { method: string; path: string }[] = [];
  let base = "";

  const addChild = (parent: string, blockId: string) => children.set(bare(parent), [...(children.get(bare(parent)) || []), blockId]);
  const richText = (items: Json[] | undefined): Json[] =>
    (items || []).map((item) => {
      if (item.type === "equation") return { ...item, annotations: { ...ANNOTATIONS }, plain_text: item.equation.expression, href: null };
      if (item.type === "mention") {
        const target = pages.get(bare(item.mention.page.id));
        return { ...item, annotations: { ...ANNOTATIONS }, plain_text: titleOf(target) || "Untitled", href: `https://www.notion.so/${bare(item.mention.page.id)}` };
      }
      const link = item.text?.link || null;
      return {
        type: "text",
        text: { content: item.text?.content || "", link },
        annotations: { ...ANNOTATIONS, ...item.annotations },
        plain_text: item.text?.content || "",
        href: link?.url || null,
      };
    });
  const titleOf = (page: Json | undefined) => {
    for (const value of Object.values(z.record(z.string(), z.looseObject({})).parse((page?.properties || {})))) if (value.type === "title") return z.array(z.object({ plain_text: z.string() })).parse(value.title).map((t) => t.plain_text).join("");
    return "";
  };
  // A file as Notion hands it out: an upload becomes a hosted file.
  const file = (value: Json) => {
    if (value?.type !== "file_upload") return value;
    const upload = uploads.get(value.file_upload.id);
    if (!upload || upload.status !== "uploaded") throw Object.assign(new Error("file upload not ready"), { status: 400, code: "validation_error" });
    return { type: "file", file: { url: `${base}/files/${value.file_upload.id}/${encodeURIComponent(upload.name)}`, expiry_time: "2099-01-01T00:00:00.000Z" } };
  };

  function storeBlock(parent: string, input: Json) {
    const id = randomUUID();
    const type = z.string().parse(input.type);
    const { children: kids, ...rawData } = z.looseObject({ rich_text: richTextItems.optional(), caption: richTextItems.optional(), cells: z.array(richTextItems).optional() }).parse(input[type] || {});
    const data = { ...rawData };
    if ("rich_text" in data) data.rich_text = richText(data.rich_text);
    if ("caption" in data) data.caption = richText(data.caption);
    if (type === "table_row") data.cells = (data.cells || []).map(richText);
    const stored = { object: "block", id, type, has_children: false, [type]: ["image", "file", "pdf", "video", "audio"].includes(type) ? { ...data, ...file(data) } : data };
    blocks.set(bare(id), stored);
    addChild(parent, id);
    for (const kid of z.array(z.looseObject({})).optional().parse(kids) || []) storeBlock(id, kid);
    stored.has_children = !!children.get(bare(id))?.length;
    return stored;
  }

  function propertyValue(schema: Json, value: Json) {
    const type = z.string().parse(schema.type);
    const data = value[type];
    switch (type) {
      case "title":
      case "rich_text":
        return { id: schema.id, type, [type]: richText(data) };
      case "select":
        return { id: schema.id, type, select: data ? { name: data.name, color: optionColor(schema, data.name) } : null };
      case "multi_select":
        return { id: schema.id, type, multi_select: (data || []).map((o: Json) => ({ name: o.name, color: optionColor(schema, o.name) })) };
      case "files":
        return { id: schema.id, type, files: (data || []).map((f: Json) => ({ name: f.name, ...file(f) })) };
      case "relation":
        return { id: schema.id, type, relation: data || [], has_more: false };
      default:
        return { id: schema.id, type, [type]: data ?? null };
    }
  }
  // Options a value names that the schema does not have yet are added, as in Notion.
  function optionColor(schema: Json, name: string) {
    const config = schema[schema.type];
    let option = config.options.find((o: Json) => o.name === name);
    if (!option) {
      option = { id: randomUUID(), name, color: "default" };
      config.options.push(option);
    }
    return option.color;
  }
  const emptyValue = (schema: Json) => {
    const empty = { title: [], rich_text: [], select: null, multi_select: [], files: [], relation: [], checkbox: false };
    const hasEmpty = (type: string): type is keyof typeof empty => Object.hasOwn(empty, type);
    return { id: schema.id, type: schema.type, [schema.type]: hasEmpty(schema.type) ? empty[schema.type] : null };
  };
  function schemaProperty(name: string, config: Json, id = name === "title" ? "title" : randomUUID().slice(0, 4)) {
    const type = Object.keys(config)[0];
    const inner = { ...config[type] };
    if (type === "select" || type === "multi_select") inner.options = (inner.options || []).map((o: Json) => ({ id: randomUUID(), color: "default", ...o }));
    return { id, name, type, [type]: inner };
  }

  function createPage(body: Json) {
    const id = randomUUID();
    const parent = z.union([z.object({ type: z.literal("database_id"), database_id: z.string() }), z.object({ type: z.literal("page_id").optional(), page_id: z.string() })]).parse(body.parent);
    const properties: Json = {};
    if (parent.type === "database_id") {
      const db = databases.get(bare(parent.database_id));
      if (!db) throw Object.assign(new Error("database"), { status: 404, code: "object_not_found" });
      for (const [name, schema] of Object.entries(z.record(z.string(), z.looseObject({})).parse(db.properties))) properties[name] = body.properties?.[name] ? propertyValue(schema, body.properties[name]) : emptyValue(schema);
      for (const name of Object.keys(body.properties || {})) if (!db.properties[name]) throw Object.assign(new Error(`no property ${name}`), { status: 400, code: "validation_error" });
    } else {
      if (!pages.has(bare(parent.page_id)) && !blocks.has(bare(parent.page_id))) throw Object.assign(new Error("parent"), { status: 404, code: "object_not_found" });
      properties.title = { id: "title", type: "title", title: richText(body.properties?.title?.title) };
    }
    const page = {
      object: "page",
      id,
      created_time: new Date().toISOString(),
      last_edited_time: new Date().toISOString(),
      parent: parent.type === "database_id" ? { type: "database_id", database_id: parent.database_id } : { type: "page_id", page_id: parent.page_id },
      archived: false,
      icon: body.icon || null,
      cover: null,
      properties,
      url: `https://www.notion.so/${bare(id)}`,
    };
    pages.set(bare(id), page);
    if (parent.type === "page_id") {
      const block = { object: "block", id, type: "child_page", has_children: false, child_page: { title: titleOf(page) } };
      blocks.set(bare(id), block);
      addChild(parent.page_id, id);
    }
    for (const kid of z.array(z.looseObject({})).optional().parse(body.children) || []) storeBlock(id, kid);
    return page;
  }

  function createDatabase(body: Json) {
    const id = randomUUID();
    const properties: Json = {};
    for (const [name, config] of Object.entries(z.record(z.string(), z.looseObject({})).parse((body.properties || {})))) properties[name] = schemaProperty(name, config, "title" in config ? "title" : undefined);
    const titles = Object.values(properties).filter((p: Json) => p.type === "title");
    if (titles.length !== 1) throw Object.assign(new Error("one title property"), { status: 400, code: "validation_error" });
    const db = { object: "database", id, title: richText(body.title), parent: body.parent, is_inline: !!body.is_inline, icon: body.icon || null, properties, url: `https://www.notion.so/${bare(id)}` };
    databases.set(bare(id), db);
    const block = { object: "block", id, type: "child_database", has_children: false, child_database: { title: db.title.map((t: Json) => t.plain_text).join("") } };
    blocks.set(bare(id), block);
    addChild(body.parent.page_id, id);
    return db;
  }

  const list = (results: Json[]) => ({ object: "list", results, has_more: false, next_cursor: null });

  function route(method: string, path: string, json: Json): [number, Json] {
    let m: RegExpExecArray | null;
    if (method === "POST" && path === "/pages") return [200, createPage(json)];
    if (method === "POST" && path === "/databases") return [200, createDatabase(json)];
    if ((m = /^\/pages\/([0-9a-f-]+)$/.exec(path))) {
      const page = pages.get(bare(m[1]));
      if (!page) return [404, { code: "object_not_found" }];
      if (method === "PATCH") {
        const db = databases.get(bare(page.parent.database_id || ""));
        for (const [name, value] of Object.entries(z.record(z.string(), z.looseObject({})).parse((json.properties || {})))) {
          const schema = db?.properties[name];
          if (!schema) return [400, { code: "validation_error" }];
          page.properties[name] = propertyValue(schema, value);
        }
      }
      return [200, page];
    }
    if ((m = /^\/databases\/([0-9a-f-]+)(\/query)?$/.exec(path))) {
      const db = databases.get(bare(m[1]));
      if (!db) return [404, { code: "object_not_found" }];
      if (m[2]) return [200, list([...pages.values()].filter((p) => bare(p.parent.database_id || "") === bare(db.id)))];
      if (method === "PATCH") {
        for (const [name, config] of Object.entries(z.record(z.string(), z.looseObject({})).parse((json.properties || {})))) {
          const property = schemaProperty(name, config);
          if (property.type === "relation" && !databases.has(bare(property.relation.database_id))) return [400, { code: "validation_error" }];
          db.properties[name] = property;
          for (const page of pages.values()) if (bare(page.parent.database_id || "") === bare(db.id)) page.properties[name] = emptyValue(property);
        }
      }
      return [200, db];
    }
    if ((m = /^\/blocks\/([0-9a-f-]+)\/children$/.exec(path))) {
      const parent = bare(m[1]);
      if (!pages.has(parent) && !blocks.has(parent)) return [404, { code: "object_not_found" }];
      if (method === "PATCH") {
        const items = z.array(z.looseObject({})).optional().parse(json.children) || [];
        if (items.length > 100) return [400, { code: "validation_error" }];
        const results = items.map((item) => storeBlock(parent, item));
        const owner = blocks.get(parent);
        if (owner) owner.has_children = true;
        return [200, list(results)];
      }
      return [200, list((children.get(parent) || []).map((id) => blocks.get(bare(id))!))];
    }
    if (method === "POST" && path === "/file_uploads") {
      const id = randomUUID();
      uploads.set(id, { name: json.filename, mime: json.content_type, parts: [], status: "pending" });
      return [200, { object: "file_upload", id, status: "pending" }];
    }
    if (method === "POST" && (m = /^\/file_uploads\/([0-9a-f-]+)\/complete$/.exec(path))) {
      const upload = uploads.get(m[1]);
      if (!upload) return [404, { code: "object_not_found" }];
      upload.data = Buffer.concat(upload.parts);
      upload.status = "uploaded";
      return [200, { object: "file_upload", id: m[1], status: "uploaded" }];
    }
    return [404, { code: "object_not_found" }];
  }

  // The file part of a multipart/form-data body.
  function multipartFile(body: Buffer, type: string) {
    const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(type);
    if (!boundary) return null;
    const marker = Buffer.from(`--${boundary[1] || boundary[2]}`);
    const fields: Record<string, Buffer> = {};
    let at = body.indexOf(marker);
    while (at >= 0) {
      const next = body.indexOf(marker, at + marker.length);
      if (next < 0) break;
      const part = body.subarray(at + marker.length + 2, next - 2);
      const split = part.indexOf("\r\n\r\n");
      const head = part.subarray(0, split).toString();
      const name = /name="([^"]+)"/.exec(head)?.[1];
      if (name) fields[name] = part.subarray(split + 4);
      at = next;
    }
    return fields;
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url || "/", "http://x");
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const raw = Buffer.concat(chunks);
    const send = (status: number, data: Json) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };
    const path = url.pathname.replace(/^\/v1/, "");
    requests.push({ method: req.method || "", path });
    let m: RegExpExecArray | null;
    if ((m = /^\/files\/([0-9a-f-]+)\//.exec(path))) {
      const upload = uploads.get(m[1]);
      if (!upload?.data) return send(404, {});
      res.writeHead(200, { "content-type": upload.mime });
      return res.end(upload.data);
    }
    if (req.headers.authorization !== `Bearer ${token}`) return send(401, { object: "error", code: "unauthorized" });
    if (req.method === "POST" && (m = /^\/file_uploads\/([0-9a-f-]+)\/send$/.exec(path))) {
      const upload = uploads.get(m[1]);
      const fields = multipartFile(raw, String(req.headers["content-type"] || ""));
      if (!upload || !fields?.file) return send(400, { code: "validation_error" });
      upload.parts.push(fields.file);
      if (!fields.part_number) {
        upload.data = fields.file;
        upload.status = "uploaded";
      }
      return send(200, { object: "file_upload", id: m[1], status: upload.status });
    }
    try {
      const [status, data] = route(req.method || "GET", path, raw.length ? JSON.parse(raw.toString()) : {});
      send(status, data);
    } catch (error) {
      const e = z.object({ status: z.number().optional(), code: z.string().optional(), message: z.string() }).parse(error);
      send(e.status || 500, { object: "error", code: e.code || "internal_server_error", message: e.message });
    }
  }

  const server = createServer(async (req, res) => { await handle(req, res); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${tcpAddress(server.address()).port}`;

  // The page the person shares with the integration.
  const rootId = randomUUID();
  pages.set(bare(rootId), {
    object: "page",
    id: rootId,
    parent: { type: "workspace", workspace: true },
    archived: false,
    icon: null,
    cover: null,
    properties: { title: { id: "title", type: "title", title: richText([{ type: "text", text: { content: "Pilot" } }]) } },
  });

  return {
    base: `${base}/v1`,
    rootId,
    pages,
    databases,
    blocks,
    uploads,
    requests,
    childrenOf: (id: string) => (children.get(bare(id)) || []).map((kid) => blocks.get(bare(kid))!),
    titleOf,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
