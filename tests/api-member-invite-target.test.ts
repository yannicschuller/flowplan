// member.invite (modules/api/api.ts): which existing account becomes a
// member at once – a confirmed address in any letter case, never a
// deleted, unconfirmed, disabled or demo account. Pinned before the lookup
// moved to the query builder; runs on SQLite and, with DATABASE_URL, on
// PostgreSQL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-api-invite-target-"));
const { id, run, one } = await import("../modules/platform/db");
const { command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");

async function account(email: string, extra: { subject?: string; verified?: number; disabled?: number; demo?: boolean } = {}) {
  const uid = id();
  await run(
    "INSERT INTO users(id,subject,name,email,email_verified,disabled,demo_until) VALUES(?,?,?,?,?,?,?)",
    uid,
    extra.subject ?? `local:${uid}`,
    email,
    email,
    extra.verified ?? 1,
    extra.disabled ?? 0,
    extra.demo ? Date.now() + 86_400_000 : null,
  );
  return uid;
}
const ownerId = await account("owner@example.test");
const owner: Identity = { id: ownerId, name: "Owner", email: "owner@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Invites");
const member = async (uid: string) => !!(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", wid, uid));
const invite = (email: string) => command(owner, { action: "member.invite", workspaceId: wid, email, role: "editor" });

test("a confirmed account joins at once, whatever the letter case of its address", async () => {
  const uid = await account("Mixed.Case@Example.test");
  await invite("mixed.case@example.test");
  assert.equal(await member(uid), true);
});

test("deleted, unconfirmed, disabled and demo accounts keep the invitation instead", async () => {
  const gone = await account("gone@example.test", { subject: "deleted:old" });
  const unconfirmed = await account("new@example.test", { verified: 0 });
  const disabled = await account("off@example.test", { disabled: 1 });
  const demo = await account("demo@example.test", { demo: true });
  for (const email of ["gone@example.test", "new@example.test", "off@example.test", "demo@example.test"]) await invite(email);
  for (const uid of [gone, unconfirmed, disabled, demo]) assert.equal(await member(uid), false);
  const open = await one<{ n: number }>("SELECT COUNT(*) AS n FROM invites WHERE workspace_id=? AND token IS NOT NULL", wid);
  assert.equal(Number(open?.n), 4);
});
