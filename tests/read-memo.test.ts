import { test } from "node:test";
import { onPostgres, sqliteOnly } from "./helpers/backend";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Identity, Page } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-read-memo-"));
const { one, run, id, lockFor, transaction, writeGeneration } = await import("../lib/db");
const { database } = await import("../lib/db-driver");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { pageRole, requirePage } = await import("../lib/permissions");
const { withReadMemo, memoized } = await import("../lib/read-memo");
const { instanceSettings, saveInstanceSettings } = await import("../lib/instance-settings");
const { instanceAiSettings, userAiSettings } = await import("../lib/ai/settings");
const { storedWorkspaceModules } = await import("../lib/workspace-modules");
const { statementsOf } = await import("./helpers/statement-log");

// Permission lookups are remembered within a request or command until the
// next write (lib/read-memo.ts) – never across requests, never past a
// change of rights.

const account = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
};
const owner = await account("memo-owner"),
  member = await account("memo-member");
const wid = await createWorkspace(owner.id, "Memo");
await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
const space = (await bootstrap(owner, wid)).spaces[0];
const pageId = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space.id, title: "Plan", kind: "document" })) as { id: string }).id;
const childId = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space.id, parentId: pageId, title: "Teil", kind: "document" })) as { id: string }).id;
const page = async (pid: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;

test("nothing is remembered outside a request or command", async () => {
  let calls = 0;
  await memoized("probe", () => ++calls);
  await memoized("probe", () => ++calls);
  assert.equal(calls, 2);
});

test("within a scope a lookup runs once until something is written", async () => {
  await withReadMemo(async () => {
    let calls = 0;
    assert.equal(await memoized("probe", () => ++calls), 1);
    assert.equal(await memoized("probe", () => ++calls), 1);
    const before = writeGeneration();
    await run("UPDATE pages SET title=title WHERE id=?", pageId);
    assert.ok(writeGeneration() > before);
    assert.equal(await memoized("probe", () => ++calls), 2);
  });
});

test("a write in the same scope changes the rights the next check sees", async () => {
  await withReadMemo(async () => {
    assert.equal(await pageRole(member, await page(childId)), "editor");
    await run("INSERT INTO grants(resource_id,user_id,group_id,role) VALUES(?,?,?,?)", pageId, member.id, "", "viewer");
    // Inherited from the parent page.
    assert.equal(await pageRole(member, await page(childId)), "viewer");
    await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, member.id);
    assert.equal(await pageRole(member, await page(childId)), null);
    await assert.rejects(async () => await requirePage(member, childId), /Keine Berechtigung/);
    await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
    await run("DELETE FROM grants WHERE resource_id=? AND user_id=?", pageId, member.id);
    assert.equal(await pageRole(member, await page(childId)), "editor");
  });
});

test("a rolled back change of rights is forgotten too", async () => {
  await withReadMemo(async () => {
    assert.equal(await pageRole(member, await page(pageId)), "editor");
    await assert.rejects(async () =>
      await transaction(async () => {
        await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, member.id);
        assert.equal(await pageRole(member, await page(pageId)), null);
        throw new Error("abort");
      }),
    );
    assert.equal(await pageRole(member, await page(pageId)), "editor");
  });
});

test("scopes do not share what they remember", { skip: sqliteOnly }, async () => {
  // Another connection (a script on the same file) takes the membership away
  // while a scope has looked it up: the next request sees the change.
  const other = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  try {
    await withReadMemo(async () => {
      assert.equal(await pageRole(member, await page(pageId)), "editor");
      other.prepare("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?").run(wid, member.id);
      await withReadMemo(async () => {
        // The inner call joins the scope of the outer one.
        assert.equal(await pageRole(member, await page(pageId)), "editor");
      });
    });
    await Promise.all([
      await withReadMemo(async () => {
        assert.equal(await pageRole(member, await page(pageId)), "viewer");
      }),
      await withReadMemo(async () => {
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(await pageRole(member, await page(pageId)), "viewer");
      }),
    ]);
  } finally {
    other.prepare("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?").run(wid, member.id);
    other.close();
  }
});

