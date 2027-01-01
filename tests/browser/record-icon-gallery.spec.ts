import { test, expect } from "@playwright/test";
import { onPhone, recordAction, recordSheet, recordMore } from "./phone-record";
import { press } from "./phone-bar";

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
  const entry = page.getByRole("dialog", { name: /^Eintrag „/ });
  await expect(entry).toBeVisible();
  const picker = page.getByRole("dialog", { name: "Symbol des Eintrags", exact: true });
  await recordAction(page, entry, "Symbol hinzufügen", "Symbol hinzufügen …");
  await press(picker.getByRole("tab", { name: "Symbole", exact: true }));
  await picker.getByLabel("Symbole durchsuchen").fill("ziel");
  await press(picker.getByRole("option", { name: "Symbol Ziel" }));
  await expect(picker).toHaveCount(0);
  await expect.poll(icon).toContain("icon:Target");
  await recordAction(page, entry, "Symbol ändern", "Symbol ändern …");
  await press(picker.getByRole("tab", { name: "Emoji", exact: true }));
  await picker.getByRole("searchbox", { name: "Emoji suchen", exact: true }).fill("Rakete");
  await press(picker.getByRole("button", { name: "Rakete 🚀", exact: true }));
  await expect(picker).toHaveCount(0);
  await expect.poll(icon).toBe("🚀");

  // Reading: icon, cover and trash are gone; back to editing they are there.
  await recordAction(page, entry, "Lesemodus");
  if (onPhone(page)) {
    const sheet = await recordSheet(page, entry);
    // The way back stands where reading mode was, named as on a page (#2100).
    await expect(sheet.getByRole("button", { name: "Bearbeiten", exact: true })).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Lesemodus", exact: true })).toHaveCount(0);
    await expect(sheet.getByRole("button", { name: "In den Papierkorb", exact: true })).toHaveCount(0);
    await recordMore(page);
    await expect(sheet.getByRole("button", { name: "QR-Code", exact: true })).toBeVisible();
    for (const name of ["Symbol ändern …", "Cover hinzufügen …"]) await expect(sheet.getByRole("button", { name, exact: true })).toHaveCount(0);
    return;
  }
  await expect(entry.getByRole("button", { name: "Bearbeiten", exact: true })).toBeVisible();
  for (const name of ["Symbol ändern", "Cover hinzufügen", "In den Papierkorb"]) await expect(entry.getByRole("button", { name, exact: true })).toHaveCount(0);
  await recordAction(page, entry, "Bearbeiten");
  await expect(entry.getByRole("button", { name: "In den Papierkorb", exact: true })).toBeVisible();
});

// The same from a gallery in a document, grouped, with the record's own text
// as preview, in the dialog and beside the page.
for (const open of ["center", "side"] as const)
  test(`a gallery in a document: a record's icon, opened ${open}`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "A phone always fills the screen.");
    const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
    await page.request.post("/api/auth/demo", { headers: { origin } });
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const command = async (data: Record<string, unknown>) => {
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
    const { htmlState, escaped } = await import("../../lib/document-server");
    const views = escaped(JSON.stringify((await read(source.id)).database.views));
    const html = `<p>Oben.</p><div data-linked-database="${crypto.randomUUID()}" data-linked-source="${source.id}" data-linked-version="1" data-linked-views="${views}">Linked</div><p>Unten.</p>`;
    await command({ action: "document.sync", pageId: host.id, generation: (await read(host.id)).generation, update: Buffer.from(htmlState(html)).toString("base64") });

    const pick = async (id: string, symbol: string, name: string) => {
      await page.locator(".record-card", { hasText: "Messestand" }).first().click();
      const entry = page.getByRole("dialog", { name: /^Eintrag „/ });
      await entry.getByRole("button", { name: /^Symbol (hinzufügen|ändern)$/ }).click();
      const picker = page.getByRole("dialog", { name: "Symbol des Eintrags", exact: true });
      await picker.getByRole("tab", { name: "Symbole", exact: true }).click();
      await picker.getByLabel("Symbole durchsuchen").fill(symbol);
      await picker.getByRole("option", { name: `Symbol ${name}` }).first().click();
      await expect(picker, id).toHaveCount(0);
      await expect.poll(icon).toContain(`icon:${symbol}`);
      await page.keyboard.press("Escape");
      await expect(entry).toHaveCount(0);
    };
    await page.goto(`/#page=${host.id}`);
    await pick("embedded", "Target", "Ziel");
    await page.goto(`/#page=${source.id}&view=grouped`);
    await pick("grouped", "Heart", "Herz");
  });
