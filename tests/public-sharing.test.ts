// Who may make something public (#819, modules/publishing/public-sharing.ts): the account
// age with a confirmed address and the daily limit, on every way to make
// something public, overridable per group, never for admins.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-public-sharing-"));
const { id, one, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { instanceSettings, saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { publicSharingVerdict, publicSharingStatus, publicSharingMessage, DAY_MS } = await import("../modules/publishing/public-sharing");
const { resolveUserLimits } = await import("../modules/admin/user-limits");
const { englishMessage } = await import("../modules/i18n/i18n-errors");

const sqlTime = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);
async function person(name: string, { daysOld = 30, verified = true, admin = false } = {}): Promise<Identity> {
  const uid = id();
  await run(
    "INSERT INTO users(id,subject,name,email,created_at,email_verified) VALUES(?,?,?,?,?,?)",
    uid,
    uid,
    name,
    `${name}@example.test`,
    sqlTime(Date.now() - daysOld * DAY_MS),
    verified ? 1 : 0,
  );
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: admin, disabled: 0, created_at: "" };
}
const settings = async (patch: Partial<Awaited<ReturnType<typeof instanceSettings>>>) => saveInstanceSettings({ ...(await instanceSettings()), ...patch });
const status = async <T>(fn: () => Promise<T>) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e) ?? 500;
  }
};

// A workspace with a document and a database with one record, owned by `who`.
async function place(who: Identity) {
  const wid = await createWorkspace(who.id, `Space of ${who.name}`);
  const space = (await bootstrap(who, wid)).spaces[0].id;
  const create = async (extra: { kind?: string; title?: string }) =>
    createdResult(await command(who, { action: "page.create", workspaceId: wid, spaceId: space, title: "Page", ...extra })).id;
  const doc = await create({});
  const db = await create({ kind: "database", title: "Table" });
  const row = id();
  await run("INSERT INTO rows(id,page_id,cells,created_by) VALUES(?,?,?,?)", row, db, JSON.stringify({ title: "Record" }), who.id);
  return { doc, db, row, create };
}
// Every way to make something public, one call each.
const ways = (who: Identity, p: Awaited<ReturnType<typeof place>>) => ({
  publish: () => command(who, { action: "page.publish", pageId: p.doc, enabled: true }),
  link: () => command(who, { action: "share.create", pageId: p.doc, role: "viewer", name: "Link" }),
  recordLink: () => command(who, { action: "record.share.create", pageId: p.db, rowId: p.row, role: "viewer", name: "Link" }),
  recordPublish: () => command(who, { action: "record.publish", pageId: p.db, rowId: p.row, enabled: true }),
  form: () => command(who, { action: "form.update", pageId: p.db, enabled: true, internal: false }),
});

test("the verdict: account age, confirmed address, daily limit, admins", () => {
  const now = Date.UTC(2026, 11, 2, 12);
  const base = { admin: false, createdAt: now - 2 * DAY_MS, emailVerified: true, minAgeDays: 7, daily: 0, recent: [], now };
  const young = publicSharingVerdict(base);
  assert.deepEqual(young, { allowed: false, reason: "age", until: now + 5 * DAY_MS, days: 7 });
  assert.match(publicSharingMessage(young), /erst 7 Tage .* ab 2026-12-07\./);
  assert.equal(englishMessage(publicSharingMessage(young)), "Public links and publications are only possible 7 days after the account was created – for you from 2026-12-07.");
  assert.deepEqual(publicSharingVerdict({ ...base, createdAt: now - 8 * DAY_MS, emailVerified: false }), { allowed: false, reason: "email", until: null });
  assert.deepEqual(publicSharingVerdict({ ...base, createdAt: now - 8 * DAY_MS }), { allowed: true });
  // Without a minimum age the address does not matter.
  assert.deepEqual(publicSharingVerdict({ ...base, minAgeDays: 0, emailVerified: false }), { allowed: true });
  // Two a day: the third waits until the older of the last two is a day old.
  const recent = [now - 20 * 3600_000, now - 3600_000, now - 30 * 3600_000];
  const daily = publicSharingVerdict({ ...base, minAgeDays: 0, daily: 2, recent });
  assert.deepEqual(daily, { allowed: false, reason: "daily", until: now - 20 * 3600_000 + DAY_MS, daily: 2 });
  assert.match(englishMessage(publicSharingMessage(daily)), /^You have already created 2 public links or publications today\. The next one is possible from 2026-12-02 16:00 UTC\.$/);
  assert.deepEqual(publicSharingVerdict({ ...base, minAgeDays: 0, daily: 3, recent }), { allowed: true });
  assert.deepEqual(publicSharingVerdict({ ...base, admin: true }), { allowed: true });
  assert.equal(englishMessage("Bestätige zuerst deine E-Mail-Adresse, um Inhalte öffentlich zu teilen."), "Confirm your e-mail address first to share content publicly.");
});

