// "Arbeitsbereich erstellen" as a configurator (components/workspace-wizard.tsx):
//   - the purposes' presets (lib/workspace-presets.ts): every purpose pre-fills
//     blocks, spaces and look; "Leer" is exactly a workspace with only a name;
//     what the instance switched off is left to the instance;
//   - the steps of a setup (lib/workspace-setup.ts setupSteps): order, the
//     whole switch list, each address once;
//   - workspace.create with `setup`: everything applied in one transaction
//     (spaces, blocks, symbol, library, accent, invitation link, invitation),
//     audited once; a failing step leaves nothing behind; a name alone stays
//     as before; the creation limit and the input are checked first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-workspace-setup-"));
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.OIDC_ISSUER;
const { id, one, all, run } = await import("../lib/db");
const { command } = await import("../lib/api");
const { identityFromToken } = await import("../lib/auth");
const { FEATURE_MODULES, OPT_IN_MODULES } = await import("../lib/feature-modules");
const presets = await import("../lib/workspace-presets");
const { setupSteps, setupSummary, withTypedInvite, workspaceSetupSchema } = await import("../lib/workspace-setup");
const { storedWorkspaceModules } = await import("../lib/workspace-modules");
const { navigationOf } = await import("../lib/workspace-navigation");
const { saveInstanceSettings } = await import("../lib/instance-settings");

const de = (d: string) => d;
const en = (_d: string, e: string) => e;

async function account(name: string, admin = false) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, `local:${uid}`, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  const identity = (await identityFromToken(token))!;
  return { ...identity, isAdmin: admin } as Identity;
}
const workspacesOf = async (user: Identity) => (await all<{ workspace_id: string }>("SELECT workspace_id FROM members WHERE user_id=?", user.id)).map((r) => r.workspace_id);

test("every purpose has a preset; Leer is what a name alone creates", () => {
  assert.deepEqual(
    presets.WORKSPACE_PRESETS.map((p) => p.id),
    [...presets.PURPOSES],
  );
  assert.equal(presets.DEFAULT_PURPOSE, "empty");
  const empty = presets.presetDraft("empty", de);
  assert.deepEqual(empty.off, [...OPT_IN_MODULES]);
  assert.deepEqual(empty.spaces, ["Teamspace"]);
  assert.equal(empty.icon, null);
  assert.equal(empty.accent, null);
  assert.equal(empty.library, false);
  assert.ok(presets.isPlainDraft({ ...empty, name: "X" }, de));
  for (const p of presets.WORKSPACE_PRESETS) {
    const draft = presets.presetDraft(p.id, de);
    assert.ok(draft.spaces.length >= 1, p.id);
    assert.ok(draft.spaces.every((s) => s.trim().length > 0), p.id);
    // Names in both languages.
    assert.ok(p.label.de && p.label.en && p.description.de && p.description.en, p.id);
    if (p.id !== "empty") assert.ok(!presets.isPlainDraft(draft, de), p.id);
    // Valid input for the server.
    assert.ok(workspaceSetupSchema.safeParse({ purpose: p.id, spaces: draft.spaces, modulesOff: draft.off, ...(draft.icon ? { icon: draft.icon } : {}), ...(draft.accent ? { accent: draft.accent } : {}), library: draft.library, hidden: draft.hidden }).success, p.id);
  }
  assert.deepEqual(presets.presetDraft("team", en).spaces, ["General", "Projects", "Meetings"]);
});

test("the presets pre-fill the blocks as described", () => {
  const off = (p: Parameters<typeof presets.workspacePreset>[0]) => presets.presetDraft(p, de).off;
  // Team: chat, calls and meetings on.
  for (const m of ["chat", "calls", "scheduling", "meetings", "comments"] as const) assert.ok(!off("team").includes(m), m);
  assert.ok(off("team").includes("guestlinks"));
  // Knowledge base: a library without chat and calls, My tasks and the journal hidden.
  const knowledge = presets.presetDraft("knowledge", de);
  assert.equal(knowledge.library, true);
  assert.deepEqual(knowledge.hidden, ["tasks", "journal"]);
  for (const m of ["chat", "calls", "scheduling", "guestlinks"] as const) assert.ok(knowledge.off.includes(m), m);
  // Personal: journal on, nothing of working together.
  assert.ok(!off("personal").includes("journal"));
  for (const m of ["chat", "calls", "comments"] as const) assert.ok(off("personal").includes(m), m);
  assert.equal(presets.workspacePreset("personal").members, false);
  // Requirements: what is on brings what it needs (calendar → views).
  assert.ok(!off("project").includes("views"));
  assert.ok(!off("project").includes("calendar"));
  // A block off takes what needs it along.
  assert.deepEqual(presets.presetModulesOff({ ...presets.workspacePreset("empty"), off: ["views"] }).filter((m) => m === "calendar"), ["calendar"]);
});

