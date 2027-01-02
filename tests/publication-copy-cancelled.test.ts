// "Cancel" while a publication is copied ends the request: nothing of the
// copy stays (lib/publication-copy.ts unlessLeft, components/publication-copy.tsx, #2081).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-copy-cancelled-"));
process.env.APP_URL = "https://flowplan.example.test";
const { inRequestScope } = await import("./helpers/next-request");
const { all, run, id, one } = await import("../lib/db");
const { createSession, cookieName } = await import("../lib/auth");
const { createWorkspace } = await import("../lib/seed");
const { bootstrap } = await import("../lib/api");
const general = await import("../app/api/[...path]/handler");

const APP = "https://flowplan.example.test";
const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "copy", "copy@example.test");
const user = { id: uid, name: "copy", email: "copy@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as never;
const workspaceId = await createWorkspace(uid, "Kopien");
const spaceId = (await bootstrap(user, workspaceId)).spaces[0].id;
const { token } = await createSession(uid, [], undefined, {}, new Headers());

async function command(body: Record<string, unknown>, signal?: AbortSignal, key: string | null = id()) {
  const req = new Request(`${APP}/api/command`, {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    headers: { origin: APP, cookie: `${cookieName}=${token}`, "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}) },
  });
  return (await inRequestScope(req, () => general.POST(req as never, { params: Promise.resolve({ path: ["command"] }) }))).value;
}
const pages = async () => (await all<{ id: string }>("SELECT id FROM pages WHERE workspace_id=?", workspaceId)).map((p) => p.id);
async function published(title: string) {
  const page = (await (await command({ action: "page.create", workspaceId, spaceId, title })).json()).id as string;
  await command({ action: "page.publish", pageId: page, enabled: true });
  const { public_token } = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", page))!;
  return { page, copy: { action: "publication.copy", token: public_token, workspaceId, spaceId } };
}
const copies = async () => (await one<{ n: number }>("SELECT count(*) n FROM pages WHERE title LIKE 'Anleitung (%'"))!.n;

test("a copy that is cancelled leaves nothing", async () => {
  const { page, copy } = await published("Anleitung");
  const below = (await (await command({ action: "page.create", workspaceId, spaceId, title: "Kapitel", parentId: page })).json()).id;
  await command({ action: "page.publish", pageId: page, enabled: true, includeChildren: true });
  const before = await pages();
  assert.ok(before.includes(below));

  const left = new AbortController();
  setTimeout(() => left.abort());
  const key = id();
  assert.equal((await command(copy, left.signal, key)).status, 499);
  assert.deepEqual(await pages(), before);

  // Sent once more with the same key it is copied, not answered with the
  // copy that is gone.
  const stays = await command(copy, new AbortController().signal, key);
  assert.equal(stays.status, 200);
  assert.equal(stays.headers.get("idempotent-replayed"), null);
  assert.equal(await copies(), 1);
  assert.ok((await pages()).includes((await stays.json()).id));
});

test("sent again while the cancelled copy is still being made, it is copied", async () => {
  const { copy } = await published("Ablauf");
  const before = (await pages()).length;
  const left = new AbortController();
  const key = id();
  const first = command(copy, left.signal, key);
  setTimeout(() => left.abort());
  const second = command(copy, new AbortController().signal, key);
  const cancelled = await first;
  const stays = await second;
  assert.equal(stays.status, 200);
  const copied = (await stays.json()).id;
  assert.ok((await pages()).includes(copied));
  // On PostgreSQL the second may reserve the key before the first: then the
  // first has nothing of its own, its answer names the second's copy.
  if (cancelled.headers.get("idempotent-replayed") === "true") assert.equal((await cancelled.json()).id, copied);
  else assert.equal(cancelled.status, 499);
  assert.equal((await pages()).length, before + 1);
  // Without a key as well, nothing stays.
  const gone = new AbortController();
  setTimeout(() => gone.abort());
  assert.equal((await command(copy, gone.signal, null)).status, 499);
  assert.equal((await pages()).length, before + 1);
});