test("limits: instance default, the most generous group (fewer days), own value", () => {
  const s = { defaultUserStorageMb: null, defaultUserWorkspaces: null, maxUploadMb: 10, publicMinAgeDays: 7, publicDailyLimit: 5 };
  const rules = [
    { target: "dir:Plus", limits: { publicMinAgeDays: 0, publicDaily: 0 } },
    { target: "dir:Some", limits: { publicMinAgeDays: 3, publicDaily: 20 } },
  ];
  assert.deepEqual(
    [resolveUserLimits({}, rules, [], s).values.publicMinAgeDays, resolveUserLimits({}, rules, [], s).values.publicDaily],
    [7, 5],
  );
  const some = resolveUserLimits({}, rules, ["dir:Some"], s);
  assert.deepEqual([some.values.publicMinAgeDays, some.values.publicDaily, some.sources.publicMinAgeDays.from], [3, 20, "group"]);
  const both = resolveUserLimits({}, rules, ["dir:Some", "dir:Plus"], s);
  assert.deepEqual([both.values.publicMinAgeDays, both.values.publicDaily], [0, 0]);
  assert.deepEqual([both.sources.publicMinAgeDays.group, both.sources.publicDaily.group], ["dir:Plus", "dir:Plus"]);
  const own = resolveUserLimits({ publicMinAgeDays: 14 }, rules, ["dir:Plus"], s);
  assert.equal(own.values.publicMinAgeDays, 14);
});

test("a young account and an unconfirmed address may not make anything public – on every path", async () => {
  await settings({ publicMinAgeDays: 7, publicDailyLimit: 0 });
  const young = await person("young", { daysOld: 2 });
  const p = await place(young);
  for (const [name, fn] of Object.entries(ways(young, p))) assert.equal(await status(fn), 403, name);
  assert.equal((await one<{ public_token: string | null }>("SELECT public_token FROM pages WHERE id=?", p.doc))?.public_token, null);
  assert.equal((await one<{ n: number }>("SELECT count(*) n FROM share_links WHERE root_id=?", p.doc))?.n, 0);
  assert.equal((await one<{ n: number }>("SELECT count(*) n FROM record_shares WHERE row_id=?", p.row))?.n, 0);
  assert.equal((await one<{ internal: number }>("SELECT internal FROM forms WHERE page_id=?", p.db))?.internal ?? 1, 1);
  // What the share dialog is told: from when.
  const told = await publicSharingStatus(young);
  assert.equal(told.allowed, false);
  assert.ok(!told.allowed && told.reason === "age" && told.until > Date.now() + 4 * DAY_MS);
  // Members-only forms and plain sharing with people stay possible.
  assert.equal(await status(() => command(young, { action: "form.update", pageId: p.db, enabled: true, internal: true })), 200);

  const unconfirmed = await person("unconfirmed", { daysOld: 30, verified: false });
  const q = await place(unconfirmed);
  for (const [name, fn] of Object.entries(ways(unconfirmed, q))) assert.equal(await status(fn), 403, name);
  assert.deepEqual(await publicSharingStatus(unconfirmed), { allowed: false, reason: "email", until: null });

  const old = await person("old", { daysOld: 30 });
  const r = await place(old);
  for (const [name, fn] of Object.entries(ways(old, r))) assert.equal(await status(fn), 200, name);
  assert.deepEqual(await publicSharingStatus(old), { allowed: true });

  // Admins are exempt.
  const admin = await person("admin", { daysOld: 0, verified: false, admin: true });
  const a = await place(admin);
  for (const [name, fn] of Object.entries(ways(admin, a))) assert.equal(await status(fn), 200, name);
});

test("the daily limit counts new public things only, and a group lifts it", async () => {
  await settings({ publicMinAgeDays: 0, publicDailyLimit: 2 });
  const busy = await person("busy");
  const p = await place(busy);
  const w = ways(busy, p);
  assert.equal(await status(w.publish), 200);
  // Changing a publication that stays public does not count.
  assert.equal(await status(() => command(busy, { action: "page.publish", pageId: p.doc, enabled: true, allowCopy: false })), 200);
  assert.equal(await status(w.form), 200);
  // A form that stays public does not count either.
  assert.equal(await status(w.form), 200);
  assert.equal(await status(w.link), 429);
  assert.equal(await status(w.recordLink), 429);
  assert.equal(await status(w.recordPublish), 429);
  const told = await publicSharingStatus(busy);
  assert.ok(!told.allowed && told.reason === "daily" && told.daily === 2);
  // A day later it is allowed again.
  await run("UPDATE public_share_events SET at=at-? WHERE user_id=?", DAY_MS, busy.id);
  assert.equal(await status(w.link), 200);
  assert.equal((await one<{ n: number }>("SELECT count(*) n FROM public_share_events WHERE user_id=?", busy.id))?.n, 1, "old rows are swept");

  // Members of a paid plan group: unlimited.
  const plus = randomUUID();
  await run("INSERT INTO scim_groups(id,display_name,version,created_at,updated_at) VALUES(?,?,1,?,?)", plus, "Plus", Date.now(), Date.now());
  await run("INSERT INTO group_limits(target,limits,updated_at) VALUES(?,?,?)", "dir:Plus", JSON.stringify({ publicDaily: 0, publicMinAgeDays: 0 }), Date.now());
  const paying = await person("paying", { daysOld: 0, verified: false });
  await run("INSERT INTO scim_group_members(group_id,user_id) VALUES(?,?)", plus, paying.id);
  await settings({ publicMinAgeDays: 7, publicDailyLimit: 1 });
  const q = await place(paying);
  for (const [name, fn] of Object.entries(ways(paying, q))) assert.equal(await status(fn), 200, name);
  await settings({ publicMinAgeDays: 0, publicDailyLimit: 0 });
});
