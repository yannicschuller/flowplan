// Rights matrix: administration, the own account, SSO mappings.
import type { Area, Case } from "./matrix";
import { EVERYONE } from "./matrix";
import { ADMIN, forCase, inWorkspace, join, newPerson, NOBODY, withEnv, withMail, withSettings } from "./access-common";
import { admin, as, editor, viewer, workspace } from "./world";
const { id, one, run } = await import("../../lib/db");
const { exportLimitsFile } = await import("../../lib/limits-file");
const { exportSettingsFile } = await import("../../lib/settings-file");

// Administering a workspace is no right on the instance, and the other way
// round: these are for administrators only, whatever their membership.
const adminOnly = (body: Case["body"], before?: Case["before"], name?: string): Case => ({ as: ADMIN, body, before, name });

const LATE = "rights-late@example.test";
const HOST = "team.example.test";
const waiting = async () => {
  await newPerson("rights-late", { password: "" });
};
const lateId = async () => (await one<{ id: string }>("SELECT id FROM users WHERE email=?", LATE))!.id;
const unconfirmed = async () => {
  withMail();
  await newPerson("rights-late", { verified: false });
};
const marked = async (userId: string) =>
  await run("INSERT INTO unconfirmed_deletions(user_id,due_at,marked_at) VALUES(?,?,?)", userId, Date.now() + 10 * 86_400_000, Date.now());
const profile = async () => {
  withEnv({ APP_ALIASES: `https://${HOST}` });
  await run("INSERT INTO brandings(id,kind,host,settings,updated_at) VALUES(?,'host',?,?,?)", id(), HOST, JSON.stringify({ name: "Team" }), 1);
};
const profileId = async () => (await one<{ id: string }>("SELECT id FROM brandings WHERE host=?", HOST))!.id;
const mapping = async () => {
  await run("INSERT INTO sso_mappings(id,workspace_id,sso_group,role,created_at) VALUES('rights-mapping',?,'staff','viewer',1)", workspace);
};
// A second saved AI provider of the instance (#1912).
const aiProvider = { kind: "ollama", baseUrl: "http://ollama.example.test:11434", model: "m", embeddingModel: "" };
const waitingAi = async () => {
  await run("INSERT INTO ai_saved_providers(id,user_id,name,provider,created_at,updated_at) VALUES('rights-ai',NULL,'',?,1,1)", JSON.stringify(aiProvider));
};
// The administrator also owns the workspace.
const adminOwns = async () => await join(workspace, admin.id, "owner");

