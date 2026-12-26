import { test, expect } from "@playwright/test";
import { onPhone, recordAction, recordSheet } from "./phone-record";

// The icon of a record opened from a gallery card (#1838), and what reading
// mode takes away there: icon, cover (#1836) and the trash (#1837).
test("a record opened from the gallery gets an icon; reading mode hides icon, cover and trash", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Galerie ${info.project.name} ${Date.now()}`, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [{ id: "title", name: "Name", type: "text" }],
    views: [{ id: "gallery", name: "Galerie", type: "gallery", filters: [], sorts: [], gallery: { cover: "record", fit: "cover", size: "medium" } }],
  });
  const row = await command({ action: "row.create", pageId: p.id, cells: { title: "Messestand" } });
  const icon = async () => (await read()).rows.find((r: { id: string }) => r.id === row.id).icon;

  await page.goto(`/#page=${p.id}`);
  const card = page.locator(".record-card", { hasText: "Messestand" });
  await card.click();
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await expect(entry).toBeVisible();
  const picker = page.getByRole("dialog", { name: "Symbol des Eintrags", exact: true });
  await recordAction(page, entry, "Symbol hinzufügen");
  await picker.getByRole("tab", { name: "Symbole", exact: true }).click();
  await picker.getByLabel("Symbole durchsuchen").fill("ziel");
  await picker.getByRole("option", { name: "Symbol Target" }).click();
  await expect(picker).toHaveCount(0);
  await expect.poll(icon).toContain("icon:Target");
  await recordAction(page, entry, "Symbol ändern");
  await picker.getByRole("tab", { name: "Emoji", exact: true }).click();
  await picker.getByRole("searchbox", { name: "Emoji suchen", exact: true }).fill("Rakete");
  await picker.getByRole("button", { name: "Rakete 🚀", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect.poll(icon).toBe("🚀");

  // Reading: icon, cover and trash are gone; back to editing they are there.
  await recordAction(page, entry, "Lesemodus");
  if (onPhone(page)) {
    const sheet = await recordSheet(page, entry);
    await expect(sheet.getByRole("button", { name: "Lesemodus", exact: true })).toBeVisible();
    for (const name of ["Symbol ändern", "Cover hinzufügen", "In den Papierkorb"]) await expect(sheet.getByRole("button", { name, exact: true })).toHaveCount(0);
    return;
  }
  await expect(entry.getByRole("button", { name: "Bearbeiten", exact: true })).toBeVisible();
  for (const name of ["Symbol ändern", "Cover hinzufügen", "In den Papierkorb"]) await expect(entry.getByRole("button", { name, exact: true })).toHaveCount(0);
  await recordAction(page, entry, "Bearbeiten");
  await expect(entry.getByRole("button", { name: "In den Papierkorb", exact: true })).toBeVisible();
});
