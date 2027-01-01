import { test, expect } from "@playwright/test";
import { arrived, press } from "./phone-bar";
import { recordAction } from "./phone-record";

// One way to give a record a symbol (#788): the record icon dialog has the
// page icon dialog's tabs Emoji · Symbole · Bild; the emoji tab no longer
// offers "Symbole statt Emojis", and records with one of those legacy
// symbols keep showing it.
test("records get a library symbol in a colour; legacy symbols stay", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Eintragssymbole ${testInfo.project.name} ${Date.now()}`,
    kind: "database",
  });
  const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
  const initial = await read();
  await command({
    action: "database.update",
    pageId: p.id,
    version: initial.database.version,
    fields: [{ id: "title", name: "Name", type: "text" }],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const row = await command({ action: "row.create", pageId: p.id, cells: { title: "Messestand" } });
  const legacy = await command({ action: "row.create", pageId: p.id, cells: { title: "Altes Symbol" } });
  const find = async (id: string) => (await read()).rows.find((r: { id: string }) => r.id === id);
  await command({
    action: "row.appearance",
    pageId: p.id,
    rowId: legacy.id,
    version: (await find(legacy.id)).version,
    icon: "rocket",
  });

  await page.goto(`/#page=${p.id}&row=${row.id}`);
  const entry = page.getByRole("dialog", { name: /^Eintrag „/ });
  await expect(entry).toBeVisible();
  await recordAction(page, entry, "Symbol hinzufügen", "Symbol hinzufügen …");
  const iconDialog = page.getByRole("dialog", { name: "Symbol des Eintrags", exact: true });
  // The same tabs as the page icon dialog, in the same order.
  await expect(iconDialog.getByRole("tab")).toHaveText(["Emoji", "Symbole", "Bild"]);
  await expect(iconDialog.getByRole("searchbox", { name: "Emoji suchen", exact: true })).toBeVisible();
  await expect(iconDialog.getByText("Symbole statt Emojis")).toHaveCount(0);
  await arrived(iconDialog);
  await press(iconDialog.getByRole("tab", { name: "Symbole", exact: true }));
  await iconDialog.getByLabel("Symbole durchsuchen").fill("ziel");
  await press(iconDialog.getByRole("radio", { name: "Farbe Rot" }));
  await expect(iconDialog.getByRole("option", { name: "Symbol Ziel" }).locator('svg[fill="#d44c47"]')).toBeVisible();
  await page.screenshot({ path: `test-results/record-icon-library/${testInfo.project.name}-symbols.png` });
  await press(iconDialog.getByRole("option", { name: "Symbol Ziel" }));
  await expect.poll(async () => (await find(row.id)).icon).toBe("icon:Target:#d44c47");
  await expect(iconDialog).toHaveCount(0);
  // The record header …
  await expect(entry.locator('h2 svg.row-title-icon[fill="#d44c47"]')).toBeVisible();
  // … and opened again: on the Symbole tab with the symbol chosen.
  await recordAction(page, entry, "Symbol ändern", "Symbol ändern …");
  await expect(iconDialog.getByRole("tab", { name: "Symbole", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(iconDialog.getByRole("option", { name: "Symbol Ziel" })).toHaveAttribute("aria-selected", "true");
  await expect(iconDialog.getByRole("radio", { name: "Farbe Rot" })).toHaveAttribute("aria-checked", "true");
  await arrived(iconDialog);
  await press(iconDialog.getByRole("button", { name: "Schließen", exact: true }));
  await expect(iconDialog).toHaveCount(0);
  await entry.getByRole("button", { name: "Schließen", exact: true }).click();
  // The table.
  const cell = (title: string) => page.locator(".title-cell").filter({ hasText: title });
  await expect(cell("Messestand").locator('svg[fill="#d44c47"]')).toBeVisible();
  // A legacy symbol is drawn as before: the line icon in the text colour.
  await expect(cell("Altes Symbol").locator('svg.row-icon[fill="currentColor"]')).toBeVisible();
  await page.reload();
  await expect(cell("Messestand").locator('svg[fill="#d44c47"]')).toBeVisible();
  await expect(cell("Altes Symbol").locator('svg.row-icon[fill="currentColor"]')).toBeVisible();
  expect((await find(legacy.id)).icon).toBe("rocket");

  // The legacy record's dialog: it is not a library symbol (other weight and
  // colour), so the Symbole tab shows nothing as chosen.
  await page.goto(`/#page=${p.id}&row=${legacy.id}`);
  await expect(entry).toBeVisible();
  await expect(entry.locator('h2 svg.row-title-icon[fill="currentColor"]')).toBeVisible();
  await recordAction(page, entry, "Symbol ändern", "Symbol ändern …");
  await expect(iconDialog.getByRole("tab", { name: "Emoji", exact: true })).toHaveAttribute("aria-selected", "true");
  await arrived(iconDialog);
  await press(iconDialog.getByRole("tab", { name: "Symbole", exact: true }));
  await expect(iconDialog.getByRole("option").first()).toBeVisible();
  await expect(iconDialog.locator('[role="option"][aria-selected="true"]')).toHaveCount(0);
  await press(iconDialog.getByRole("button", { name: "Schließen", exact: true }));
  expect((await find(legacy.id)).icon).toBe("rocket");
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
