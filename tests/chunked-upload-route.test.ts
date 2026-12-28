// POST /api/uploads/<id>/complete asked again after its answer was lost: the
// same answer and one file, with or without a key of the caller; also a photo
// sent without a type loses its location on this way.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import type { Identity } from "../modules/shared/types";
import { heif, LATITUDE } from "./helpers/located-photos";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-chunked-route-"));
process.env.APP_URL = "https://flowplan.example.test";
const { inRequestScope } = await import("./helpers/next-request");
const { run, one, id } = await import("../modules/platform/db");
const { createSession, cookieName } = await import("../modules/auth/auth");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { bootstrap, command } = await import("../modules/api/api");
const { uploadPath } = await import("../modules/platform/storage");
const route = await import("../app/api/uploads/[[...path]]/handler");

const APP = process.env.APP_URL!;
const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ada", "ada@example.test");
const { token } = await createSession(uid, [], undefined, {}, new Headers());
const user: Identity = { id: uid, name: "Ada", email: "ada@example.test", disabled: 0, created_at: "", groups: [], isAdmin: false };
const wid = await createWorkspace(uid, "Uploads");
const spaceId = (await bootstrap(user, wid)).spaces[0].id;
const folder = createdResult(await command(user, { action: "page.create", workspaceId: wid, spaceId, title: "Folder", kind: "folder" })).id;

const answer = z.looseObject({ id: z.string().optional(), code: z.string().optional() });
type Start = { purpose: string; name: string; size: number; type: string; fields: Record<string, string> };
async function call(method: "POST" | "PUT", path: string, body: Start | { size: number } | Buffer, headers: Record<string, string> = {}) {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  const req = new Request(`${APP}/api/uploads${path}`, { method, headers: { cookie: `${cookieName}=${token}`, origin: APP, "content-length": String(data.length), ...headers }, body: new Uint8Array(data) });
  const parts = new URL(req.url).pathname.split("/").slice(3);
  const { value } = await inRequestScope(req, async () => await route[method](req, { params: Promise.resolve({ path: parts.length ? parts : undefined }) }));
  return { status: value.status, body: answer.parse(await value.json()) };
}
async function sent(name: string, data: Buffer, purpose = "upload", fields: Record<string, string> = { pageId: folder }) {
  const started = await call("POST", "", { purpose, name, size: data.length, type: "", fields });
  assert.equal(started.status, 200);
  assert.equal((await call("PUT", `/${String(started.body.id)}?offset=0`, data)).status, 200);
  return `/${String(started.body.id)}/complete`;
}
const files = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files"))!.n);

test("a completed upload answers again with the same file", async () => {
  const data = heif();
  const complete = await sent("IMG_1.heic", data);
  const first = await call("POST", complete, { size: data.length });
  assert.equal(first.status, 200);
  const count = await files();
  // Another key each time, as a client that starts over: still the same one.
  const again: Record<string, string>[] = [{}, { "Idempotency-Key": "another-key-1234" }];
  for (const headers of again) assert.deepEqual(await call("POST", complete, { size: data.length }, headers), first);
  assert.equal(await files(), count);
  const stored = readFileSync(uploadPath(String(first.body.id)));
  assert.equal(stored.length, data.length);
  assert.ok(!stored.includes(LATITUDE));
});

test("two completions at once make one file", async () => {
  const data = Buffer.from("two at once");
  const complete = await sent("twice.txt", data);
  const count = await files();
  const both = await Promise.all([1, 2].map(() => call("POST", complete, { size: data.length })));
  assert.ok(both.some((a) => a.status === 200));
  assert.ok(both.every((a) => a.status === 200 || a.body.code === "idempotency_in_progress"));
  assert.equal(await files(), count + 1);
});

test("a refused completion is not kept; an unknown upload stays unknown", async () => {
  const data = Buffer.from("sized");
  const complete = await sent("size.txt", data);
  assert.equal((await call("POST", complete, { size: 99 })).status, 400);
  assert.equal((await call("POST", complete, { size: data.length })).status, 200);
  assert.equal((await call("POST", `/${id()}/complete`, { size: 5 })).status, 404);
});
