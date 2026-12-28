import { test, expect } from "@playwright/test";
import { onPhone, recordAction, recordSheet } from "./phone-record";

// The icon of a record opened from a gallery card (#1838), and what reading
// mode takes away there: icon, cover (#1836) and the trash (#1837).
test("a record opened from the gallery gets an icon; reading mode hides icon, cover and trash", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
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
  if (onPhone(page)) {
    await recordAction(page, entry, "Lesemodus");
    const sheet = await recordSheet(page, entry);
    await expect(sheet.getByRole("button", { name: "Lesemodus", exact: true })).toBeVisible();
    for (const name of ["Symbol ändern", "Cover hinzufügen", "In den Papierkorb"]) await expect(sheet.getByRole("button", { name, exact: true })).toHaveCount(0);
    return;
  }
  // K-Note: the switch and the trash are in the record's menu.
  const menu = page.getByRole("menu", { name: "Weitere Aktionen" }),
    reading = menu.getByRole("menuitemcheckbox", { name: "Lesemodus" }),
    trash = menu.getByRole("menuitem", { name: "In den Papierkorb" });
  const openMenu = () => entry.getByRole("button", { name: "Weitere Aktionen" }).click();
  await openMenu();
  await expect(trash).toBeVisible();
  await reading.click();
  await expect(menu).toHaveCount(0);
  for (const name of ["Symbol ändern", "Cover hinzufügen"]) await expect(entry.getByRole("button", { name, exact: true })).toHaveCount(0);
  await openMenu();
  await expect(reading).toBeChecked();
  await expect(trash).toHaveCount(0);
  await reading.click();
  await expect(menu).toHaveCount(0);
  await expect(entry.getByRole("button", { name: "Symbol ändern", exact: true })).toBeVisible();
  await openMenu();
  await expect(trash).toBeVisible();
});

// The same from a gallery in a document, grouped, with the record's own text
// as preview, in the dialog and beside the page.
for (const open of ["center", "side"] as const)
  test(`a gallery in a document: a record's icon, opened ${open}`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "A phone always fills the screen.");
    const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
    await page.request.post("/api/auth/demo", { headers: { origin } });
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const command = async <Input extends { action: string }>(data: Input) => {
      const response = await page.request.post("/api/command", { headers: { origin }, data });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    const create = (kind: string, title: string) => command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind, title });
    const read = async (id: string) => (await page.request.get(`/api/pages/${id}`)).json();
    const source = await create("database", `Quelle ${open} ${Date.now()}`), host = await create("document", `Seite ${open} ${Date.now()}`);
    const gallery = { filters: [], sorts: [], type: "gallery", recordLayout: { open }, gallery: { cover: "document", fit: "cover", size: "medium" } };
    await command({
      action: "database.update",
      pageId: source.id,
      version: (await read(source.id)).database.version,
      fields: [{ id: "title", name: "Name", type: "text" }, { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] }],
      views: [{ ...gallery, id: "gallery", name: "Galerie" }, { ...gallery, id: "grouped", name: "Gruppen", groupBy: "status" }],
    });
    const row = await command({ action: "row.create", pageId: source.id, cells: { title: "Messestand", status: "Offen" } });
    const icon = async () => (await read(source.id)).rows.find((r: { id: string }) => r.id === row.id).icon;
    const { htmlState, escaped } = await import("../../modules/document-model/document-server");
    const views = escaped(JSON.stringify((await read(source.id)).database.views));
    const html = `<p>Oben.</p><div data-linked-database="${crypto.randomUUID()}" data-linked-source="${source.id}" data-linked-version="1" data-linked-views="${views}">Linked</div><p>Unten.</p>`;
    await command({ action: "document.sync", pageId: host.id, generation: (await read(host.id)).generation, update: Buffer.from(htmlState(html)).toString("base64") });

    const pick = async (id: string, symbol: string) => {
      await page.locator(".record-card", { hasText: "Messestand" }).first().click();
      const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
      await entry.getByRole("button", { name: /^Symbol (hinzufügen|ändern)$/ }).click();
      const picker = page.getByRole("dialog", { name: "Symbol des Eintrags", exact: true });
      await picker.getByRole("tab", { name: "Symbole", exact: true }).click();
      await picker.getByLabel("Symbole durchsuchen").fill(symbol);
      await picker.getByRole("option", { name: `Symbol ${symbol}` }).first().click();
      await expect(picker, id).toHaveCount(0);
      await expect.poll(icon).toContain(`icon:${symbol}`);
      await page.keyboard.press("Escape");
      await expect(entry).toHaveCount(0);
    };
    await page.goto(`/#page=${host.id}`);
    await pick("embedded", "Target");
    await page.goto(`/#page=${source.id}&view=grouped`);
    await pick("grouped", "Heart");
  });
