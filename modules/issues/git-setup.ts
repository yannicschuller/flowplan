// Setting up (or disabling) the Git connection of a database: a new token
// and secret, sealed into the database settings (the `git.setup`/`git.disable`
// commands in modules/api/api.ts). Receiving webhooks over that connection
// stays in modules/issues/git-integration.ts, which re-exports this.
import { randomBytes } from "node:crypto";
import { databaseSettings, storeSettings } from "@/modules/databases/database-settings-store";
import { sealGit } from "@/modules/platform/sealed-values";
import type { Page } from "@/modules/shared/types";

export async function gitSetup(page: Page, action: "git.setup" | "git.disable") {
  const settings = await databaseSettings(page.id);
  if (action === "git.disable") {
    const { git: _git, ...rest } = settings;
    await storeSettings(page.id, rest);
    return { ok: true };
  }
  const git = { token: randomBytes(24).toString("base64url"), secret: randomBytes(24).toString("base64url"), createdAt: new Date().toISOString() };
  // A new address and secret keep the access token of the back-links.
  const access = settings.git?.access;
  await storeSettings(page.id, { ...settings, git: { ...sealGit(page.id, git), ...(!!access && { access }) } });
  return git;
}
