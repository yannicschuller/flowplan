import { test, expect, type Page } from "@playwright/test";

// #1021 (a timeline with one date and no checkbox, as the reporter had it):
// - every select of the timeline settings opens one list, the styled one –
//   no click of that mouse press reaches the native select (the <label>
//   around it passed it on, and a browser opening its picker on it showed
//   both lists);
// - the period dialog adds the end date the view lacks, and the period
//   then saves with an end;
// - "Meilensteine einrichten" adds the checkbox the milestones need;
// - the view settings' columns open a property's dialog (with "Löschen")
//   from a timeline too.

async function fixture(page: Page, name: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: name });
  const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
      { id: "due", name: "Fällig", type: "date", noTime: true },
      { id: "tags", name: "Tags", type: "multiselect", options: ["Design"] },
    ],
    views: [{ id: "timeline", name: "Plan", type: "timeline", filters: [], sorts: [], timeline: { scale: "month", showWeekends: true } }],
  });
  const row = await command({ action: "row.create", pageId: p.id, cells: { title: "Onboarding", status: "Offen", due: "2026-11-22" } });
  return { id: p.id, read, row };
}

test("timeline settings: each select opens one list; milestones are set up there", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The styled list is for mouse and keyboard; phones use the system picker.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await fixture(page, `Zeitleiste einrichten ${Date.now()}`);
  await page.goto(`/#page=${f.id}`);
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  await expect(timeline.locator(".timeline-entry")).toHaveCount(1);
  await timeline.getByRole("button", { name: "Timeline-Einstellungen" }).click();
  const settings = timeline.getByRole("group", { name: "Timeline-Einstellungen" });
  await expect(settings).toBeVisible();
  // Clicks that reach a native select without being cancelled.
  await page.evaluate(() => {
    const w = Object.assign(window, { nativeClicks: new Array<string>() });
    window.addEventListener("click", (e) => {
      const el = e.target;
      if (!el) throw new Error("Missing click target");
      if (el instanceof Element && el.matches("select.fp-select-native") && !e.defaultPrevented)
        w.nativeClicks.push(el.getAttribute("aria-label") || "");
    });
  });
  const selects = settings.locator(".fp-select:not(.disabled)");
  const count = await selects.count();
  // Period, milestones, group by, colour by (hierarchy and dependencies need
  // a self-relation and stay disabled).
  expect(count).toBe(4);
  for (let i = 0; i < count; i++) {
    const select = selects.nth(i);
    const name = await select.locator("select").getAttribute("aria-label");
    await select.click();
    await expect(page.locator(".fp-select-list"), name || "").toHaveCount(1);
    expect(await select.locator("select").evaluate((el) => el.matches(":open")), name || "").toBe(false);
    expect(await page.evaluate(() => {
      const w: Window & { nativeClicks?: string[] } = window;
      return w.nativeClicks;
    }), name || "").toEqual([]);
    // The same press closes it again.
    await select.click();
    await expect(page.locator(".fp-select-list")).toHaveCount(0);
  }
  // A choice still works: "Farbe nach" Status.
  const colour = settings.locator(".fp-select", { has: page.getByLabel("Timeline: Farbe nach", { exact: true }) });
  await colour.click();
  await page.locator(".fp-select-list .fp-select-option", { hasText: /^Status$/ }).click();
  await expect.poll(async () => (await f.read()).database.views[0].timeline.colorField, { timeout: 15_000 }).toBe("status");

  // No checkbox yet: the milestones are set up here.
  const milestones = settings.getByLabel("Timeline: Meilensteine", { exact: true });
  await expect(milestones.locator("option")).toHaveCount(1);
  await settings.getByRole("button", { name: "Meilensteine einrichten", exact: true }).click();
  await expect.poll(async () => {
    const db = (await f.read()).database;
    const field = db.fields.find((x: { id: string }) => x.id === db.views[0].timeline.milestoneField);
    return field && `${field.name}:${field.type}`;
  }, { timeout: 15_000 }).toBe("Meilenstein:checkbox");
  await expect(settings.locator(".fp-select:has(select[aria-label='Timeline: Meilensteine']) .fp-select-value")).toHaveText("Meilenstein");
  await expect(settings.getByRole("button", { name: "Meilensteine einrichten", exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the period dialog adds the missing end date and saves a period", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await fixture(page, `Zeitraum ohne Ende ${Date.now()}`);
  await page.goto(`/#page=${f.id}`);
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  await timeline.getByRole("button", { name: "Zeitraum für Onboarding bearbeiten" }).click();
  const dialog = page.getByRole("dialog", { name: "Zeitraum bearbeiten" });
  await expect(dialog.getByText("Diese Ansicht hat kein Enddatum", { exact: false })).toBeVisible();
  await expect(dialog.getByLabel("Ende", { exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Enddatum hinzufügen", exact: true }).click();
  const end = dialog.getByLabel("Ende", { exact: true });
  await expect(end).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByText("Diese Ansicht hat kein Enddatum", { exact: false })).toHaveCount(0);
  await end.fill("2026-11-28");
  await dialog.getByRole("button", { name: "Zeitraum speichern", exact: true }).click();
  await expect(dialog).toBeHidden();
  const data = await f.read();
  const view = data.database.views[0];
  expect(view.dateField).toBe("due");
  const endField = data.database.fields.find((x: { id: string }) => x.id === view.endDateField);
  expect(endField && `${endField.name}:${endField.type}`).toBe("Ende:date");
  const row = data.rows.find((r: { id: string }) => r.id === f.row.id);
  expect(row.cells.due).toBe("2026-11-22");
  expect(row.cells[endField.id]).toBe("2026-11-28");

  // The properties are reached from the timeline too: "Spalten" opens one
  // in its dialog, which deletes it.
  await page.getByTitle("Ansicht und Eigenschaften", { exact: true }).first().click();
  const settings = page.getByRole("dialog", { name: "Ansicht konfigurieren", exact: true });
  await settings.getByRole("tab", { name: "Spalten", exact: true }).click();
  await settings.getByRole("button", { name: "Tags bearbeiten", exact: true }).click();
  const property = page.getByRole("dialog", { name: "Eigenschaft bearbeiten" });
  await expect(property.getByRole("button", { name: "Löschen", exact: true })).toBeVisible();
  await property.getByRole("button", { name: "Löschen", exact: true }).click();
  await expect.poll(async () => (await f.read()).database.fields.some((x: { id: string }) => x.id === "tags"), { timeout: 15_000 }).toBe(false);
  expect(errors).toEqual([]);
});
