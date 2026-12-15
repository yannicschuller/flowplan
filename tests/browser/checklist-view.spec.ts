import { test, expect } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";

// The "Checkliste" view (#1050): a shopping list grouped by aisle and
// filtered on a location. Ticking folds a record into "Erledigt (n)" of its
// group, unticking brings it back; "+ Hinzufügen" creates a record with the
// group's aisle and the filter's location; "Alle wieder öffnen" and
// "Erledigte löschen" act on the done records after asking. The fold of
// "Erledigt" stays after a reload (kept in the account).
test("a checklist ticks, adds with group and filter values, folds and tidies up", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Einkauf ${testInfo.project.name} ${Date.now()}`,
    kind: "database",
  });
  const initial = await (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Artikel", type: "text" },
      { id: "done", name: "Erledigt", type: "checkbox" },
      { id: "aisle", name: "Gang", type: "select", options: ["Obst", "Milch"] },
      { id: "place", name: "Ort", type: "select", options: ["Zuhause", "Hütte"] },
      { id: "qty", name: "Menge", type: "text" },
    ],
    views: [
      {
        id: "list",
        name: "Hütte",
        type: "checklist",
        filters: [{ field: "place", op: "eq", value: "Hütte" }],
        sorts: [],
        groupBy: "aisle",
        checklist: { meta: ["qty"] },
      },
    ],
  });
  await command({
    action: "rows.import",
    pageId: p.id,
    rows: [
      { title: "Äpfel", aisle: "Obst", place: "Hütte", qty: "6 Stück" },
      { title: "Butter", aisle: "Milch", place: "Hütte" },
      { title: "Brot", aisle: "Obst", place: "Zuhause" },
    ],
  });
  await page.goto(`/#page=${p.id}`);

  const list = page.getByRole("region", { name: "Checkliste" });
  await expect(list.getByRole("button", { name: /Obst/ })).toBeVisible();
  await expect(list.getByText("6 Stück")).toBeVisible();
  // Filtered on "Hütte": the record at home is not on this list.
  await expect(list.getByText("Brot")).toHaveCount(0);

  // Ticking folds the record into "Erledigt (1)" of its group. A click, not
  // check(): the ticked box is renamed ("… wieder öffnen") and folded away,
  // so check() would wait for the old name to read as ticked.
  await list.getByRole("checkbox", { name: "Äpfel abhaken" }).click();
  const done = list.getByRole("button", { name: "Erledigt (1)" });
  await expect(done).toHaveAttribute("aria-expanded", "false");
  await expect(list.getByRole("checkbox", { name: "Äpfel wieder öffnen" })).toHaveCount(0);
  const foldSaved = page.waitForResponse((r) => r.url().endsWith("/api/command") && r.request().postDataJSON()?.action === "database.feedFolds");
  await done.click();
  await expect(list.getByRole("checkbox", { name: "Äpfel wieder öffnen" })).toBeChecked();
  await list.screenshot({ path: `test-results/checklist-view/${testInfo.project.name}-done.png` });

  // The opened "Erledigt" stays open after a reload.
  expect((await foldSaved).ok()).toBe(true);
  await page.reload();
  await expect(list.getByRole("checkbox", { name: "Äpfel wieder öffnen" })).toBeVisible();

  // Unticking moves it back up.
  await list.getByRole("checkbox", { name: "Äpfel wieder öffnen" }).click();
  await expect(list.getByRole("checkbox", { name: "Äpfel abhaken" })).not.toBeChecked();

  // "+ Hinzufügen" in "Milch": the aisle of the group and the location of the filter.
  const add = list.getByRole("textbox", { name: "Eintrag zu Milch hinzufügen" });
  await add.fill("Joghurt");
  await add.press("Enter");
  await expect(add).toHaveValue("");
  await expect(list.getByRole("checkbox", { name: "Joghurt abhaken" })).toBeVisible();
  await expect
    .poll(async () => {
      const data = await (await page.request.get(`/api/pages/${p.id}`)).json();
      const row = data.rows.find((r: { cells: Record<string, JsonValue | undefined> }) => r.cells.title === "Joghurt");
      return row ? [row.cells.aisle, row.cells.place] : null;
    })
    .toEqual(["Milch", "Hütte"]);

  // "Alle wieder öffnen" after asking.
  await list.getByRole("checkbox", { name: "Butter abhaken" }).click();
  // The tick is optimistic. Neither bulk command can use the old row version.
  const tick = Promise.withResolvers<void>();
  await page.route("**/api/command", async (route) => {
    if (route.request().postDataJSON()?.action === "row.update") await tick.promise;
    await route.continue();
  });
  const reopen = list.getByRole("button", { name: "Alle wieder öffnen" });
  const remove = list.getByRole("button", { name: "Erledigte löschen" });
  try {
    await list.getByRole("checkbox", { name: "Joghurt abhaken" }).click();
    await expect(list.getByRole("button", { name: "Erledigt (2)" })).toBeVisible();
    await expect(reopen).toBeDisabled();
    await expect(remove).toBeDisabled();
  } finally {
    tick.resolve();
  }
  await reopen.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Wieder öffnen" }).click();
  await expect(list.getByRole("checkbox", { name: "Butter abhaken" })).not.toBeChecked();
  await expect(list.getByRole("checkbox", { name: "Joghurt abhaken" })).not.toBeChecked();

  // "Erledigte löschen" moves the done records to the trash.
  await list.getByRole("checkbox", { name: "Butter abhaken" }).click();
  await remove.click();
  const deleted = page.waitForResponse((r) => r.url().endsWith("/api/command") && r.request().postDataJSON()?.operation === "delete");
  await page.getByRole("alertdialog").getByRole("button", { name: "Löschen" }).click();
  expect((await deleted).ok()).toBe(true);
  await expect(list.getByText("Butter")).toHaveCount(0);
  await expect(list.getByText("Joghurt")).toBeVisible();
  await expect(list.getByRole("button", { name: /^Erledigt \(/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Read-only where records cannot be changed (here: a locked page): no add
// line, no bulk actions, the boxes disabled.
test("a checklist is read-only where records cannot be changed", async ({ page }) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Packliste ${Date.now()}`, kind: "database" });
  const initial = await (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Sache", type: "text" },
      { id: "done", name: "Erledigt", type: "checkbox" },
    ],
    views: [{ id: "list", name: "Packliste", type: "checklist", filters: [], sorts: [] }],
  });
  await command({ action: "rows.import", pageId: p.id, rows: [{ title: "Zahnbürste", done: true }, { title: "Pass" }] });
  // A locked page is read-only for everyone.
  await command({ action: "page.update", pageId: p.id, patch: { locked: true } });
  await page.goto(`/#page=${p.id}`);
  const list = page.getByRole("region", { name: "Checkliste" });
  await expect(list.getByRole("checkbox", { name: "Pass abhaken" })).toBeDisabled();
  await expect(list.getByRole("textbox")).toHaveCount(0);
  await expect(list.getByRole("button", { name: "Erledigte löschen" })).toHaveCount(0);
});