test("what the instance switched off is left to the instance", () => {
  // Chat off for the instance: the team preset does not switch it on in
  // the workspace's list, and the preview does not show it.
  const off = presets.presetModulesOff(presets.workspacePreset("team"), ["chat"]);
  assert.ok(off.includes("chat"));
  assert.ok(!off.includes("calls"));
  assert.ok(!presets.shownModules(off, ["chat"]).includes("chat"));
  // A block the instance switched off is not switched off by the preset either.
  assert.ok(!presets.presetModulesOff(presets.workspacePreset("personal"), ["comments"]).includes("comments"));
  assert.ok(!presets.shownModules([], ["comments"]).includes("comments"));
});

test("the steps of a setup", () => {
  const w = "11111111-1111-4111-8111-111111111111",
    s = "22222222-2222-4222-8222-222222222222";
  assert.deepEqual(setupSteps(w, s, {}), []);
  // "Teamspace" kept: no rename.
  assert.deepEqual(setupSteps(w, s, { spaces: ["Teamspace"] }), []);
  const steps = setupSteps(w, s, {
    purpose: "team",
    spaces: [" Allgemein ", "Projekte"],
    modulesOff: ["views"],
    icon: "icon:Users:#337ea9",
    accent: "#2563EB",
    library: true,
    inviteLink: { role: "viewer" },
    invites: [
      { email: "A@example.test", role: "editor" },
      { email: "a@example.test", role: "viewer" },
      { email: "b@example.test", role: "editor" },
    ],
  });
  assert.deepEqual(
    steps.map((x) => x.body.action),
    ["space.update", "space.create", "workspace.modules", "workspace.update", "workspace.theme", "inviteLink.create", "member.invite", "member.invite"],
  );
  assert.deepEqual(steps[0].body, { action: "space.update", spaceId: s, name: "Allgemein" });
  const modules = steps[2].body as { turnOff: string[]; turnOn: string[] };
  // Off with what needs it; every other block on, chat and calls included.
  assert.deepEqual(modules.turnOff, ["views", "calendar"]);
  assert.equal(modules.turnOff.length + modules.turnOn.length, FEATURE_MODULES.length);
  assert.ok(modules.turnOn.includes("chat"));
  assert.deepEqual(steps[3].body, { action: "workspace.update", workspaceId: w, icon: "icon:Users:#337ea9", library: true, hidden: [] });
  assert.deepEqual(steps[4].body, { action: "workspace.theme", workspaceId: w, theme: { accent: "#2563eb" } });
  assert.deepEqual(steps[5].body, { action: "inviteLink.create", workspaceId: w, role: "viewer", expires: "7d" });
  assert.deepEqual(
    steps.slice(6).map((x) => [x.body.email, x.body.role]),
    [
      ["a@example.test", "viewer"],
      ["b@example.test", "editor"],
    ],
  );
  assert.equal(setupSummary({ purpose: "team", spaces: ["A", "B"], accent: "#000000", invites: [{ email: "x@example.test", role: "editor" }] }), "team; spaces 2; look; invites 1");
  // Strict input.
  assert.ok(!workspaceSetupSchema.safeParse({ spaces: [] }).success);
  assert.ok(!workspaceSetupSchema.safeParse({ accent: "red" }).success);
  assert.ok(!workspaceSetupSchema.safeParse({ owner: "x" }).success);
  assert.ok(!workspaceSetupSchema.safeParse({ modulesOff: ["documents"] }).success);
});

