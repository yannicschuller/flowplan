import { test, expect, type Page } from "@playwright/test";

// #2087 A button property starts an automation for one record: set up in the
// property's settings, pressed in the table, on a card and in the record. A
// press never opens the record.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const record = (page: Page) => page.getByRole("dialog", { name: /^Eintrag „/ });

async function fixture(page: Page, more: Record<string, unknown>[] = []) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.removeItem("flowplan-phone-table");
    } catch {}
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Freigaben ${Date.now()}`, kind: "database" })).id as string;
  const read = async () => (await page.request.get(`/api/pages/${db}`)).json();
  await command({
    action: "database.update",
    pageId: db,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "checked", name: "Geprüft", type: "checkbox" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
      ...more,
    ],
    views: [
      { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] },
      { id: "board", name: "Board", type: "board", groupBy: "status", filters: [], sorts: [] },
    ],
  });
  const rows: string[] = [];
  for (const [title, checked] of [["Reise", true], ["Hotel", false], ["Essen", true]] as const)
    rows.push((await command({ action: "row.create", pageId: db, cells: { title, checked, status: "Offen" } })).id);
  const status = async (row: string) => (await read()).rows.find((r: { id: string }) => r.id === row)?.cells.status;
  return { db, rows, status, command };
}

test("desktop: create a button and its rule, press it with mouse and keyboard", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Set up at the desktop; the phone presses below.");
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { db, rows, status } = await fixture(page);
  await page.goto(`/#page=${db}`);
  await page.getByRole("button", { name: "Eigenschaft hinzufügen", exact: true }).first().click();
  const add = page.getByRole("dialog", { name: "Eigenschaft hinzufügen", exact: true });
  await add.getByLabel("Eigenschaftsname").fill("Freigeben");
  await add.getByLabel("Eigenschaftstyp").selectOption("button");
  await add.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(add).toBeHidden();

  const button = (row: string) => page.locator(`tr[data-row-id="${row}"] .record-button`);
  await expect(page.locator(".record-button")).toHaveCount(3);
  // No rule yet: it says so and leads to a new one with this button.
  await button(rows[0]).click();
  const toast = page.locator(".toast", { hasText: "Keine aktive Automation nutzt den Knopf „Freigeben“." });
  await expect(toast).toBeVisible();
  await expect(record(page)).toHaveCount(0);
  await toast.getByRole("button", { name: "Automation einrichten" }).click();
  const rules = page.getByRole("dialog");
  await rules.getByRole("button", { name: "Regel speichern" }).click();
  await expect(rules.getByRole("button", { name: "Regel speichern" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(rules).toHaveCount(0);

  await button(rows[0]).click();
  await expect(page.locator(".toast", { hasText: "Ausgeführt" })).toBeVisible();
  await expect(page.locator(`tr[data-row-id="${rows[0]}"]`)).toContainText("Erledigt");
  await expect.poll(() => status(rows[0])).toBe("Erledigt");
  expect(await status(rows[1])).toBe("Offen");
  await expect(record(page)).toHaveCount(0);

  // The keyboard: Enter and Space press, they do not open the record.
  for (const [row, key] of [[rows[1], "Enter"], [rows[2], "Space"]] as const) {
    await button(row).focus();
    await page.keyboard.press(key);
    await expect.poll(() => status(row)).toBe("Erledigt");
    await expect(record(page)).toHaveCount(0);
  }

  // On a card the press stays on the button too, the rest opens the record.
  await page.goto(`/#page=${db}&view=board`);
  const card = page.locator(`.record-card-wrap[data-row-id="${rows[0]}"]`);
  await card.locator(".record-button").click();
  await expect(page.locator(".toast", { hasText: "Ausgeführt" })).toBeVisible();
  await expect(record(page)).toHaveCount(0);

  // The property names its rule.
  await page.goto(`/#page=${db}&view=table`);
  await page.locator(".data-table th").getByRole("button", { name: "Freigeben" }).click();
  await expect(page.getByRole("dialog", { name: "Eigenschaft bearbeiten" }).locator(".button-field-uses li")).toHaveText("Freigeben");
  expect(errors).toEqual([]);
});

test("phone: press on the card and in the record", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { db, rows, status, command } = await fixture(page, [{ id: "approve", name: "Freigeben", type: "button" }]);
  await command({
    action: "database.settings",
    pageId: db,
    settings: {
      automations: [
        { id: "approve", name: "Freigabe", enabled: true, trigger: { type: "button", field: "approve" }, conditions: [{ field: "checked", op: "eq", value: "true" }], actions: [{ type: "set", field: "status", value: "Erledigt" }] },
      ],
    },
  });
  await page.goto(`/#page=${db}`);
  const button = (title: string) => page.locator(".phone-card-wrap").filter({ has: page.locator(".phone-card-title", { hasText: title }) }).locator(".record-button");
  await button("Reise").tap();
  await expect(page.locator(".toast", { hasText: "Ausgeführt" })).toBeVisible();
  await expect.poll(() => status(rows[0])).toBe("Erledigt");
  await expect(record(page)).toHaveCount(0);
  // Not checked yet: nothing happens, and it says why.
  await button("Hotel").tap();
  await expect(page.locator(".toast", { hasText: "Nichts zu tun" })).toBeVisible();
  expect(await status(rows[1])).toBe("Offen");

  await page.goto(`/#page=${db}&row=${rows[2]}`);
  const inRecord = record(page).locator(".record-button");
  await expect(inRecord).toBeVisible();
  expect((await inRecord.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await inRecord.tap();
  await expect.poll(() => status(rows[2])).toBe("Erledigt");
  expect(errors).toEqual([]);
});
