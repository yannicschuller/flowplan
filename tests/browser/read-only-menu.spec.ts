import { expect, test } from "@playwright/test";
import { menuLevel } from "./page-top-bar";
// The menu of a read-only page (#1934): what it keeps from working is
// disabled and says so, in the page and in the page tree; the switch for it
// stays, and with it off everything works again.
test("a read-only page greys out what does not work until it is switched off", async ({ page }) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json();
  };
  await command({ action: "profile.onboarded" });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Mietvertrag ${Date.now()}` });
  await command({ action: "page.update", pageId: id, patch: { locked: true } });
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".locked-notice")).toBeVisible();
  const open = async () => {
    await page.getByRole("button", { name: "Seitenaktionen", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: /^In den Papierkorb/ })).toBeVisible();
  };
  const more = page.getByRole("menuitem", { name: /^Mehr( …)?$/ });
  await open();
  for (const name of [/^Verschieben/, /^Darstellung/, /^In den Papierkorb/]) {
    const entry = page.getByRole("menuitem", { name }).first();
    await expect(entry).toBeDisabled();
    await expect(entry).toContainText("Schreibgeschützt");
  }
  // The copy is another page: duplicating stays.
  await expect(page.getByRole("menuitem", { name: "Duplizieren", exact: true })).toBeEnabled();
  await menuLevel(page);
  await expect(page.getByRole("menuitem", { name: /^Archivieren/ })).toBeDisabled();
  // The menu stays open (#2101): the switch shows what it is now, and turns
  // again without opening anything.
  const lock = page.getByRole("menuitemcheckbox", { name: "Schreibgeschützt" });
  await lock.click();
  await expect(lock).toHaveAttribute("aria-checked", "false");
  await expect(page.locator(".locked-notice")).toHaveCount(0);
  await lock.click();
  await expect(lock).toHaveAttribute("aria-checked", "true");
  await lock.click();
  await expect(lock).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.locator(".locked-notice")).toHaveCount(0);
  await open();
  await expect(page.getByRole("menuitem", { name: "Verschieben …", exact: true })).toBeEnabled();
  await page.getByRole("menuitem", { name: "In den Papierkorb", exact: true }).click();
  await expect.poll(async () => (await page.request.get(`/api/pages/${id}`)).status()).toBe(404);
});

// The same in the page tree's menu, which opens at a point with the page as it
// was then (#2101).
test("a switch in the page tree's menu shows the new state and keeps the menu open", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The tree's menu by right click.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json();
  };
  await command({ action: "profile.onboarded" });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Schalter ${Date.now()}`, kind: "document" });
  await page.goto(`/#page=${id}`);
  await page.locator(`aside.sidebar [data-tree-id="${id}"]`).click({ button: "right" });
  await menuLevel(page);
  const lock = page.getByRole("menuitemcheckbox", { name: "Schreibgeschützt" });
  for (const on of ["true", "false"]) {
    await lock.click();
    await expect(lock).toHaveAttribute("aria-checked", on);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
});

// Whoever only reads a page is offered nothing that changes it, in the page's
// menu and in the page tree's; what is theirs alone stays.
test("a page one may only read offers no action that would be refused", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json();
  };
  await command({ action: "profile.onboarded" });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Nur lesen ${Date.now()}`, kind: "document" });
  await command({ action: "grant.set", resourceId: id, userId: boot.user.id, role: "viewer" });
  await page.goto(`/#page=${id}`);
  await expect(page.getByRole("button", { name: "Seitenaktionen", exact: true })).toBeVisible({ timeout: 30_000 });
  const changes = /^(Umbenennen|Verschieben|Duplizieren|Darstellung|Seitensymbol ändern|Unterseite hinzufügen|Archivieren|In den Papierkorb)/;
  const nothingChanges = async () => {
    const link = page.getByRole("menuitem", { name: "Link kopieren", exact: true });
    const more = page.getByRole("menuitem", { name: /^Mehr( …)?$/ });
    await expect(link.or(more).first()).toBeVisible();
    await expect(page.getByRole("menuitem", { name: changes })).toHaveCount(0);
    let kept = await link.isVisible();
    if (await more.isVisible()) {
      await menuLevel(page);
      await expect(page.getByRole("menuitem", { name: /^(Zurück|QR-Code|In neuem .*Tab öffnen)$/ }).first()).toBeVisible();
      await expect(page.getByRole("menuitem", { name: changes })).toHaveCount(0);
      kept ||= await link.isVisible();
    }
    expect(kept).toBe(true);
    await expect(page.getByRole("menuitemcheckbox", { name: "Schreibgeschützt" })).toHaveCount(0);
  };
  await page.getByRole("button", { name: "Seitenaktionen", exact: true }).click();
  await nothingChanges();
  if (info.project.name !== "desktop") return;
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.locator(`aside.sidebar [data-tree-id="${id}"]`).click({ button: "right" });
  await nothingChanges();
});