export const accessAdmin: Area = {
  "account.deletePlan": { as: EVERYONE, body: () => ({}) },
  "account.delete": [
    {
      as: EVERYONE,
      // Without a password: confirmed with the address. Somebody else
      // administers the instance too, so the administrator may go.
      before: async (_, me) => {
        await run("UPDATE local_accounts SET password_hash='' WHERE user_id=?", me.id);
        await run("UPDATE local_accounts SET is_admin=1 WHERE user_id=?", await newPerson("rights-other-admin"));
      },
      body: (_, me) => ({ confirm: me.email }),
    },
    {
      name: "an account with a password",
      // Only the sign-in route, which checks the password first.
      as: NOBODY,
      body: (_, me) => ({ confirm: me.email }),
    },
  ],
  "account.keepLink": {
    as: EVERYONE,
    before: async (_, me) => {
      withMail();
      await run("UPDATE local_accounts SET email_verified=0 WHERE user_id=?", me.id);
      await marked(me.id);
    },
    body: () => ({}),
  },

  "admin.accountLink": adminOnly(async () => ({ userId: await lateId() }), waiting),
  "admin.ai": adminOnly(() => ({ settings: { enabled: false } })),
  "admin.aiProvider.save": [adminOnly(() => ({ provider: aiProvider })), adminOnly(() => ({ id: "rights-ai", provider: aiProvider }), waitingAi, "one that waits")],
  "admin.aiProvider.use": adminOnly(() => ({ id: "rights-ai" }), waitingAi),
  "admin.aiProvider.delete": adminOnly(() => ({ id: "rights-ai" }), waitingAi),
  "admin.aiQuotas": adminOnly(() => ({ settings: {} })),
  "admin.aiRule": adminOnly(() => ({ scope: "user", target: editor.id, model: null })),
  "admin.aiUser": adminOnly(() => ({ userId: editor.id, allowed: true })),
  "admin.branding": adminOnly(() => ({})),
  "admin.branding.save": [adminOnly(() => ({ settings: {} })), adminOnly(async () => ({ brandingId: await profileId(), settings: { name: "Team" } }), profile, "a host's profile")],
  "admin.branding.remove": adminOnly(() => ({ slot: "logo" })),
  "admin.branding.profile.create": adminOnly(() => ({ host: HOST, name: "Team" }), async () => withEnv({ APP_ALIASES: `https://${HOST}` })),
  "admin.branding.profile.delete": adminOnly(async () => ({ brandingId: await profileId() }), profile),
  "admin.changeEmail": adminOnly(() => ({ userId: editor.id, email: "new@example.test" })),
  "admin.changeName": adminOnly(() => ({ userId: editor.id, name: "Another name" })),
  "admin.chatOnAll": adminOnly(() => ({})),
  "admin.confirmEmail": adminOnly(() => ({ userId: editor.id })),
  "admin.createAccount": [adminOnly(() => ({ name: "New", email: "created@example.test" })), adminOnly(() => ({ name: "New", email: "created@example.test", role: "admin", confirmed: true }), undefined, "an administrator")],
  "admin.deletePlan": adminOnly(() => ({ userId: editor.id })),
  "admin.deleteUser": adminOnly(
    async () => ({ userId: await lateId() }),
    async () => {
      const uid = await newPerson("rights-late");
      await run("UPDATE users SET disabled=1 WHERE id=?", uid);
    },
  ),
  "admin.directoryGroupAdd": adminOnly(() => ({ userId: editor.id, name: "Staff" })),
  "admin.directoryGroupMembers": adminOnly(() => ({ name: "Staff" })),
  "admin.directoryGroupRemove": adminOnly(
    () => ({ userId: editor.id, name: "Staff" }),
    async () => void (await as(admin, { action: "admin.directoryGroupAdd", userId: editor.id, name: "Staff" })),
  ),
  "admin.directoryGroups": adminOnly(() => ({ userId: editor.id })),
  "admin.groupLimits": adminOnly(() => ({ target: "dir:Staff", limits: null })),
  "admin.imageLibrary": adminOnly(() => ({ apiKey: null })),
  "admin.limitsExport": adminOnly(() => ({})),
  "admin.limitsImport": adminOnly(async () => ({ file: await exportLimitsFile(admin), dryRun: false })),
  "admin.localAdmin": adminOnly((_, me) => ({ userId: me.id === editor.id ? viewer.id : editor.id, admin: true })),
  "admin.mergePlan": adminOnly(() => ({ sourceId: viewer.id, targetId: editor.id })),
  "admin.mergeUsers": adminOnly(() => ({ sourceId: viewer.id, targetId: editor.id })),
  "admin.modules": adminOnly(() => ({ userId: editor.id })),
  "admin.modulesApplyAll": adminOnly(() => ({})),
  "admin.quota": adminOnly(() => ({ workspaceId: workspace, quotaMb: 100 })),
  "admin.resetLink": adminOnly(() => ({ userId: editor.id })),
  "admin.revoke": adminOnly(() => ({ userId: editor.id })),
  "admin.settings": [
    adminOnly(() => ({ settings: { name: "Flowplan" } })),
    {
      name: "with the starter content of a space",
      // Read by every new account: only a space the administrator may read.
      as: ADMIN,
      before: async () => await join(workspace, admin.id, "viewer"),
      body: (c) => ({ settings: { starterSpace: c.space } }),
      hidden: NOBODY,
    },
  ],
  "admin.settingsExport": adminOnly(() => ({})),
  "admin.settingsImport": adminOnly(async () => ({ file: await exportSettingsFile(admin), dryRun: false })),
  "admin.settingsLevel": adminOnly(() => ({ userId: editor.id, level: "expert" })),
  "admin.ssoMapping.add": adminOnly(() => ({ ...inWorkspace, ssoGroup: "staff", role: "viewer" })),
  "admin.ssoMapping.delete": adminOnly(() => ({ ...inWorkspace, id: "rights-mapping" }), mapping),
  "admin.twoFactorReset": adminOnly(() => ({ userId: editor.id })),
  "admin.unconfirmedCancel": adminOnly(
    async () => ({ userId: await lateId() }),
    async () => {
      await unconfirmed();
      await marked(await lateId());
    },
  ),
  "admin.unconfirmedMark": adminOnly(async () => ({ userIds: [await lateId()] }), unconfirmed),
  "admin.unconfirmedPlan": adminOnly(async () => ({ userIds: [await lateId()] }), unconfirmed),
  // The question to GitHub is answered here, nothing leaves the test.
  "admin.updateCheck": adminOnly(
    () => ({}),
    async () => {
      withEnv({ FLOWPLAN_VERSION: "0.1.0" });
      forCase(globalThis, { fetch: async () => new Response("[]") });
      await run("DELETE FROM instance_state");
    },
  ),
  "admin.updateLater": adminOnly(() => ({ version: "1.0.0" })),
  "admin.updateNotes": adminOnly(() => ({ userId: editor.id, level: null })),
  "admin.user": adminOnly(() => ({ userId: editor.id, disabled: true })),
  "admin.userLimits": adminOnly(() => ({ userId: editor.id, limits: {} })),
  "admin.workflowLimits": adminOnly(() => ({ limits: {} })),

  // A mapping brings people of the whole instance into the workspace: only
  // an administrator who also owns it.
  "sso.mapping.add": [
    { name: "without the instance's admin right", as: NOBODY, body: () => ({ ...inWorkspace, ssoGroup: "staff", role: "viewer" }) },
    { name: "as an administrator who owns the workspace", as: ADMIN, before: adminOwns, body: () => ({ ...inWorkspace, ssoGroup: "staff", role: "viewer" }) },
  ],
  "sso.mapping.delete": [
    { name: "without the instance's admin right", as: NOBODY, before: mapping, body: () => ({ ...inWorkspace, id: "rights-mapping" }) },
    {
      name: "as an administrator who owns the workspace",
      as: ADMIN,
      before: async () => {
        await adminOwns();
        await mapping();
      },
      body: () => ({ ...inWorkspace, id: "rights-mapping" }),
    },
  ],
};