test("workspace.create with a setup applies everything in one go", async () => {
  const anna = await account("Anna");
  const result = (await command(anna, {
    action: "workspace.create",
    name: "Design-Team",
    setup: {
      purpose: "team",
      spaces: ["Allgemein", "Projekte", "Besprechungen"],
      modulesOff: presets.presetDraft("team", de).off.concat("chat"),
      icon: "icon:Users:#337ea9",
      accent: "#2563eb",
      library: false,
      hidden: ["graph"],
      inviteLink: { role: "editor" },
      invites: [{ email: "bea@example.test", role: "viewer" }],
    },
  })) as { id: string; inviteLink?: string };
  const wid = result.id;
  assert.match(result.inviteLink ?? "", /^https:\/\/flowplan\.example\.test\/.+/);
  const ws = (await one<{ name: string; icon: string; theme: string; navigation: string }>("SELECT name,icon,theme,navigation FROM workspaces WHERE id=?", wid))!;
  assert.equal(ws.name, "Design-Team");
  assert.equal(ws.icon, "icon:Users:#337ea9");
  assert.deepEqual(JSON.parse(ws.theme), { accent: "#2563eb" });
  assert.deepEqual(navigationOf(ws.navigation), { library: false, hidden: ["graph"] });
  const spaces = (await all<{ name: string }>("SELECT name FROM spaces WHERE workspace_id=? ORDER BY name", wid)).map((s) => s.name);
  assert.deepEqual(spaces, ["Allgemein", "Besprechungen", "Projekte"]);
  const off = (await storedWorkspaceModules(wid)).off;
  assert.ok(off.includes("chat"));
  assert.ok(off.includes("flashcards"));
  assert.ok(!off.includes("calls"));
  assert.ok(!off.includes("scheduling"));
  assert.equal((await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", wid, anna.id))?.role, "owner");
  assert.equal((await one<{ role: string }>("SELECT role FROM invites WHERE workspace_id=? AND email=?", wid, "bea@example.test"))?.role, "viewer");
  assert.equal((await one<{ n: number }>("SELECT count(*) n FROM invite_links WHERE workspace_id=? AND role='editor'", wid))?.n, 1);
  // One entry for the setup, one for the creation.
  const audits = await all<{ action: string; detail: string }>("SELECT action,detail FROM audit WHERE actor_id=? AND action IN ('workspace.create','workspace.setup')", anna.id);
  assert.equal(audits.filter((a) => a.action === "workspace.create").length, 1);
  assert.deepEqual(
    audits.filter((a) => a.action === "workspace.setup").map((a) => a.detail),
    ["team; spaces 3; modules; workspace; look; invite link; invites 1"],
  );
  // The welcome page is in the first space, as without a setup.
  assert.equal((await one<{ n: number }>("SELECT count(*) n FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.workspace_id=? AND s.name='Allgemein'", wid))?.n, 1);
});

test("a failing step leaves nothing behind", async () => {
  const ben = await account("Ben");
  const before = await workspacesOf(ben);
  // An icon the server refuses: the step workspace.update fails after the
  // workspace, its spaces and its blocks were made.
  await assert.rejects(
    command(ben, { action: "workspace.create", name: "Kaputt", setup: { spaces: ["Eins", "Zwei"], modulesOff: [], icon: "not an icon", inviteLink: { role: "editor" } } }),
    (e: Error) => /Symbol/.test(e.message),
  );
  assert.deepEqual(await workspacesOf(ben), before);
  assert.equal((await one<{ n: number }>("SELECT count(*) n FROM workspaces WHERE name='Kaputt'"))?.n, 0);
  assert.equal((await one<{ n: number }>("SELECT count(*) n FROM spaces WHERE name IN ('Eins','Zwei')"))?.n, 0);
  // Invalid input is refused before anything is made.
  await assert.rejects(command(ben, { action: "workspace.create", name: "Kaputt", setup: { accent: "blue" } }));
  assert.equal((await one<{ n: number }>("SELECT count(*) n FROM workspaces WHERE name='Kaputt'"))?.n, 0);
});

test("a name alone stays as before; limits and switches still apply", async () => {
  const cleo = await account("Cleo");
  const { id: wid } = (await command(cleo, { action: "workspace.create", name: "Nur Name" })) as { id: string };
  assert.deepEqual((await all<{ name: string }>("SELECT name FROM spaces WHERE workspace_id=?", wid)).map((s) => s.name), ["Teamspace"]);
  assert.deepEqual((await storedWorkspaceModules(wid)).off, [...OPT_IN_MODULES]);
  assert.equal((await one<{ theme: string | null; navigation: string | null }>("SELECT theme,navigation FROM workspaces WHERE id=?", wid))?.theme ?? null, null);
  // `setup: null` is a name alone too.
  const plain = (await command(cleo, { action: "workspace.create", name: "Auch nur Name", setup: null })) as { id: string; inviteLink?: string };
  assert.equal(plain.inviteLink, undefined);
  // Workspace creation closed for non-admins: refused with a setup as well.
  await saveInstanceSettings({ allowWorkspaceCreation: false });
  try {
    await assert.rejects(command(cleo, { action: "workspace.create", name: "Zu", setup: { spaces: ["A"] } }), (e: Error) => /Admins/.test(e.message));
  } finally {
    await saveInstanceSettings({ allowWorkspaceCreation: true });
  }
  // Invitation links switched off for the instance: the setup fails as a whole.
  await saveInstanceSettings({ inviteLinks: false } as Record<string, unknown>);
  try {
    const count = (await workspacesOf(cleo)).length;
    await assert.rejects(command(cleo, { action: "workspace.create", name: "Mit Link", setup: { inviteLink: { role: "editor" } } }));
    assert.equal((await workspacesOf(cleo)).length, count);
  } finally {
    await saveInstanceSettings({ inviteLinks: true } as Record<string, unknown>);
  }
});

test("an address still in the invitation field counts, something that is none does not get lost", () => {
  const invited = [{ email: "ada@example.test", role: "viewer" as "viewer" | "editor" }];
  assert.equal(withTypedInvite(invited, { email: "  ", role: "editor" }), invited);
  assert.deepEqual(withTypedInvite(invited, { email: " Ben@Example.test ", role: "editor" }), [...invited, { email: "ben@example.test", role: "editor" }]);
  assert.deepEqual(withTypedInvite(invited, { email: "ada@example.test", role: "editor" }), [{ email: "ada@example.test", role: "editor" }]);
  assert.equal(withTypedInvite(invited, { email: "ben@example", role: "editor" }), null);
});
