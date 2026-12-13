import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-onboarding-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
function checkReply<S extends z.ZodType>(reply: Awaited<ReturnType<typeof command>>, schema: S): asserts reply is z.input<S> {
  schema.parse(reply);
}


async function person(name: string, extra: Partial<Identity> = {}): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "", ...extra };
}

test("a new account sees the introduction once", async () => {
  const ada = await person("Ada");
  const wid = await createWorkspace(ada.id, "Mein Arbeitsbereich");
  assert.equal((await bootstrap(ada, wid)).onboarding, true);
  await command(ada, { action: "profile.onboarded", workspaceId: wid });
  assert.equal((await bootstrap(ada, wid)).onboarding, false);
  // Demo accounts go straight in.
  const demo = await person("Demo", { demo: true });
  assert.equal((await bootstrap(demo, await createWorkspace(demo.id, "Demo"))).onboarding, false);
});

test("the introduction turns e-mail summaries off and on for every kind", async () => {
  const ben = await person("Ben");
  const wid = await createWorkspace(ben.id, "Ben");
  const preferences = z.record(z.string(), z.object({ email: z.boolean(), inbox: z.boolean() }));
  const off = await command(ben, { action: "notification.email", workspaceId: wid, email: false });
  checkReply(off, preferences);
  // The inbox stays as it was (a study reminder has none by default).
  const { notificationDefaults }: { notificationDefaults: Record<string, { inbox: boolean }> } = await import("../modules/platform/notification-kinds");
  assert.ok(Object.entries(off).every(([kind, p]) => p.email === false && p.inbox === notificationDefaults[kind].inbox));
  const on = await command(ben, { action: "notification.email", workspaceId: wid, email: true });
  checkReply(on, preferences);
  // On means: as by default – what concerns the person, not every edit.
  assert.equal(on.mention.email, true);
  assert.equal(on.change.email, false);
  await assert.rejects(async () => await command(ben, { action: "notification.email", workspaceId: wid, email: "ja" }));
});
