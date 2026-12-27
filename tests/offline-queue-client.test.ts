import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import { installBrowser, openClient, setOnline, type Fault } from "./helpers/offline-client";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-queue-client-"));
process.env.APP_URL = "https://flowplan.test";
const { inRequestScope } = await import("./helpers/next-request");
await import("../modules/api/data-steps");
const { id, one, run } = await import("../modules/platform/db");
const { bootstrap, command, database } = await import("../modules/api/api");
const { createSession, cookieName } = await import("../modules/auth/auth");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { applyQueue, QUEUE_HEADER } = await import("../modules/offline/offline-queue");
const general = await import("../app/api/[...path]/handler");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const me = await person("me");
const colleague = await person("colleague");
const wid = await createWorkspace(me.id, "Queue");
await run("INSERT INTO members VALUES(?,?,?)", wid, colleague.id, "editor");
const spaceId = (await bootstrap(me, wid)).spaces[0].id;
const { token } = await createSession(me.id, [], undefined, {}, new Headers());

let fault: Fault | null = null;
const marks: (string | null)[] = [];
async function route(sent: Request) {
  const headers = new Headers(sent.headers);
  headers.set("cookie", `${cookieName}=${token}`);
  headers.set("origin", "https://flowplan.test");
  const post = sent.method === "POST";
  const req = new Request(sent.url, { method: sent.method, headers, body: post ? await sent.text() : undefined });
  const params = { params: Promise.resolve({ path: new URL(sent.url).pathname.replace("/api/", "").split("/") }) };
  return (await inRequestScope(req, () => (post ? general.POST(req, params) : general.GET(req, params)))).value;
}
after(installBrowser(async (sent) => {
  if (sent.method !== "POST") return await route(sent);
  const mark = sent.headers.get(QUEUE_HEADER);
  marks.push(mark);
  const now = fault;
  fault = null;
  if (now === "gateway") return new Response("<html></html>", { status: 502 });
  if (now === "deadlock") return Response.json({ error: "Fehler" }, { status: mark ? 503 : 500 });
  const answer = await route(sent);
  if (now === "lost") throw new TypeError("Failed to fetch");
  return answer;
}));
const { useOfflineQueue } = await import("../modules/offline/ui/offline-queue");

type Cells = Record<string, string>;
type Step = { mine: Cells; fault?: Fault } | { theirs: Cells } | { online: boolean; fault?: Fault } | "reload" | "delete";
type End = { cells: Cells | null; asked?: Cells[]; notices?: number; marks?: (string | null)[] };
const scenarios: [string, Step[], End][] = [
  ["offline edits of one record arrive in order", [{ online: false }, { mine: { p: "1" } }, { mine: { p: "2", q: "3" } }, { mine: { p: "A" } }, "reload", { online: true }], { cells: { p: "A", q: "3" }, marks: ["1", "1", "1"] }],
  ["a colleague's other property stays", [{ online: false }, { mine: { p: "1" } }, { theirs: { q: "2" } }, { online: true }], { cells: { p: "1", q: "2" }, marks: ["1"] }],
  ["a colleague's value of the same property is asked about", [{ online: false }, { mine: { p: "1" } }, { theirs: { p: "2" } }, { online: true }], { cells: { p: "2", q: "A" }, asked: [{ p: "1" }] }],
  ["an online edit behind a proxy's 502 waits and arrives", [{ mine: { p: "1" }, fault: "gateway" }, { online: true }], { cells: { p: "1", q: "A" }, marks: [null, "1"] }],
  ["an online edit in a deadlock is refused and does not wait", [{ mine: { p: "1" }, fault: "deadlock" }, { online: true }], { cells: { p: "A", q: "A" }, notices: 1, marks: [null] }],
  ["an edit saved without an answer does not come back over a colleague's", [{ mine: { p: "1" }, fault: "lost" }, { theirs: { p: "2" } }, { online: true }], { cells: { p: "2", q: "A" } }],
  ["a waiting edit in a deadlock arrives before the next edit", [{ online: false }, { mine: { p: "1" } }, { online: true, fault: "deadlock" }, { mine: { p: "A" } }], { cells: { p: "A", q: "A" }, marks: ["1", "1", null] }],
  ["a deadlock does not hide a colleague's value", [{ online: false }, { theirs: { p: "2" } }, { mine: { p: "1" } }, { online: true, fault: "deadlock" }], { cells: { p: "2", q: "A" }, asked: [{ p: "1" }] }],
  ["a record deleted offline is gone", [{ online: false }, { mine: { p: "1" } }, "delete", { online: true }], { cells: null }],
];
for (const [name, steps, end] of scenarios)
  test(name, async () => {
    const pageId = createdResult(await command(me, { action: "page.create", workspaceId: wid, spaceId, title: "T", kind: "database" })).id;
    const { version, views } = await database(pageId);
    const fields = ["title", "p", "q"].map((field) => ({ id: field, name: field, type: "text" as const }));
    await command(me, { action: "database.update", pageId, version, views, fields });
    const rowId = createdResult(await command(me, { action: "row.create", pageId, cells: { title: "T", p: "A", q: "A" } })).id;
    const stored = async () => {
      const row = await one<{ cells: string; version: number }>("SELECT cells,version FROM rows WHERE id=?", rowId);
      return row && { cells: { p: JSON.parse(row.cells).p, q: JSON.parse(row.cells).q }, version: row.version };
    };
    const open = () => openClient({ useOfflineQueue, applyQueue }, me.id, pageId);
    setOnline(true);
    marks.length = 0;
    localStorage.clear();
    let client = await open();
    for (const step of steps) {
      if (step === "delete") await client.act({ action: "row.delete", pageId, rowId });
      else if (step === "reload") {
        client.close();
        setOnline(true);
        client = await open();
      } else if ("theirs" in step) await command(colleague, { action: "row.update", pageId, rowId, version: (await stored())!.version, cells: step.theirs });
      else {
        fault = step.fault ?? null;
        if ("mine" in step) await client.act({ action: "row.update", pageId, rowId, cells: step.mine });
        else {
          setOnline(step.online);
          if (step.online) await client.flush();
        }
      }
    }
    await client.load();
    const row = client.rows().find((entry) => entry.id === rowId);
    const screen = row ? { p: row.cells.p, q: row.cells.q } : null;
    const held = (await stored())?.cells ?? null;
    const { queue, conflicts } = client.queue();
    client.close();
    assert.deepEqual({ held, screen, queue }, { held: end.cells, screen: end.cells, queue: [] });
    assert.deepEqual(conflicts.map(({ change }) => change.cells), end.asked ?? []);
    assert.equal(client.notices.length, end.notices ?? 0, client.notices.join(", "));
    if (end.marks) assert.deepEqual(marks, end.marks);
  });
