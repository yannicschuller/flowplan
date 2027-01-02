import { test, expect } from "@playwright/test";
import { openAdvancedFilter } from "./database-controls";

test("tables and boards nest a third group level and filters match several values and ranges", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", {
      headers: { origin },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Ebenen ${testInfo.project.name} ${Date.now()}`,
    kind: "database",
  });
  const read = async () =>
    (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      {
        id: "status",
        name: "Status",
        type: "select",
        options: ["Open", "Done"],
      },
      {
        id: "prio",
        name: "Priorität",
        type: "select",
        options: ["Hoch", "Niedrig"],
      },
      { id: "team", name: "Team", type: "select", options: ["Nord", "Süd"] },
      { id: "amount", name: "Aufwand", type: "number" },
    ],
    views: [
      {
        id: "table",
        name: "Tabelle",
        type: "table",
        filters: [],
        sorts: [],
        groupBy: "status",
        subGroupBy: "prio",
      },
      {
        id: "board",
        name: "Board",
        type: "board",
        filters: [],
        sorts: [],
        groupBy: "status",
        subGroupBy: "prio",
        groupLevels: ["team"],
      },
    ],
  });
  for (const cells of [
    { title: "Alpha", status: "Open", prio: "Hoch", team: "Nord", amount: 3 },
    { title: "Beta", status: "Open", prio: "Hoch", team: "Süd", amount: 1 },
    {
      title: "Gamma",
      status: "Done",
      prio: "Niedrig",
      team: "Nord",
      amount: 8,
    },
  ])
    await command({ action: "row.create", pageId: p.id, cells });

  await page.goto(`/#page=${p.id}`);
  await page.getByTitle("Ansicht und Eigenschaften", { exact: true }).click();
  const settings = page.getByRole("dialog", {
    name: "Ansicht konfigurieren",
    exact: true,
  });
  const level3 = settings.getByLabel("Gruppenebene 3", { exact: true });
  await expect(level3.locator("option")).toHaveText([
    "Keine weitere Ebene",
    "Name",
    "Team",
    "Aufwand",
  ]);
  await level3.selectOption("team");
  await expect
    .poll(async () => (await read()).database.views[0].groupLevels)
    .toEqual(["team"]);
  // A fourth level becomes available once the third is set.
  await expect(
    settings.getByLabel("Gruppenebene 4", { exact: true }),
  ).toBeVisible();
  await settings
    .getByRole("button", { name: "Schließen", exact: true })
    .click();

  const nord = page.getByRole("group", {
    name: "Gruppe Nord in Open / Hoch",
    exact: true,
  });
  await expect(nord).toBeVisible();
  await expect(nord.locator(".group-summary")).toHaveText("Aufwand: Σ 3");
  await expect(
    page.getByRole("group", { name: "Gruppe Süd in Open / Hoch", exact: true }),
  ).toBeVisible();
  // Collapsing the third level hides its rows and persists.
  await nord
    .getByRole("button", { name: "Gruppe Nord in Open / Hoch einklappen" })
    .click();
  await expect(page.locator(".title-cell", { hasText: "Alpha" })).toHaveCount(
    0,
  );
  await expect(page.locator(".title-cell", { hasText: "Beta" })).toHaveCount(1);
  // New entries in a third-level group take all three values.
  await page
    .getByRole("group", { name: "Gruppe Süd in Open / Hoch", exact: true })
    .getByTitle("Eintrag in Open / Hoch / Süd hinzufügen")
    .click();
  await expect
    .poll(async () =>
      (await read()).rows.some(
        (r: { cells: Record<string, unknown> }) =>
          r.cells.title === "Neue Aufgabe" &&
          r.cells.status === "Open" &&
          r.cells.prio === "Hoch" &&
          r.cells.team === "Süd",
      ),
    )
    .toBe(true);
  const entry = page.getByRole("dialog", { name: /^Eintrag „/ });
  await entry.getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(entry).toHaveCount(0);

  // Filters: any of several options and a number range.
  await openAdvancedFilter(page);
  const filter = page.getByRole("dialog", {
    name: "Filter bearbeiten",
    exact: true,
  });
  await filter
    .getByRole("button", { name: "Bedingung hinzufügen", exact: true })
    .click();
  await filter
    .getByLabel("Filter-Eigenschaft", { exact: true })
    .selectOption("team");
  await filter
    .getByLabel("Filterbedingung", { exact: true })
    .selectOption("any_of");
  const values = filter.getByRole("group", { name: "Filterwerte" });
  await values.getByRole("checkbox", { name: "Nord" }).check();
  await filter.getByRole("button", { name: "Anwenden", exact: true }).click();
  await expect(filter).not.toBeVisible();
  await expect
    .poll(
      async () =>
        (await read()).database.views[0].filters?.[0]?.values ??
        (await read()).database.views[0].filterGroup?.rules?.[0]?.values,
    )
    .toEqual(["Nord"]);
  await openAdvancedFilter(page);
  await filter
    .getByRole("button", { name: "Bedingung hinzufügen", exact: true })
    .click();
  const second = filter.getByRole("group", {
    name: "Bedingung 2",
    exact: true,
  });
  await second
    .getByLabel("Filter-Eigenschaft", { exact: true })
    .selectOption("amount");
  await second
    .getByLabel("Filterbedingung", { exact: true })
    .selectOption("between");
  await second.getByLabel("Filterwert", { exact: true }).fill("5");
  await second.getByLabel("Filterwert bis", { exact: true }).fill("10");
  await filter.getByRole("button", { name: "Anwenden", exact: true }).click();
  await expect(page.locator(".title-cell")).toHaveText(["Gamma"]);

  // The board shows the third level as sections inside swimlane cells.
  await page.getByRole("button", { name: "Board", exact: true }).click();
  const cell = page.getByRole("group", { name: "Open · Hoch", exact: true });
  await expect(
    cell.getByRole("region", { name: "Abschnitt Nord" }),
  ).toContainText("Alpha");
  await expect(
    cell.getByRole("region", { name: "Abschnitt Süd" }),
  ).toContainText("Beta");
  await page.screenshot({
    path: `test-results/group-levels-filters/${testInfo.project.name}.png`,
    fullPage: true,
  });
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});

