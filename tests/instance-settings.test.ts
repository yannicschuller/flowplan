import { OWN_OFFICE_OFFER } from "../modules/files/office-edit";
import { aboutInfo } from "../modules/instance/about";
import { backendDiagnostics } from "../modules/admin/diagnostics";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(
  join(tmpdir(), "flowplan-instance-"),
);
// No shipped draw.io (vendor/drawio, #454), whatever this checkout holds.
process.env.FLOWPLAN_DRAWIO_DIR = join(process.env.FLOWPLAN_DATA_DIR, "no-drawio");
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { defaultQuotaMb } = await import("../modules/instance/workspace-quota");
const { retentionDays } = await import("../modules/documents/version-history");

async function account(name: string, isAdmin = false): Promise<Identity> {
  const uid = id();
  await run(
    "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
    uid,
    uid,
    name,
    `${name}@example.test`,
  );
  return {
    id: uid,
    name,
    email: `${name}@example.test`,
    groups: isAdmin ? ["flowplan-admins"] : [],
    isAdmin,
    disabled: 0,
    created_at: "",
  };
}
const admin = await account("inst-admin", true),
  person = await account("inst-person");
const wid = await createWorkspace(person.id, "Eigener");

test("admins configure the instance; stored values override the environment", async () => {
  process.env.FLOWPLAN_WORKSPACE_QUOTA_MB = "50";
  process.env.FLOWPLAN_SNAPSHOT_RETENTION_DAYS = "30";
  assert.equal(await defaultQuotaMb(), 50);
  assert.equal(await retentionDays(), 30);
  const settings = {
    name: "Muster GmbH",
    announcement: "Wartung am Samstag",
    defaultQuotaMb: 200,
    retentionDays: 0,
    maxUploadMb: 25,
    allowWorkspaceCreation: false,
  };
  await assert.rejects(
    async () => await command(person, { action: "admin.settings", settings }),
    /Administrator/,
  );
  await assert.rejects(async () =>
    await command(admin, {
      action: "admin.settings",
      settings: { ...settings, maxUploadMb: 0 },
    }),
  );
  await command(admin, { action: "admin.settings", settings });
  assert.equal(await defaultQuotaMb(), 200);
  assert.equal(await retentionDays(), 0);
  assert.deepEqual((await bootstrap(person, wid)).instance, {
    name: "Muster GmbH",
    announcement: "Wartung am Samstag",
    displayTimeZone: null,
    // No banners to click away (modules/admin/instance-banners.ts).
    banners: [],
    allowWorkspaceCreation: false,
    transcription: false,
    // No DRAWIO_URL and no shipped copy: the public diagrams.net (modules/document-model/drawio.ts).
    drawio: { url: "https://embed.diagrams.net/", origin: "https://embed.diagrams.net", external: true },
    mail: false,
    // Invitation links (modules/workspaces/invite-links.ts), for the configurator of a new workspace.
    inviteLinks: true,
    googleEmbeds: true,
    nextcloudServers: [],
    office: OWN_OFFICE_OFFER,
    // No IMPRINT_URL or PRIVACY_URL set.
    legal: {},
    // No FLOWPLAN_MARKETPLACE_URL: the public marketplace (modules/marketplace/marketplace-config.ts).
    marketplace: { origin: "https://marketplace.flowplan.org", version: process.env.FLOWPLAN_VERSION || "" },
    // Settings → Über Flowplan (no update shown to non-admins), with the
    // member view of "Für Bug-Report kopieren" (#630).
    about: { ...aboutInfo(), diagnostics: await backendDiagnostics({ isAdmin: false }) },
    // Where the help menu's Feedback entries lead (#846).
    feedback: { target: "github" },
  });
  await assert.rejects(
    async () => await command(person, { action: "workspace.create", name: "Noch einer" }),
    /nur Admins/,
  );
  assert.ok(
    createdResult(await command(admin, { action: "workspace.create", name: "Admin-Bereich" })).id,
  );
  // Empty values fall back to the environment again.
  await command(admin, {
    action: "admin.settings",
    settings: {
      ...settings,
      defaultQuotaMb: null,
      retentionDays: null,
      allowWorkspaceCreation: true,
    },
  });
  assert.equal(await defaultQuotaMb(), 50);
  assert.equal(await retentionDays(), 30);
  assert.ok(
    createdResult(
      await command(person, {
        action: "workspace.create",
        name: "Jetzt erlaubt",
      }),
    ).id,
  );
  delete process.env.FLOWPLAN_WORKSPACE_QUOTA_MB;
  delete process.env.FLOWPLAN_SNAPSHOT_RETENTION_DAYS;
});
