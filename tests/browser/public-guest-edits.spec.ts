import { test, expect } from "@playwright/test";

test("guests with edit links change relations and files and move calendar entries", async ({
  page,
  browser,
}, testInfo) => {
  const errors: string[] = [];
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
  const read = async (pageId: string) =>
    (await page.request.get(`/api/pages/${pageId}`)).json();
  const tag = `${testInfo.project.name}${Date.now()}`;
  const create = (title: string, extra = {}) =>
    command({
      action: "page.create",
      workspaceId: boot.workspace.id,
      spaceId: boot.spaces[0].id,
      title,
      ...extra,
    });
  const host = await create(`Projekt ${tag}`);
  const people = await create(`Team ${tag}`, {
    parentId: host.id,
    kind: "database",
  });
  const tasks = await create(`Aufgaben ${tag}`, {
    parentId: host.id,
    kind: "database",
  });
  const month = new Date().toISOString().slice(0, 7);
  await command({
    action: "database.update",
    pageId: tasks.id,
    version: (await read(tasks.id)).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "start", name: "Beginn", type: "date" },
      {
        id: "who",
        name: "Beteiligte",
        type: "relation",
        relationPage: people.id,
      },
      { id: "docs", name: "Unterlagen", type: "files" },
    ],
    views: [
      {
        id: "calendar",
        name: "Kalender",
        type: "calendar",
        filters: [],
        sorts: [],
        dateField: "start",
      },
    ],
  });
  await command({
    action: "row.create",
    pageId: people.id,
    cells: { title: "Ada" },
  });
  const task = await command({
    action: "row.create",
    pageId: tasks.id,
    cells: { title: "Review", start: `${month}-10` },
  });
  const link = await command({
    action: "share.create",
    pageId: host.id,
    role: "editor",
    includeChildren: true,
    name: "Team",
  });
  // The record's own page: on wide windows a record opens beside the view
  // instead (#392, tests/browser/side-panel.spec.ts).
  const visitor = await browser.newContext({
    viewport: testInfo.project.name === "mobile" ? page.viewportSize()! : { width: 980, height: 900 },
    isMobile: testInfo.project.name === "mobile",
  });
  try {
    const guest = await visitor.newPage();
    guest.on("pageerror", (e) => errors.push(e.message));
    await guest.goto(`${origin}/share/${link.token}/${tasks.id}`);
    const day = (d: string) =>
      guest.locator(`.public-calendar-day[data-day="${month}-${d}"]`);
    await expect(day("10")).toContainText("Review");
    // On phones the title has the day's whole width, the button is below it.
    if (testInfo.project.name === "mobile") {
      const cell = (await day("10").boundingBox())!,
        title = (await day("10").getByRole("link", { name: "Review" }).boundingBox())!;
      expect(title.width).toBeGreaterThan(cell.width - 8);
    }
    const move = guest.getByRole("button", { name: "Review verschieben" });
    await move.click();
    const dialog = guest.getByRole("dialog", { name: "Review verschieben" });
    await expect(dialog.getByRole("heading", { name: "Review verschieben" })).toBeInViewport();
    // A real dialog (#2025): the date has the focus, Escape closes it.
    await expect(dialog.getByLabel("Neuer Beginn")).toBeFocused();
    await guest.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(move).toBeFocused();
    await move.press("Enter");
    await dialog.getByLabel("Neuer Beginn").fill(`${month}-17`);
    await dialog.getByRole("button", { name: "Verschieben" }).click();
    // The calendar shows the move after the page's server part is loaded
    // again (router.refresh), which takes its time on the dev server.
    await expect(day("17")).toContainText("Review", { timeout: 15_000 });
    await expect(day("10")).not.toContainText("Review");
    await expect(move).toBeFocused();
    // The record page edits the relation and attaches a file.
    await day("17").getByRole("link", { name: "Review" }).click();
    await expect(guest.getByRole("heading", { name: "Review", exact: true })).toBeVisible();
    // The record page is rendered on the server: a click before hydration
    // is lost (slow on the dev server), so it is repeated until the form
    // is open.
    const ada = guest.getByRole("checkbox", { name: "Ada" });
    await expect(async () => {
      if (!(await ada.isVisible()))
        await guest
          .getByRole("button", { name: "Inhalt bearbeiten", exact: true })
          .click({ timeout: 2_000 });
      await expect(ada).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 30_000 });
    await ada.check();
    await guest.getByLabel("Unterlagen: Datei hochladen").setInputFiles({
      name: "protokoll.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Protokoll"),
    });
    // The first upload through a share link compiles its route on the dev
    // server.
    await expect(
      guest.getByRole("group", { name: "Unterlagen" }),
    ).toContainText("protokoll.txt", { timeout: 15_000 });
    await guest
      .getByRole("button", { name: "Änderungen speichern", exact: true })
      .click();
    await expect(guest.getByRole("status")).toHaveText(
      "Änderungen gespeichert",
    );
    await expect(guest.getByRole("button", { name: "Inhalt bearbeiten", exact: true })).toBeFocused();
    await expect(guest.locator(".public-relations").first()).toContainText(
      "Ada",
    );
    const file = guest.getByRole("link", { name: "protokoll.txt" });
    await expect(file).toHaveAttribute(
      "href",
      new RegExp(`/api/share/${link.token}/files/`),
    );
    expect(
      await (
        await guest.request.get((await file.getAttribute("href")) as string)
      ).text(),
    ).toBe("Protokoll");
    await guest.screenshot({
      path: `test-results/public-guest-edits/${testInfo.project.name}.png`,
      fullPage: true,
    });
  } finally {
    await visitor.close();
  }
  const row = (await read(tasks.id)).rows.find(
    (r: { id: string }) => r.id === task.id,
  );
  expect(row.cells.start).toBe(`${month}-17`);
  expect(row.cells.who).toHaveLength(1);
  expect(row.cells.docs[0]).toMatch(/^\/api\/files\//);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: host.id });
});
