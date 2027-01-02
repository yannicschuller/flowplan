// Duplicating pages and spaces as a job (POST /api/command?background=1,
// lib/copy-job.ts): a small copy is the answer itself, a large one says how
// many pages and files it has and can be cancelled until it writes, which
// leaves nothing behind. Without the parameter – the API, the MCP server –
// the answer is the copy as ever. SQLite and PostgreSQL (DATABASE_URL).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

const data = mkdtempSync(join(tmpdir(), "flowplan-copy-job-"));
process.env.FLOWPLAN_DATA_DIR = data;
process.env.FLOWPLAN_WORKERS = "0";
process.env.APP_URL = "https://flowplan.example.test";
const { inRequestScope } = await import("./helpers/next-request");
const { onPostgres } = await import("./helpers/backend");
const { one, run, id, transaction } = await import("../lib/db");
const { createSession, cookieName } = await import("../lib/auth");
const { createWorkspace, createPage } = await import("../lib/seed");
const { command } = await import("../lib/api");
const { cancelJob, jobOutcome, launchJob, personJobs } = await import("../lib/background-jobs");
const { withCopiesAhead } = await import("../lib/copy-ahead");
const { duplicateSpace } = await import("../lib/workspace-lifecycle");
const { handleMcpMessage } = await import("../lib/mcp");
const { storedDocument } = await import("../lib/document-server");
const general = await import("../app/api/[...path]/handler");
type Step = { phase: string; done: number; total: number };

const APP = "https://flowplan.example.test";
const uploads = join(data, "uploads"),
  incoming = join(uploads, ".incoming");