test("the filter editor's buttons, and why it did not save, stay in view above a long filter (#2081)", async ({ page }, testInfo) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { id: pageId } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Langer Filter ${testInfo.project.name} ${Date.now()}`, kind: "database" });
  const { database } = await (await page.request.get(`/api/pages/${pageId}`)).json();
  // One group in the other, as the phone's own filter sheet cannot show them.
  const rules = Array.from({ length: 12 }, (_, i) => ({ kind: "condition", field: "title", op: "contains", value: `Wort ${i}` }));
  await command({
    action: "database.update",
    pageId,
    version: database.version,
    fields: [{ id: "title", name: "Name", type: "text" }],
    views: [{ id: "table", name: "Tabelle", type: "table", sorts: [], filters: [], filterGroup: { kind: "group", join: "or", rules: [...rules, { kind: "group", join: "and", rules: rules.slice(0, 2) }] } }],
  });
  await command({ action: "row.create", pageId, cells: { title: "Wort 1" } });
  await page.goto(`/#page=${pageId}`);
  await openAdvancedFilter(page);
  const filter = page.getByRole("dialog", { name: "Filter bearbeiten", exact: true });
  const apply = filter.getByRole("button", { name: "Anwenden", exact: true });
  // At the top of a filter longer than the window.
  await expect(filter.getByLabel("Filterwert", { exact: true }).last()).not.toBeInViewport();
  for (const name of ["Alle Filter entfernen", "Abbrechen", "Anwenden"]) await expect(filter.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  // On a phone they share the width: each of their lines is full.
  if (testInfo.project.name === "mobile")
    expect(
      await filter.locator(".filter-editor-actions").evaluate((foot) => {
        const style = getComputedStyle(foot),
          { left, right } = foot.getBoundingClientRect();
        const lines = new Map<number, DOMRect[]>();
        for (const box of [...foot.querySelectorAll("button")].map((b) => b.getBoundingClientRect())) lines.set(Math.round(box.top), [...(lines.get(Math.round(box.top)) ?? []), box]);
        return [...lines.values()].every((line) => Math.abs(line[0].left - left - parseFloat(style.paddingLeft)) < 2 && Math.abs(right - parseFloat(style.paddingRight) - line.at(-1)!.right) < 2);
      }),
    ).toBe(true);
  // A change that is not saved says so beside the buttons.
  await page.route("**/api/command", (route) => (route.request().postDataJSON()?.action === "database.update" ? route.fulfill({ status: 400, json: { error: "Ungültige Eingabe." } }) : route.fallback()));
  await filter.getByLabel("Filterwert", { exact: true }).first().fill("Anderes");
  await apply.click();
  await expect(filter.getByText("Filter wurden nicht gespeichert. Dein Entwurf bleibt erhalten.")).toBeInViewport({ ratio: 1 });
  await expect(apply).toBeInViewport({ ratio: 1 });
  await page.unroute("**/api/command");
  await command({ action: "page.delete", pageId });
});
