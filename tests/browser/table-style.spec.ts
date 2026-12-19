import { test, expect } from "@playwright/test";

// #1347: "Tabellenstil" in "Ansicht konfigurieren" of a table. Classic stays
// the default (framed, column lines, shaded header and group rows);
// Minimal drops the frame, the column lines and the shading, keeps a line
// between the rows, and stays with the view after a reload. A grouped
// table folds all its groups from small icons on the tab row (desktop).
test("#1347: a table switches to the minimal style and keeps it", async ({ page }, info) => {
  test.setTimeout(120_000);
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
  await command({ action: "profile.onboarded" });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Stil ${info.project.name}`, kind: "database" });
  const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: first.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], groupBy: "status" }],
  });
  for (const [title, status] of [["Plan A", "Offen"], ["Plan B", "Offen"], ["Plan C", "Erledigt"]])
    await command({ action: "row.create", pageId: db.id, cells: { title, status } });
  const stored = async () => (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.views[0];

  await page.goto(`/#page=${db.id}`);
  const table = page.locator(".data-table");
  await expect(table).toBeVisible({ timeout: 30_000 });
  const row = table.locator("tbody tr[data-row-id]").filter({ hasText: "Plan A" });
  await expect(row).toBeVisible();
  const look = async () =>
    await table.evaluate((el) => {
      const cell = el.querySelector("tbody tr[data-row-id] td:not(.sticky-col):not(:last-child)")!;
      const head = el.querySelector("thead th")!;
      const group = el.querySelector(".database-group-row > th")!;
      const style = (node: Element) => getComputedStyle(node);
      return {
        cellRight: style(cell).borderRightWidth,
        cellBottom: style(cell).borderBottomStyle,
        headTop: style(head).borderTopWidth,
        groupBackground: style(group).backgroundColor,
        groupBottom: style(group).borderBottomWidth,
      };
    });

  // Classic (the default): column lines, a framed header, shaded groups.
  await expect(table).not.toHaveClass(/table-minimal/);
  expect((await stored()).tableStyle).toBeUndefined();
  const classic = await look();
  expect(classic.cellRight).toBe("1px");
  expect(classic.headTop).toBe("1px");
  expect(classic.groupBottom).toBe("1px");
  expect(classic.groupBackground).not.toBe("rgba(0, 0, 0, 0)");

  // Minimal, chosen in "Configure view".
  const settings = page.getByRole("dialog", { name: "Ansicht konfigurieren", exact: true });
  await page.getByTitle("Ansicht und Eigenschaften", { exact: true }).click();
  await expect(settings).toBeVisible();
  const styles = settings.getByRole("radiogroup", { name: "Tabellenstil", exact: true });
  await expect(styles.getByRole("radio", { name: /^Klassisch/ })).toBeChecked();
  await styles.getByRole("radio", { name: /^Minimal/ }).check();
  await expect.poll(async () => (await stored()).tableStyle, { timeout: 15_000 }).toBe("minimal");
  if (process.env.TABLE_STYLE_SCREENSHOT_DIR)
    await page.screenshot({ path: `${process.env.TABLE_STYLE_SCREENSHOT_DIR}/table-style-picker-${info.project.name}.png` });
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();

  const minimal = async () => {
    await expect(table).toHaveClass(/table-minimal/);
    const now = await look();
    expect(now.cellRight).toBe("0px");
    expect(now.cellBottom).toBe("solid");
    expect(now.headTop).toBe("0px");
    expect(now.groupBottom).toBe("0px");
    expect(now.groupBackground).toBe("rgba(0, 0, 0, 0)");
  };
  await minimal();
  // Kept with the view after a reload.
  await page.reload();
  await expect(table).toBeVisible({ timeout: 30_000 });
  await minimal();

  // Desktop: "Alle Gruppen ein-/ausklappen" are icons on the tab row,
  // shown while the pointer is over the database; no buttons above it.
  if (info.project.name === "desktop") {
    await expect(page.locator(".group-view-toolbar")).toHaveCount(0);
    const collapse = page.getByRole("button", { name: "Alle Gruppen einklappen", exact: true });
    const expand = page.getByRole("button", { name: "Alle Gruppen ausklappen", exact: true });
    const shown = async () => await collapse.evaluate((el) => getComputedStyle(el.parentElement!).opacity);
    await page.mouse.move(2, 2);
    await expect.poll(shown).toBe("0");
    await row.hover();
    await expect.poll(shown).toBe("1");
    await collapse.click();
    await expect(table.locator("tbody tr[data-row-id]")).toHaveCount(0);
    await expand.click();
    await expect(table.locator("tbody tr[data-row-id]")).toHaveCount(3);
  }

  // Back to classic: the view forgets the setting.
  await page.getByTitle("Ansicht und Eigenschaften", { exact: true }).click();
  await settings.getByRole("radiogroup", { name: "Tabellenstil", exact: true }).getByRole("radio", { name: /^Klassisch/ }).check();
  await expect.poll(async () => (await stored()).tableStyle, { timeout: 15_000 }).toBeUndefined();
  await page.keyboard.press("Escape");
  await expect(table).not.toHaveClass(/table-minimal/);
  expect(errors).toEqual([]);
});
