import { test, expect } from "@playwright/test";
import { endInlineTitle } from "./database-controls";

test("database records are edited offline and conflicts are resolved on reconnect", async ({
  page,
  context,
  browser,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  // A new account would see the introduction first.
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  // A second device changes the same record while this one is offline.
  const other = await browser.newContext();
  await other.request.post(`${origin}/api/auth/demo`, { headers: { origin } });
  const command = async <Input extends { action: string }>(
    data: Input,
    from = page.request,
  ) => {
    const response = await from.post(`${origin}/api/command`, {
      headers: { origin },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const read = async () =>
    (await other.request.get(`${origin}/api/pages/${p.id}`)).json();
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Offline ${testInfo.project.name} ${Date.now()}`,
    kind: "database",
  });
  await command({
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "note", name: "Notiz", type: "text" },
      { id: "place", name: "Ort", type: "text" },
    ],
    views: [
      { id: "t", name: "Tabelle", type: "table", filters: [], sorts: [] },
    ],
  });
  const alpha = await command({
    action: "row.create",
    pageId: p.id,
    cells: { title: "Alpha", note: "Alt", place: "Berlin" },
  });
  await page.goto(`/#page=${p.id}`);
  await expect(page.locator(".title-cell")).toHaveText(["Alpha"]);

  await context.setOffline(true);
  const alphaRow = page.locator("tr", {
    has: page.locator(".title-cell", { hasText: "Alpha" }),
  });
  await alphaRow.locator("td").nth(2).click();
  const input = alphaRow.getByLabel("Notiz", { exact: true });
  await input.fill("Offline-Notiz");
  await input.press("Tab");
  await expect(alphaRow).toContainText("Offline-Notiz");
  await page.getByRole("button", { name: "Neue Zeile" }).click();
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  if (await entry.isVisible())
    await entry.getByRole("button", { name: "Schließen", exact: true }).click();
  // In a table the new row's title is typed in place: Escape keeps it.
  else await endInlineTitle(page);
  await expect(page.locator(".title-cell")).toHaveText([
    "Alpha",
    "Neuer Eintrag",
  ]);
  await expect(page.locator(".offline-pending")).toContainText(
    "2 Offline-Änderungen warten",
  );
  // The waiting changes survive a reload on this device.
  await page
    .evaluate(() =>
      Object.keys(localStorage).filter((k) =>
        k.startsWith("flowplan-offline-queue"),
      ),
    )
    .then((keys) => expect(keys.length).toBeGreaterThan(0));

  // Meanwhile the note and the place change on the other device.
  await command(
    {
      action: "row.update",
      pageId: p.id,
      rowId: alpha.id,
      version: 1,
      cells: { note: "Fremd", place: "Hamburg" },
    },
    other.request,
  );
  // Someone at the keyboard: dialogs then focus their first control.
  await page.keyboard.press("Escape");
  await context.setOffline(false);
  const dialog = page.getByRole("dialog", {
    name: "Konflikt mit Offline-Änderungen",
  });
  await expect(dialog).toBeVisible({ timeout: 15000 });
  // This one opens by itself: it takes the focus, not its ✕ (#1611).
  await expect(dialog).toBeFocused();
  await expect(dialog).toContainText("Offline-Notiz");
  await expect(dialog).toContainText("Fremd");
  await dialog
    .getByRole("button", { name: "Meine Änderung übernehmen" })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".offline-pending")).toHaveCount(0);
  await expect
    .poll(async () =>
      (await read()).rows
        .map((r: { cells: Record<string, string> }) =>
          [r.cells.title, r.cells.note ?? "", r.cells.place ?? ""].join("|"),
        )
        .sort(),
    )
    .toEqual(["Alpha|Offline-Notiz|Hamburg", "Neuer Eintrag||"]);
  await page.screenshot({
    path: `test-results/offline-database/${testInfo.project.name}.png`,
  });
  await other.close();
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});

test("edits of one record sent after a reconnect read only that record and leave a fresh offline copy", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One service-worker run covers the shared code path.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const account = { name: "Offline Satz", email: "offline-record@example.test", password: "ein-langes-passwort" };
  if (!(await page.request.post("/api/auth/register", { headers: { origin }, data: account })).ok())
    await page.request.post("/api/auth/password", { headers: { origin }, data: account });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Offline ${Date.now()}`, kind: "database" });
  const whole = `/api/pages/${p.id}`;
  const { database } = await (await page.request.get(whole)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: database.version,
    fields: [{ id: "title", name: "Name", type: "text" }, { id: "note", name: "Notiz", type: "text" }],
    views: [{ id: "t", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const row = await command({ action: "row.create", pageId: p.id, cells: { title: "Alpha", note: "Alt" } });
  await page.goto("/#settings/devices");
  await page.getByRole("button", { name: "Auf diesem Gerät offline verfügbar machen" }).click();
  await expect(page.getByText(/offline verfügbar\./)).toBeVisible({ timeout: 180_000 });
  await page.goto(`/?v=1#page=${p.id}`);
  const line = page.locator("tr", { has: page.locator(".title-cell", { hasText: "Alpha" }) });
  const waiting = page.locator(".offline-pending");
  await expect(line).toContainText("Alt");
  await context.route("**/api/offline/changes**", (route) => route.abort());

  await context.setOffline(true);
  for (const [i, text] of ["Eins", "Zwei", "Drei"].entries()) {
    await line.locator("td").nth(2).click();
    const input = line.getByLabel("Notiz", { exact: true });
    await input.fill(text);
    await input.press("Tab");
    await expect(waiting).toContainText(String(i + 1));
  }
  const reads: string[] = [];
  page.on("request", (request) => {
    const { pathname, search } = new URL(request.url());
    if (pathname === whole && !search) reads.push("whole database");
    if (pathname === `${whole}/rows`) reads.push(search);
  });
  await context.setOffline(false);
  await expect(waiting).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(async ({ url, id }) => {
        const copy = await (await caches.open("flowplan-data-v1")).match(url);
        const { rows }: { rows: { id: string; cells: Record<string, string> }[] } = copy ? await copy.json() : { rows: [] };
        return rows.find((entry) => entry.id === id)?.cells.note;
      }, { url: whole, id: row.id }),
    )
    .toBe("Drei");
  expect(reads).toEqual([`?row=${row.id}`, `?row=${row.id}`, "whole database"]);
  await command({ action: "page.delete", pageId: p.id });
});
