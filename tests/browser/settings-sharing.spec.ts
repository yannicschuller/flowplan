import { test, expect, type Page } from "@playwright/test";

// Settings → Freigaben (#1232): a page shared by link and published shows
// up with both, found by its title; the link's right changes and the link
// is deleted right there (the share dialog's commands), "Teilen-Dialog
// öffnen" opens the page's dialog, and an administrator switches to "Alle".
// The security check keeps a summary that links here.
test("Freigaben: list, search, change a link's right, delete it, open the share dialog", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  // An administrator of the test instance (demo accounts may not share).
  test.skip(!process.env.TEST_ADMIN_EMAIL, "Needs an administrator account (TEST_ADMIN_*).");
  await page.request.post("/api/auth/password", { headers: { origin }, data: { email: process.env.TEST_ADMIN_EMAIL, password: process.env.TEST_ADMIN_PASSWORD } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const title = `Freigabe ${Date.now()}-${info.project.name}`;
  const { id: pageId } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" });
  await command({ action: "share.create", workspaceId: boot.workspace.id, pageId, name: "Agentur", role: "viewer" });
  await command({ action: "page.publish", workspaceId: boot.workspace.id, pageId, enabled: true });

  await page.goto("/#settings/sharing");
  const section = page.locator(".sharing-overview");
  await section.getByRole("searchbox", { name: "Nach Seitentitel suchen" }).fill(title);
  const row = section.locator(".sharing-row").filter({ hasText: title });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Im Web veröffentlicht");
  await expect(row).toContainText("Link „Agentur“");

  // The link's right, with the share dialog's checks (share.role).
  const choose = async (combobox: ReturnType<Page["getByRole"]>, label: string, value: string) => {
    await combobox.selectOption(value).catch(async () => {
      await combobox.click();
      await page.getByRole("option", { name: label }).click();
    });
  };
  await choose(row.getByRole("combobox", { name: "Recht des Links „Agentur“" }), "Bearbeiten", "editor");
  await expect(row).toContainText("ohne Schutz");
  const links = (await (await page.request.get(`/api/pages/${pageId}`)).json()).shareLinks as { role: string }[];
  expect(links.map((l) => l.role)).toEqual(["editor"]);

  // Deleting it asks first.
  await row.getByRole("button", { name: "Link löschen" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Löschen" }).click();
  await expect(row).not.toContainText("Agentur");
  await expect(row).toContainText("Im Web veröffentlicht");

  // Filter by kind: forms only – this page has none.
  const forms = section.getByRole("group", { name: "Nach Art filtern" }).getByRole("button", { name: /^Formulare/ });
  if (await forms.count()) {
    await forms.click();
    await expect(row).toHaveCount(0);
    await section.getByRole("group", { name: "Nach Art filtern" }).getByRole("button", { name: /^Alle/ }).click();
  }

  // The page's share dialog by address.
  await row.getByRole("link", { name: "Teilen-Dialog öffnen" }).click();
  await expect(page.getByRole("dialog", { name: "Seite teilen" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Administrators: everyone's shares.
  await page.goto("/#settings/sharing/all");
  await expect(page.getByRole("heading", { name: "Alle Freigaben der Instanz" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Wessen Freigaben" }).getByRole("button", { name: "Alle" })).toHaveAttribute("aria-pressed", "true");

  // The security check: a summary with the way here.
  await page.goto("/#settings/security/shared");
  await expect(page.locator("#shared").getByRole("link", { name: "Alle Freigaben" })).toHaveAttribute("href", "#settings/sharing");
  await command({ action: "page.publish", workspaceId: boot.workspace.id, pageId, enabled: false });
  expect(errors).toEqual([]);
});
