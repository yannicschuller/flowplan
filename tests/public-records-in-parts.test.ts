// A published database's table, list, gallery and board write 500 records into
// the page (a board per column); "Show more" is a plain link to the same view
// with as many again. Hidden records are neither shown nor counted, and a
// relation's links read only the records it names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement as h } from "react";
import type { Identity } from "../lib/types";

// The server's page outside of a request.
const stub = (source: string) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
registerHooks({
  resolve: (name, context, next) =>
    name === "next/headers"
      ? stub("export const cookies=async()=>({get:()=>undefined,getAll:()=>[]});export const headers=async()=>new Headers({'accept-language':'en'});export const draftMode=async()=>({})")
      : name === "next/navigation"
        ? stub("export const notFound=()=>{throw new Error('404')};export const useRouter=()=>({});export const usePathname=()=>'/';export const useSearchParams=()=>new URLSearchParams();export const redirect=()=>{}")
        : name === "next/dynamic"
          ? { url: new URL("./helpers/next-dynamic.ts", import.meta.url).href, shortCircuit: true }
          : next(name, context),
  load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "export default {}", shortCircuit: true } : next(url, context)),
});
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-public-parts-"));
const { one, run, id, transaction } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command } = await import("../lib/api");
const { PublishedPage } = await import("../components/public-page");
const { prerenderToNodeStream } = await import("react-dom/static");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Owner", "owner@example.test");
const owner = { id: uid, name: "Owner", email: "owner@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const act = async (input: Record<string, unknown>) => (await command(owner, input)) as Record<string, string>;
const wid = await createWorkspace(uid, "Public");
const spaceId = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const db = (await act({ action: "page.create", workspaceId: wid, spaceId, title: "Plants", kind: "database", databaseKind: "empty" })).id;
const { version } = (await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", db))!;
await act({
  action: "database.update",
  pageId: db,
  version,
  fields: [
    { id: "title", name: "Name", type: "text" },
    { id: "kind", name: "Kind", type: "select", options: ["Tree", "Herb"] },
    { id: "near", name: "Near", type: "relation", relationPage: db },
  ],
  views: ["table", "list", "gallery", "board"].map((type, i) => ({ id: type, name: type, type, filters: [], sorts: [], default: !i, ...(type === "board" ? { groupBy: "kind" } : {}) })),
} as never);
const TOTAL = 1203;
const ids = Array.from({ length: TOTAL }, () => id());
await transaction(async () => {
  for (const [i, rowId] of ids.entries())
    await run(
      "INSERT INTO rows(id,page_id,cells,position,content,access) VALUES(?,?,?,?,?,?)",
      rowId,
      db,
      JSON.stringify({ title: i < 3 ? `Secret ${i}` : `Plant ${i - 3}`, kind: i % 2 ? "Tree" : "Herb", ...(i === 3 ? { near: [ids[0], ids[4], ids[5]] } : {}) }),
      i,
      "",
      i < 3 ? "private" : "inherit",
    );
});
await act({ action: "page.publish", pageId: db, enabled: true });
const token = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", db))!.public_token;
async function visit(query: Record<string, string>) {
  const { prelude } = await prerenderToNodeStream(h(PublishedPage as never, { token, viewId: query.view, rowId: query.row, query } as never));
  let html = "";
  for await (const chunk of prelude) html += chunk;
  return html.replace(/<!-- -->/g, "");
}
const shown = (html: string) => [...new Set([...html.matchAll(/>(Plant \d+)</g)].map((m) => m[1]))];
const more = (html: string) => [...html.matchAll(/<a class="button public-more" href="([^"]*)">([^<]*)</g)].map((m) => [m[1].replaceAll("&amp;", "&"), m[2]]);

for (const view of ["table", "list", "gallery"])
  test(`a published ${view} comes in parts, each reached by a link`, async () => {
    const first = await visit({ view });
    assert.equal(shown(first).length, 500);
    assert.deepEqual(more(first), [[`/share/${token}?view=${view}&show=1000#more`, "Show more (700)"]]);
    const second = await visit({ view, show: "1000" });
    assert.equal(shown(second).length, 1000);
    // The link leads to the first record that is new.
    assert.match(second, view === "table" ? /<tr id="more"><td><a [^>]*>Plant 500</ : /id="more"[^>]*>(<[^>]*>)*Plant 500</);
    const all = await visit({ view, show: "1500" });
    assert.equal(shown(all).length, 1200);
    assert.deepEqual(more(all), []);
    for (const html of [first, second, all]) assert.doesNotMatch(html, /Secret/);
  });

test("a published board comes in parts per column", async () => {
  const html = await visit({ view: "board" });
  assert.equal(shown(html).length, 1000);
  assert.deepEqual(
    more(html).map(([href, text]) => [href.split("#")[0], text]),
    [[`/share/${token}?view=board&show=1000`, "Show more (100)"], [`/share/${token}?view=board&show=1000`, "Show more (100)"]],
  );
});

test("a record's relation links the records visitors may see", async () => {
  const html = await visit({ view: "table", row: ids[3] });
  assert.match(html, new RegExp(`<a href="/share/${token}\\?row=${ids[4]}">Plant 1</a>`));
  assert.match(html, />Plant 2</);
  assert.doesNotMatch(html, /Secret/);
});

test("how many are shown comes from the address, never less than a part", async () => {
  for (const show of ["0", "-5", "x", "20"]) assert.equal(shown(await visit({ view: "list", show })).length, 500);
});