test("a command that shares a page checks the new rights within itself", async () => {
  const viewer = await account("memo-viewer");
  await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
  const privateSpace = ((await command(owner, { action: "space.create", workspaceId: wid, name: "Privat", private: true })) as { id: string }).id;
  const secret = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: privateSpace, title: "Geheim", kind: "document" })) as { id: string }).id;
  await assert.rejects(async () => await requirePage(viewer, secret));
  await run("INSERT INTO grants(resource_id,user_id,group_id,role) VALUES(?,?,?,?)", secret, viewer.id, "", "viewer");
  assert.equal((await requirePage(viewer, secret)).id, secret);
  // The copy handed out does not change what later checks read.
  await withReadMemo(async () => {
    const copy = (await requirePage(owner, secret)) as Page & { title: string };
    copy.title = "verändert";
    copy.parent_id = null;
    assert.equal((await requirePage(owner, secret)).title, "Geheim");
  });
});

test("the settings of the instance and the AI are read once per request, anew after a write", async () => {
  await saveInstanceSettings({ name: "Vorher" });
  await withReadMemo(async () => {
    const reads = async (fn: () => Promise<unknown>) => (await statementsOf(fn)).statements.filter((s) => /FROM (instance_settings|ai_instance|ai_user_settings|workspaces w LEFT JOIN)/.test(s)).length;
    const ask = async () => {
      const [name, modules] = [(await instanceSettings()).name, (await storedWorkspaceModules(wid)).off];
      await instanceAiSettings();
      await userAiSettings(owner.id);
      return { name, modules };
    };
    assert.equal(await reads(ask), 4);
    assert.equal(await reads(ask), 0);
    // The person's and the workspace's rows by their keys.
    assert.equal(await reads(() => userAiSettings(member.id)), 1);
    await saveInstanceSettings({ name: "Nachher" });
    await run("UPDATE workspaces SET modules_off=? WHERE id=?", JSON.stringify(["whiteboards"]), wid);
    const now = await ask();
    assert.equal(now.name, "Nachher");
    assert.ok(now.modules.includes("whiteboards"));
    await run("UPDATE workspaces SET modules_off=NULL WHERE id=?", wid);
  });
  // Outside a request every use reads.
  assert.equal((await statementsOf(async () => (await instanceSettings(), await instanceSettings()))).statements.length, 2);
});

test("the bootstrap reads no settings twice", async () => {
  const { statements } = await statementsOf(() => withReadMemo(() => bootstrap(owner, wid)));
  for (const table of ["instance_settings", "ai_instance", "ai_user_settings"]) assert.ok(statements.filter((s) => s.includes(` FROM ${table}`)).length <= 1, table);
});

test("a lookup still running when something is written is not remembered", async () => {
  await withReadMemo(async () => {
    let finish!: () => void;
    const slow = memoized("race", () => new Promise<string>((resolve) => (finish = () => resolve("before"))));
    await new Promise((resolve) => setImmediate(resolve));
    await run("UPDATE pages SET title=title WHERE id=?", pageId);
    await memoized("other", () => 1);
    finish();
    assert.equal(await slow, "before");
    assert.equal(await memoized("race", () => "after"), "after");
  });
});

test("PostgreSQL: after waiting for a lock everything is read anew", { skip: !onPostgres && "a lock of another instance" }, async () => {
  await withReadMemo(async () => {
    for (const lock of [() => lockFor("memo-test"), () => one("SELECT id FROM pages WHERE id=? FOR UPDATE", pageId)])
      await transaction(async () => {
        let calls = 0;
        await memoized("locked", () => ++calls);
        await lock();
        assert.equal(await memoized("locked", () => ++calls), 2);
      });
    let calls = 0;
    await memoized("lock option", () => ++calls);
    await database().tx(async () => assert.equal(await memoized("lock option", () => ++calls), 2), { lock: "memo-test" });
  });
});