mkdirSync(uploads, { recursive: true });
const leftovers = () => (existsSync(incoming) ? readdirSync(incoming) : []);
const uid = id();
await run("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,1)", uid, uid, "ana", "ana@example.test");
const ana = { id: uid, name: "ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
const cookie = `${cookieName}=${(await createSession(uid, [], undefined, {}, new Headers())).token}`;
const wid = await createWorkspace(uid, "Kopien");
const count = async (table: "pages" | "files" | "spaces" | "background_jobs") => Number((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n);

// A space of `pages` pages that name each other, the first ones with a file.
async function space(name: string, pages: number, files = 0) {
  const sid = ((await command(ana, { action: "space.create", workspaceId: wid, name })) as { id: string }).id;
  const made: string[] = [];
  for (let i = 0; i < pages; i++) {
    const pid = await createPage(wid, sid, uid, `Seite ${i}`);
    const stored = storedDocument(`<p>Siehe <a href="#page=${made[0] ?? pid}">Seite 0</a> und ${i}.</p>`);
    await run("UPDATE documents SET html=?,state=? WHERE page_id=?", stored.html, stored.state, pid);
    if (i < files) {
      const fid = id();
      writeFileSync(join(uploads, fid), `FILE ${i}`);
      await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pid, "bild.png", "image/png", 6, uid);
    }
    made.push(pid);
  }
  const version = (await one<{ version: number }>("SELECT version FROM spaces WHERE id=?", sid))!.version;
  return { sid, pages: made, input: { action: "space.duplicate", workspaceId: wid, spaceId: sid, version, name: `${name} (Kopie)`, visibility: "team" } };
}
async function post(body: unknown, query = "", headers: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  const req = new Request(`${APP}/api/command${query}`, { method: "POST", body: text, headers: { origin: APP, cookie, "content-type": "application/json", "content-length": String(Buffer.byteLength(text)), ...headers } });
  const { value, settled } = await inRequestScope(req, () => general.POST(req as never, { params: Promise.resolve({ path: ["command"] }) }));
  return { status: value.status, body: (await value.json()) as Record<string, unknown>, settled };
}
async function ended(job: string) {
  for (;;) {
    const state = await jobOutcome(ana, job);
    if (state?.status !== "running") return state as { status: string; value: { id: string; pages: number }; error: { status: number; message: string } } | null;
    await new Promise((r) => setTimeout(r, 5));
  }
}
// Files are copied only when `go` is called.
async function heldFiles<T>(work: (held: { reached: Promise<void>; go: () => void }) => Promise<T>) {
  const copyFile = fsPromises.copyFile;
  let go!: () => void, reach!: () => void;
  const waiting = new Promise<void>((done) => (go = done)),
    reached = new Promise<void>((done) => (reach = done));
  fsPromises.copyFile = async (...args) => {
    reach();
    await waiting;
    return await copyFile(...args);
  };
  syncBuiltinESMExports();
  try {
    return await work({ reached, go });
  } finally {
    go();
    fsPromises.copyFile = copyFile;
    syncBuiltinESMExports();
  }
}
// The clock in leaps, so everything is reported that could be.
async function leaping<T>(work: () => Promise<T>) {
  const now = Date.now;
  let ahead = 0;
  Date.now = () => now() + (ahead += 600);
  try {
    return await work();
  } finally {
    Date.now = now;
  }
}

test("a small copy is answered with itself, in the background as well; refusals keep their status", async () => {
  const { pages, input } = await space("Klein", 2);
  const plain = await post({ action: "page.duplicate", pageId: pages[0] });
  assert.equal(plain.status, 200);
  assert.deepEqual(Object.keys(plain.body).sort(), ["id", "pages"]);
  const jobs = await count("background_jobs");
  const asked = await post({ action: "page.duplicate", pageId: pages[0] }, "?background=1");
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  assert.deepEqual(Object.keys(asked.body).sort(), ["id", "pages"]);
  assert.ok(await one("SELECT 1 FROM pages WHERE id=?", String(asked.body.id)));
  assert.equal(await count("background_jobs"), jobs + 1);
  const refused = await post({ ...input, version: 99 }, "?background=1");
  assert.equal(refused.status, 409);
  assert.match(String(refused.body.error), /inzwischen geändert/);
  assert.equal((await post({ action: "page.update", pageId: pages[0], patch: { title: "x" } }, "?background=1")).status, 400);
  // No running task for the phone apps' widgets.
  assert.deepEqual(await personJobs(ana), []);
});

test("the API and the MCP server wait for the copy, without a job", async () => {
  const { pages, input } = await space("Schnittstellen", 2, 1);
  const jobs = await count("background_jobs");
  const made = await post(input);
  assert.equal(made.status, 200);
  assert.equal(made.body.pages, 2);
  const tool = (await handleMcpMessage({ ...ana, apiScope: "write" } as Identity, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "duplicate_page", arguments: { pageId: pages[0] } } })) as unknown as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  assert.ok(!tool.result.isError, tool.result.content[0].text);
  const copied = JSON.parse(tool.result.content[0].text) as Record<string, unknown>;
  assert.ok(!("job" in copied) && JSON.stringify(copied).length > 20);
  assert.equal(await count("background_jobs"), jobs);
});

test("a large copy answers with its job; sent again it is the same one", async () => {
  const { sid, input } = await space("Groß", 3, 2);
  const key = { "idempotency-key": "copy-space-1" };
  const before = await count("spaces");
  await heldFiles(async ({ go }) => {
    const first = await post(input, "?background=1", key);
    assert.equal(first.status, 202, JSON.stringify(first.body));
    const job = first.body.job as string;
    const state = await jobOutcome(ana, job);
    assert.ok(state?.status === "running" && state.cancellable);
    assert.deepEqual(state.step, { phase: "files", done: 0, total: 2 });
    assert.deepEqual((await post(input, "?background=1", key)).body, { job });
    go();
    const done = await ended(job);
    assert.equal(done?.status, "done", JSON.stringify(done));
    assert.equal(done!.value.pages, 3);
    await first.settled;
  });
  assert.equal(await count("spaces"), before + 1);
  assert.ok(await one("SELECT 1 FROM spaces WHERE id=?", sid));
  assert.deepEqual(leftovers(), []);
});

