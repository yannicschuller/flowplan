import { test, expect } from "@playwright/test";

// Moving dates in filters (#1863): "Geplant vor heute" shows what is
// overdue, follows the clock over midnight and is stored as "@today".
test("a date filter compares with a moving value and moves on at midnight", async ({ page }, info) => {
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
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Beweglich ${info.project.name} ${Date.now()}`, kind: "database" });
  const read = async () => (await (await page.request.get(`/api/pages/${db.id}`)).json()).database;
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "planned", name: "Geplant", type: "date" },
    ],
    // Two groups: phones open the advanced editor as well.
    views: [
      {
        id: "table",
        type: "table",
        name: "Tabelle",
        filters: [],
        sorts: [],
        filterGroup: {
          kind: "group",
          join: "and",
          rules: [
            { kind: "condition", field: "planned", op: "before", value: "2030-01-01", timeZone: "Europe/Berlin" },
            { kind: "group", join: "or", rules: [{ kind: "condition", field: "title", op: "notempty", value: "" }] },
          ],
        },
      },
    ],
  });
  for (const [title, planned] of [["Freitag", "2026-03-27"], ["Samstag", "2026-03-28"], ["Sonntag", "2026-03-29"]]) await command({ action: "row.create", pageId: db.id, cells: { title, planned } });
  await page.goto(`/#page=${db.id}`);
  const name = (title: string) => page.locator("main").getByText(title, { exact: true });
  await expect(name("Sonntag").first()).toBeVisible({ timeout: 30_000 });
  // Saturday, 23:59:01 in Berlin.
  await page.clock.install({ time: new Date("2026-03-28T22:59:00Z") });
  await page.clock.pauseAt(new Date("2026-03-28T22:59:01Z"));
  await page.addStyleTag({ content: "*, *::before, *::after { animation: none !important; transition: none !important; }" });
  await page.locator("main").getByRole("button", { name: /^Filter/ }).first().click();
  await page.getByRole("button", { name: "Erweitert …", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Filter bearbeiten", exact: true });
  const first = dialog.getByRole("group", { name: "Bedingung 1", exact: true });
  const kind = first.getByLabel("Filterwert: fest oder beweglich", { exact: true });
  await expect(kind).toHaveValue("");
  await expect(first.getByLabel("Filterwert", { exact: true })).toHaveValue("2030-01-01");
  await kind.selectOption("@today");
  await expect(first.getByLabel("Filterwert", { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("status")).toContainText("1 von 3");
  await expect(first.getByText(/28\.03\.2026/)).toBeVisible();
  // N days: an empty number changes nothing, a valid one counts at once.
  await kind.selectOption("+");
  const days = first.getByLabel("Filterwert: Anzahl Tage", { exact: true });
  await expect(days).toHaveValue("7");
  await expect(dialog.getByRole("status")).toContainText("3 von 3");
  await days.fill("");
  await days.fill("1");
  await expect(dialog.getByRole("status")).toContainText("2 von 3");
  // The value stays with another comparison, and a period takes it over.
  await first.getByLabel("Filterbedingung", { exact: true }).selectOption("on_or_before");
  await expect(days).toHaveValue("1");
  await kind.selectOption("@today");
  await first.getByLabel("Filterbedingung", { exact: true }).selectOption("in_relative");
  await expect(first.getByLabel("Relativer Zeitraum", { exact: true })).toHaveValue("today");
  await first.getByLabel("Filterbedingung", { exact: true }).selectOption("before");
  await expect(kind).toHaveValue("@today");
  expect(await dialog.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
  if (info.project.name === "mobile") {
    const box = (await first.locator(".moving-date .fp-select").boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: `test-results/1863-moving-date-${info.project.name}.png`, animations: "disabled" });
  await dialog.getByRole("button", { name: "Anwenden", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(name("Freitag").first()).toBeVisible();
  await expect(name("Samstag")).toHaveCount(0);
  const stored = (await read()).views[0].filterGroup;
  expect(stored.rules[0]).toMatchObject({ op: "before", value: "@today", timeZone: "Europe/Berlin" });
  // Midnight in Berlin: Saturday is overdue now, the filter is the same.
  await page.clock.runFor(60_000);
  await expect(name("Samstag").first()).toBeVisible();
  await expect(name("Sonntag")).toHaveCount(0);
  expect((await read()).views[0].filterGroup).toEqual(stored);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: db.id });
});
