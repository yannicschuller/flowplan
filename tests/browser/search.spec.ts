import { test, expect } from "@playwright/test";

test("quick search finds compound words and records, filters by kind and opens entries", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", {
      headers: { origin },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const tag = `${testInfo.project.name}${Date.now()}`;
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Suchziel ${tag}`,
    kind: "database",
  });
  const initial = await (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "note", name: "Notiz", type: "text" },
    ],
    views: [
      { id: "t", name: "Tabelle", type: "table", filters: [], sorts: [] },
    ],
  });
  const row = await command({
    action: "row.create",
    pageId: p.id,
    cells: {
      title: `Wartung ${tag}`,
      note: `Heizungsüberprüfung im Kellerraum ${tag}`,
    },
  });
  await page.goto(`/#page=${p.id}`);
  await expect(page.locator(".data-table")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", {
    name: "Schnellsuche",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  const input = dialog.getByLabel("Suchen oder Befehl");
  // Part of a compound word, without umlaut and in other case.
  await input.fill(`UBERPRUFUNG im kellerraum ${tag}`);
  const hit = dialog.getByRole("option", {
    name: new RegExp(`Wartung ${tag}`),
  });
  await expect(hit).toBeVisible();
  await expect(hit.locator(".search-snippet mark")).toHaveCount(1);
  // The path to the record and when it was edited (#243).
  await expect(hit.locator(".palette-path")).toContainText(`Suchziel ${tag}`);
  await expect(hit.locator(".palette-date")).toContainText("Bearbeitet");
  await page.screenshot({
    path: `test-results/search-verification/${testInfo.project.name}-results.png`,
  });
  // The type is a menu of "+ Filter" (Typ).
  const chooseType = async (name: string) => {
    await dialog.getByRole("button", { name: "Filter hinzufügen" }).click();
    await page.getByRole("menuitem", { name: "Typ", exact: true }).click();
    await page.getByRole("menuitemradio", { name, exact: true }).click();
  };
  await chooseType("Dokumente");
  await expect(dialog.getByText("Nichts gefunden.")).toBeVisible();
  await chooseType("Einträge");
  await expect(hit).toBeVisible();
  await hit.click();
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await expect(entry).toBeVisible();
  await expect(
    entry.getByRole("heading", { name: `Wartung ${tag}`, exact: true }),
  ).toBeVisible();
  expect(page.url()).toContain(`row=${row.id}`);

  // Changes are searchable right away.
  const current = (await (await page.request.get(`/api/pages/${p.id}`)).json())
    .rows[0];
  await command({
    action: "row.update",
    pageId: p.id,
    rowId: row.id,
    version: current.version,
    cells: { note: `Dachrinne ${tag}` },
  });
  const results = await (
    await page.request.get(
      `/api/search?workspace=${boot.workspace.id}&q=${encodeURIComponent(`Kellerraum ${tag}`)}`,
    )
  ).json();
  expect(results).toEqual([]);
  // Comments are found with their own filter.
  await command({
    action: "comment.create",
    pageId: p.id,
    rowId: row.id,
    body: `Nachfrage beim Hausmeister ${tag}`,
  });
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill(`hausmeister ${tag}`);
  await chooseType("Kommentare");
  const commentHit = dialog.getByRole("option", { name: /Kommentar von/ });
  await expect(commentHit).toBeVisible();
  await expect(commentHit).toContainText(`Kommentar in Suchziel ${tag}`);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});

// #610: the palette keeps its state to itself – opening it, typing and the
// recently viewed list arriving do not render the workspace (sidebar tree,
// open page) again. Counted by the browser specs' build only
// (modules/app-shell/ui/workspace-app.tsx). Something else may render the workspace
// meanwhile (a refresh, a presence update), so one quiet opening out of a
// few is enough; before #610 every opening rendered it at least twice.
test("opening the quick search and typing do not render the workspace", async ({ page }, info) => {
  // On a phone the focused input brings up the software keyboard, which the
  // workspace answers once (the tab bar steps aside).
  test.skip(info.project.name !== "desktop", "Desktop: no software keyboard.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.goto("/#home");
  await expect(page.locator(".app-shell")).toBeVisible();
  const renders = () => page.evaluate(() => window.__flowplanWorkspaceRenders ?? -1);
  // The server's markup shows the shell first; the count starts once the
  // workspace has hydrated.
  await expect.poll(renders).toBeGreaterThan(0);
  const dialog = page.getByRole("dialog", { name: "Schnellsuche", exact: true });
  const counts: number[] = [];
  const list = dialog.getByRole("listbox", { name: "Ergebnisse und Befehle" });
  for (let i = 0; i < 3 && !counts.includes(0); i++) {
    const before = await renders();
    await page.keyboard.press("ControlOrMeta+k");
    const input = dialog.getByLabel("Suchen oder Befehl");
    await expect(input).toBeFocused();
    await expect(list).toBeVisible();
    await input.pressSequentially("> them");
    await expect(list.getByRole("option").first()).toContainText(/Design/);
    counts.push((await renders()) - before);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
  expect(Math.min(...counts), `workspace renders per opening: ${counts.join(", ")}`).toBe(0);
});