test("pages, files and saving are counted one after the other", async () => {
  const { input } = await space("Gezählt", 6, 3);
  const steps: Step[] = [],
    shares: number[] = [];
  await leaping(async () => {
    const seen = async () => {
      const state = await jobOutcome(ana, job);
      if (state?.status !== "running") return state;
      if (state.step) steps.push(state.step);
      // Counted beside the transaction (PostgreSQL): with this clock they may
      // overtake each other.
      if (state.progress !== null && !(state.step?.phase === "write" && state.step.done)) shares.push(state.progress);
      return state;
    };
    const job: string = await launchJob(
      ana,
      "copy",
      "space.duplicate",
      async () =>
        await withCopiesAhead(ana, "space.duplicate", input, async () => {
          const state = await seen();
          assert.ok(state?.status === "running" && !state.cancellable, "it writes: too late to cancel");
          return await transaction(async () => await duplicateSpace(ana, input), ana);
        }),
      undefined,
      { cancellable: true },
    );
    for (;;) {
      const state = await seen();
      if (state?.status !== "running") {
        assert.equal(state?.status, "done", JSON.stringify(state));
        break;
      }
      await new Promise((r) => setImmediate(r));
    }
  });
  const phases = [...new Set(steps.map((s) => s.phase))];
  assert.deepEqual(phases, ["prepare", "files", "write"]);
  assert.deepEqual([...new Set(steps.filter((s) => s.phase === "prepare").map((s) => s.total))], [6]);
  assert.ok(steps.some((s) => s.phase === "prepare" && s.done > 0));
  assert.deepEqual([...new Set(steps.filter((s) => s.phase === "files").map((s) => s.total))], [3]);
  assert.deepEqual(shares, [...shares].sort((a, b) => a - b), "the share only grows");
});

test("in the transaction PostgreSQL counts the pages", async (t) => {
  if (!onPostgres) return t.skip("SQLite's one connection belongs to the transaction");
  const { input } = await space("Gespeichert", 4);
  await leaping(async () => {
    const job = await launchJob(ana, "copy", "space.duplicate", async () =>
      await withCopiesAhead(ana, "space.duplicate", input, async () =>
        await transaction(async () => {
          const copy = await duplicateSpace(ana, input);
          // Written apart from the transaction, on a connection of its own.
          for (let i = 0; i < 200; i++) {
            const row = await one<{ outcome: string }>("SELECT outcome FROM background_jobs WHERE id=?", job);
            if (/"phase":"write","done":3,"total":4/.test(row?.outcome ?? "")) return copy;
            await new Promise((r) => setTimeout(r, 10));
          }
          throw new Error("no page was counted");
        }, ana),
      ),
    );
    const done = await ended(job);
    assert.equal(done?.status, "done", JSON.stringify(done));
  });
});

test("cancelled while it copies files: nothing is made and no file stays", async () => {
  const { input, pages } = await space("Abgebrochen", 3, 2);
  const counts = async () => [await count("spaces"), await count("pages"), await count("files"), readdirSync(uploads).filter((name) => name !== ".incoming").length];
  const before = await counts();
  for (const body of [input, { action: "page.duplicate", pageId: pages[0] }, { action: "pages.bulk", workspaceId: wid, operation: "duplicate", pageIds: pages }])
    await heldFiles(async ({ go }) => {
      const { status, body: answer, settled } = await post(body, "?background=1");
      assert.equal(status, 202, JSON.stringify(answer));
      assert.equal(await cancelJob(ana, answer.job as string), true);
      go();
      const end = await ended(answer.job as string);
      assert.deepEqual([end?.status, end?.error.status, end?.error.message], ["failed", 499, "Abgebrochen."]);
      await settled;
    });
  assert.deepEqual(await counts(), before);
  assert.deepEqual(leftovers(), []);
});
