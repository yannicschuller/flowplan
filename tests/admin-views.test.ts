// GET /api/admin in parts (perf/admin-split): `?view=base|people|audit`
// answers only that part, several at once with commas; without `view` the
// whole answer as before (scripts, specs, the feature assistant). The
// sections of the administration ask only for what they show
// (modules/settings/ui/admin-context.tsx useAdminData): the people's part –
// about 1 KB per account, MB on a large instance – only where accounts are
// listed. Commands that change nothing of the bootstrap reload only the
// section's parts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-admin-views-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_UPDATE_CHECK = "off";

const { inRequestScope } = await import("./helpers/next-request");
const { run, id } = await import("../modules/platform/db");
const { createSession, cookieName, adminGroup } = await import("../modules/auth/auth");
const general = await import("../app/api/[...path]/handler");
const { adminOnlyAction } = await import("../modules/settings/admin-only-actions");

const APP = process.env.APP_URL;
async function person(name: string, groups: string[]) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return (await createSession(uid, groups, undefined, {}, new Headers())).token;
}
const admin = await person("Ada", [adminGroup()]);
const member = await person("Mia", []);
for (let i = 0; i < 30; i++) await person(`Person${i}`, []);

async function get(token: string, query = "") {
  const req = new Request(`${APP}/api/admin${query}`, { headers: { cookie: `${cookieName}=${token}` } });
  const { value } = await inRequestScope(req, () => general.GET(req, { params: Promise.resolve({ path: ["admin"] }) }));
  assert.ok(value instanceof Response);
  return value;
}
const keys = async (res: Response) => Object.keys(await res.json()).sort();

const PEOPLE = ["adminIds", "identities", "ldapAccounts", "localAccounts", "managedNames", "sessions", "ssoGroups", "unconfirmed", "userSessions", "userUsage", "users"];

test("without a view: the whole answer, as before", async () => {
  const res = await get(admin);
  assert.equal(res.status, 200);
  const all = await keys(res);
  for (const k of [...PEOPLE, "audit", "settings", "mail", "workspaces", "metrics", "build"]) assert.ok(all.includes(k), k);
});

test("each part answers only its fields; together they are the whole answer", async () => {
  const base = await keys(await get(admin, "?view=base"));
  const people = await keys(await get(admin, "?view=people"));
  const audit = await keys(await get(admin, "?view=audit"));
  assert.deepEqual(people, PEOPLE);
  assert.deepEqual(audit, ["audit"]);
  for (const k of PEOPLE) assert.ok(!base.includes(k), `${k} is not in the base`);
  assert.ok(base.includes("settings") && base.includes("mail") && base.includes("workspaces"));
  assert.deepEqual([...base, ...people, ...audit].sort(), await keys(await get(admin)));
  assert.deepEqual(await keys(await get(admin, "?view=base,audit")), [...base, ...audit].sort());
});

test("the base is small: the accounts are not in it", async () => {
  const base = (await (await get(admin, "?view=base")).text()).length;
  const people = (await (await get(admin, "?view=people")).text()).length;
  assert.ok(people > base / 2, `people ${people}, base ${base}`);
  assert.doesNotMatch(await (await get(admin, "?view=base")).text(), /person12@example\.test/);
});

test("an unknown view is refused; members get nothing", async () => {
  assert.equal((await get(admin, "?view=everything")).status, 400);
  assert.equal((await get(member, "?view=base")).status, 403);
  assert.equal((await get(member)).status, 403);
});

test("commands that change nothing of the bootstrap skip its reload", () => {
  assert.equal(adminOnlyAction({ action: "admin.revoke", userId: "x" }), true);
  assert.equal(adminOnlyAction({ action: "mail.retry" }), true);
  // Settings, names, limits and members show in the app: the bootstrap loads again.
  for (const action of ["admin.settings", "admin.user", "admin.changeName", "admin.deleteUser", "admin.userLimits", "admin.quota", "admin.modules", "admin.branding"]) assert.equal(adminOnlyAction({ action }), false, action);
});

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the sections that list accounts or changes ask for those parts", () => {
  for (const [file, view] of [
    ["modules/settings/ui/admin/users.tsx", "people"],
    ["modules/settings/ui/admin/storage.tsx", "people"],
    ["modules/settings/ui/admin/signin.tsx", "people"],
    ["modules/settings/ui/sso-wizard.tsx", "people"],
    ["modules/settings/ui/admin/audit.tsx", "audit"],
  ]) {
    const s = source(file);
    assert.doesNotMatch(s, /useAdminData\(\)/, file);
    assert.match(s, new RegExp(`useAdminData\\("base", "${view}"\\)`), file);
  }
  // The members dialog of a directory group (opened from AI and limits) loads the people itself.
  assert.match(source("modules/settings/ui/admin/directory-groups.tsx"), /ensure\("people"\)/);
});

test("no other section reads the people's or the audit's fields", async () => {
  const fields = /\b(?:data|d)[?!]?\.(users|userUsage|userSessions|identities|ldapAccounts|localAccounts|managedNames|ssoGroups|unconfirmed|adminIds|audit)\b/;
  const allowed = new Set(["users.tsx", "storage.tsx", "signin.tsx", "audit.tsx", "directory-groups.tsx", "backup-catalog.tsx"]);
  const dir = new URL("../modules/settings/ui/admin/", import.meta.url);
  for (const name of (await import("node:fs")).readdirSync(dir)) {
    if (!name.endsWith(".tsx") || allowed.has(name)) continue;
    const s = readFileSync(new URL(name, dir), "utf8");
    if (!/useAdmin/.test(s)) continue;
    assert.doesNotMatch(s, fields, name);
  }
});

test("the kept answer of the settings is per part: a part reloaded after a change updates it", () => {
  const s = source("modules/settings/ui/admin-context.tsx");
  assert.match(s, /^let kept: Kept \| null = null;$/m);
  // Each answer adds its part to what is kept and to the merged data.
  assert.match(s, /own\.have\.add\(v\)/);
  assert.match(s, /own\.data = \{ \.\.\.own\.data, \.\.\.answer \}/);
  // A provider starts from what is kept for this administrator.
  assert.match(s, /useState<AdminData \| null>\(\(\) => store\.data\)/);
  // The screen asks for a section's parts with its address.
  assert.match(source("modules/settings/ui/settings.tsx"), /users: \["base", "people"\]/);
});
