import { test, expect, type Locator, type Page, type TestInfo } from "@playwright/test";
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

async function openRecord(page: Page, testInfo: TestInfo, note = "Alt") {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input, key?: string) => {
    const response = await page.request.post("/api/command", { headers: { origin, ...(!!key && { "Idempotency-Key": key }) }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const db = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Offline queue ${testInfo.project.name} ${Date.now()}`,
    kind: "database",
  });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "note", name: "Notiz", type: "text" },
      { id: "place", name: "Ort", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Review"] },
    ],
    views: [{ id: "t", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Alpha", note, place: "Berlin", status: "Offen" } });
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".title-cell")).toHaveText(["Alpha"], { timeout: 30_000 });
  const stored = async () => {
    const { cells, version } = (await read()).rows.find((r: { id: string }) => r.id === row.id);
    return { note: cells.note, place: cells.place, status: cells.status, version };
  };
  return { command, db, row, stored };
}
const cell = (page: Page, column: number) => page.locator("tr[data-row-id]").first().locator("td").nth(column);
async function fillInput(input: Locator, value: string) {
  await expect(async () => {
    await input.fill(value);
    expect(await input.evaluate((element) => (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.value : element.textContent))).toBe(value);
  }).toPass();
}
async function typeCell(page: Page, column: number, name: string, value: string) {
  await cell(page, column).click();
  const input = cell(page, column).getByLabel(name, { exact: true });
  await expect(input).toBeFocused();
  await fillInput(input, value);
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  await expect(cell(page, column)).toHaveText(value);
}
async function chooseStatus(page: Page, value: string) {
  await cell(page, 4).click();
  await page.getByRole("option", { name: value, exact: true }).click();
  await expect(page.getByRole("option")).toHaveCount(0);
  await expect(cell(page, 4)).toContainText(value);
}
const conflictDialog = (page: Page) => page.getByRole("dialog", { name: "Konflikt mit Offline-Änderungen" });
const waiting = (page: Page) => page.locator(".offline-pending");
const keptChanges = (page: Page) =>
  page.evaluate(() => Object.entries(localStorage).filter(([name]) => /^flowplan-offline-queue:[^:]+$/.test(name)).flatMap(([, value]): { base?: Record<string, string> }[] => JSON.parse(value)));

test("a record edited several times offline is sent without loading its database in between", async ({ page, context }, testInfo) => {
  const { command, db, stored } = await openRecord(page, testInfo);
  await command({
    action: "database.settings",
    pageId: db.id,
    settings: { workflow: { field: "status", transitions: { Offen: ["In Arbeit"], "In Arbeit": ["Review"] } } },
  });
  await context.setOffline(true);
  await typeCell(page, 2, "Notiz", "Eins");
  await typeCell(page, 2, "Notiz", "Zwei");
  await typeCell(page, 3, "Ort", "Hamburg");
  await chooseStatus(page, "In Arbeit");
  await chooseStatus(page, "Review");
  await expect(waiting(page)).toContainText("5 Offline-Änderungen warten");

  const sent: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() === "POST" && url.pathname === "/api/command" && request.postDataJSON()?.action === "row.update") sent.push("row.update");
    else if (url.pathname === `/api/pages/${db.id}` && !url.search) sent.push("database");
  });
  await context.setOffline(false);
  await expect(waiting(page)).toHaveCount(0, { timeout: 15000 });
  expect(sent.slice(0, sent.lastIndexOf("row.update") + 1)).toEqual(Array(5).fill("row.update"));
  expect(await stored()).toEqual({ note: "Zwei", place: "Hamburg", status: "Review", version: 6 });
  await expect(conflictDialog(page)).toHaveCount(0);
  await command({ action: "page.delete", pageId: db.id });
});

test("a long text goes out once without its old value, and with it when somebody changed another property", async ({ page, context }, testInfo) => {
  const { command, db, row, stored } = await openRecord(page, testInfo, "Alt ".repeat(1000).trim());
  const sent: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    const body = request.method() === "POST" && url.pathname === "/api/command" ? request.postDataJSON() : null;
    if (body?.action === "row.update") sent.push(body.base ? "with base" : "without base");
    else if (url.pathname === `/api/pages/${db.id}` && !url.search) sent.push("database");
  });
  const upTo = () => sent.slice(0, sent.findLastIndex((entry) => entry !== "database") + 1);
  await context.setOffline(true);
  await typeCell(page, 2, "Notiz", "Neu ".repeat(1000).trim());
  await expect(waiting(page)).toContainText("1 Offline-Änderung");
  const reloaded = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/pages/${db.id}`);
  await context.setOffline(false);
  await expect(waiting(page)).toHaveCount(0, { timeout: 15000 });
  expect(upTo()).toEqual(["without base"]);
  expect(await stored()).toMatchObject({ note: "Neu ".repeat(1000).trim(), version: 2 });

  await reloaded;
  await expect(cell(page, 2)).toHaveText("Neu ".repeat(1000).trim());
  await context.setOffline(true);
  await typeCell(page, 2, "Notiz", "Kurz");
  await command({ action: "row.update", pageId: db.id, rowId: row.id, version: 2, cells: { place: "Hamburg" } });
  sent.length = 0;
  await context.setOffline(false);
  await expect(waiting(page)).toHaveCount(0, { timeout: 15000 });
  expect(upTo()).toEqual(["without base", "with base"]);
  expect(await stored()).toMatchObject({ note: "Kurz", place: "Hamburg", version: 4 });
  await expect(conflictDialog(page)).toHaveCount(0);
  await command({ action: "page.delete", pageId: db.id });
});

test("a change that was saved but whose answer was lost is not reported as discarded", async ({ page }, testInfo) => {
  const { command, db, stored } = await openRecord(page, testInfo);
  let lose = true;
  await page.route("**/api/command", async (route) => {
    if (!lose || route.request().postDataJSON()?.action !== "row.update") return await route.continue();
    await route.fetch();
    await route.abort("connectionreset");
  });
  await typeCell(page, 2, "Notiz", "Angekommen");
  await expect(waiting(page)).toContainText("1 Offline-Änderung");
  expect(await stored()).toMatchObject({ note: "Angekommen", version: 2 });

  lose = false;
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/command") && r.request().postDataJSON()?.action === "row.update");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  expect((await answered).status()).toBe(422);
  await expect(waiting(page)).toHaveCount(0);
  await expect(page.getByText("Offline-Änderung verworfen")).toHaveCount(0);
  await expect(conflictDialog(page)).toHaveCount(0);
  expect(await stored()).toMatchObject({ note: "Angekommen", version: 2 });
  await command({ action: "page.delete", pageId: db.id });
});

test("two tabs send the same waiting changes once and without a conflict", async ({ page, context }, testInfo) => {
  const { command, db, stored } = await openRecord(page, testInfo);
  await context.setOffline(true);
  await typeCell(page, 2, "Notiz", "Eins");
  await typeCell(page, 2, "Notiz", "Zwei");
  await expect(waiting(page)).toContainText("2 Offline-Änderungen warten");
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/command", async (route) => {
    await held;
    await route.continue();
  });
  await context.setOffline(false);
  const second = await context.newPage();
  await second.goto(`/#page=${db.id}`);
  await expect.poll(async () => await stored(), { timeout: 30_000 }).toMatchObject({ note: "Zwei", version: 3 });
  await expect(waiting(second)).toHaveCount(0);
  release();
  await expect(waiting(page)).toHaveCount(0);
  for (const tab of [page, second]) {
    await expect(conflictDialog(tab)).toHaveCount(0);
    await expect(tab.getByText("Offline-Änderung verworfen")).toHaveCount(0);
  }
  expect(await stored()).toMatchObject({ note: "Zwei", version: 3 });
  await command({ action: "page.delete", pageId: db.id });
});

test("an edit the server could not save for the moment stays queued and is sent again", async ({ page, context }, testInfo) => {
  const { command, db, stored } = await openRecord(page, testInfo);
  await context.setOffline(true);
  await typeCell(page, 2, "Notiz", "Neu");
  await expect(waiting(page)).toContainText("1 Offline-Änderung");
  const keys: string[] = [];
  let busy = true;
  await page.route("**/api/command", async (route) => {
    if (route.request().postDataJSON()?.action !== "row.update") return await route.continue();
    keys.push(route.request().headers()["idempotency-key"]);
    if (busy) await route.fulfill({ status: 503, json: { error: "Der Server ist gerade ausgelastet. Bitte versuche es gleich noch einmal." } });
    else await route.continue();
  });
  const refused = page.waitForResponse((r) => r.url().endsWith("/api/command") && r.status() === 503);
  await context.setOffline(false);
  await refused;
  await expect(waiting(page)).toContainText("1 Offline-Änderung");
  expect(await stored()).toMatchObject({ note: "Alt", version: 1 });

  busy = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(waiting(page)).toHaveCount(0, { timeout: 15000 });
  expect(await stored()).toMatchObject({ note: "Neu", version: 2 });
  expect(new Set(keys).size).toBe(1);
  await expect(page.getByText("Offline-Änderung verworfen")).toHaveCount(0);
  await command({ action: "page.delete", pageId: db.id });
});

test("an edit the previous version saved without hearing back does not overwrite a value restored since", async ({ page }, testInfo) => {
  const { command, db, row, stored } = await openRecord(page, testInfo);
  const key = crypto.randomUUID();
  await command({ action: "row.update", pageId: db.id, rowId: row.id, version: 1, cells: { place: "Hamburg" } });
  await command({ action: "row.update", pageId: db.id, rowId: row.id, version: 2, cells: { note: "Neu" } }, `${key}-merged`);
  await command({ action: "row.update", pageId: db.id, rowId: row.id, version: 3, cells: { note: "Alt" } });
  const { user } = await (await page.request.get("/api/bootstrap")).json();
  const entry = { id: crypto.randomUUID(), key, kind: "update", pageId: db.id, rowId: row.id, version: 1, cells: { note: "Neu" }, base: { note: "Alt" }, at: Date.now() };
  await page.evaluate(([name, value]) => localStorage.setItem(name, value), [`flowplan-offline-queue:${user.id}`, JSON.stringify([entry])]);
  const statuses: number[] = [];
  page.on("response", (r) => {
    if (r.request().method() === "POST" && r.url().endsWith("/api/command") && r.request().postDataJSON()?.action === "row.update") statuses.push(r.status());
  });
  await page.reload();
  await expect.poll(() => statuses, { timeout: 30_000 }).toEqual([409, 422]);
  await expect(waiting(page)).toHaveCount(0);
  await expect(page.getByText("Offline-Änderung verworfen")).toHaveCount(0);
  await expect(conflictDialog(page)).toHaveCount(0);
  expect(await stored()).toMatchObject({ note: "Alt", place: "Hamburg", version: 4 });
  await command({ action: "page.delete", pageId: db.id });
});

for (const leave of [false, true])
  test(`an online edit the server could not save keeps the value it was made on${leave ? ", also when its page was left meanwhile" : ""}`, async ({ page }, testInfo) => {
    const { command, db, row, stored } = await openRecord(page, testInfo);
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let busy = true;
    await page.route("**/api/command", async (route) => {
      if (!busy || route.request().postDataJSON()?.action !== "row.update") return await route.continue();
      reached.resolve();
      await release.promise;
      await route.fulfill({ status: 503, json: { error: "Der Server ist gerade ausgelastet. Bitte versuche es gleich noch einmal." } });
    });
    await cell(page, 2).click();
    const input = cell(page, 2).getByLabel("Notiz", { exact: true });
    await fillInput(input, "Meine");
    await input.press("Enter");
    await reached.promise;
    await command({ action: "row.update", pageId: db.id, rowId: row.id, version: 1, cells: leave ? { note: "Fremd" } : { place: "Hamburg" } });
    if (leave) {
      await page.evaluate(() => (location.hash = "#home"));
      await expect(page.locator("tr[data-row-id]")).toHaveCount(0);
    }
    const refused = page.waitForResponse((r) => r.url().endsWith("/api/command") && r.status() === 503);
    release.resolve();
    await refused;
    await expect.poll(async () => (await keptChanges(page)).map((change) => change.base)).toEqual([{ note: "Alt" }]);
    busy = false;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    if (leave) {
      await expect(conflictDialog(page)).toContainText("Fremd", { timeout: 15000 });
      expect(await stored()).toMatchObject({ note: "Fremd", version: 2 });
    } else {
      await expect(waiting(page)).toHaveCount(0, { timeout: 15000 });
      await expect(conflictDialog(page)).toHaveCount(0);
      expect(await stored()).toMatchObject({ note: "Meine", place: "Hamburg", version: 3 });
    }
    await command({ action: "page.delete", pageId: db.id });
  });

const BUSY = { status: 503, json: { error: "Der Server ist gerade ausgelastet. Bitte versuche es gleich noch einmal." } };
async function serverBusy(page: Page) {
  const sent: string[] = [];
  const server = { busy: true, sent };
  await page.route("**/api/command", async (route) => {
    const body = route.request().postDataJSON();
    if (!["row.update", "row.delete", "rows.bulk"].includes(body?.action)) return await route.continue();
    server.sent.push(`${body.action} ${body.cells?.note ?? ""}`.trim());
    if (server.busy) await route.fulfill(BUSY);
    else await route.continue();
  });
  return server;
}
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("online")));
const sendWaiting = (page: Page) =>
  expect(async () => {
    await comeBack(page);
    await expect(waiting(page)).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 20_000 });

test("a value set back while the first change still waits stays set back", async ({ page }, testInfo) => {
  const { command, db, stored } = await openRecord(page, testInfo);
  const server = await serverBusy(page);
  await typeCell(page, 2, "Notiz", "Neu");
  await expect(waiting(page)).toContainText("1 Offline-Änderung");
  server.busy = false;
  await typeCell(page, 2, "Notiz", "Alt");
  await expect(waiting(page)).toHaveCount(0, { timeout: 15_000 });
  await sendWaiting(page);
  expect(server.sent).toEqual(["row.update Neu", "row.update Neu", "row.update Alt"]);
  await expect(cell(page, 2)).toHaveText("Alt");
  await expect(conflictDialog(page)).toHaveCount(0);
  expect(await stored()).toMatchObject({ note: "Alt", version: 3 });
  await command({ action: "page.delete", pageId: db.id });
});

test("changes made while the server stays busy wait in order and show the last value, also until the list is loaded again", async ({ page }, testInfo) => {
  const { command, db, stored } = await openRecord(page, testInfo);
  const server = await serverBusy(page);
  await typeCell(page, 2, "Notiz", "Eins");
  await expect(waiting(page)).toContainText("1 Offline-Änderung");
  await typeCell(page, 2, "Notiz", "Zwei");
  await expect(waiting(page)).toContainText("2 Offline-Änderungen warten");
  await expect(cell(page, 2)).toHaveText("Zwei");
  expect(await stored()).toMatchObject({ note: "Alt", version: 1 });

  const loading = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(`**/api/pages/${db.id}**`, async (route) => {
    loading.resolve();
    await release.promise;
    await route.continue();
  });
  server.busy = false;
  await sendWaiting(page);
  await loading.promise;
  await expect(cell(page, 2)).toHaveText("Zwei");
  release.resolve();
  await expect.poll(stored).toMatchObject({ note: "Zwei", version: 3 });
  await expect(cell(page, 2)).toHaveText("Zwei");
  await expect(conflictDialog(page)).toHaveCount(0);
  await command({ action: "page.delete", pageId: db.id });
});

test("a value set back does not overwrite what somebody else wrote while the first change waited", async ({ page }, testInfo) => {
  const { command, db, row, stored } = await openRecord(page, testInfo);
  const server = await serverBusy(page);
  await typeCell(page, 2, "Notiz", "Neu");
  await expect(waiting(page)).toContainText("1 Offline-Änderung");
  await command({ action: "row.update", pageId: db.id, rowId: row.id, version: 1, cells: { note: "Fremd" } });
  server.busy = false;
  await typeCell(page, 2, "Notiz", "Alt");
  await expect(conflictDialog(page)).toContainText("Fremd", { timeout: 15_000 });
  expect(await stored()).toMatchObject({ note: "Fremd", version: 2 });
  await command({ action: "page.delete", pageId: db.id });
});

test("a record moved to the trash or changed in bulk does not overtake its waiting change", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "The selection and the context menu are the desktop's.");
  const { command, db, stored } = await openRecord(page, testInfo);
  const server = await serverBusy(page);
  await typeCell(page, 2, "Notiz", "Neu");
  await expect(waiting(page)).toContainText("1 Offline-Änderung");

  await page.locator("tr[data-row-id] input[type=checkbox]").first().check({ force: true });
  await page.getByRole("button", { name: "Gemeinsam bearbeiten" }).click();
  const dialog = page.getByRole("dialog", { name: "Einträge gemeinsam bearbeiten" });
  await dialog.getByLabel("Eigenschaft", { exact: true }).selectOption({ label: "Notiz" });
  await dialog.getByRole("textbox", { name: "Notiz", exact: true }).fill("Alt");
  await dialog.getByRole("button", { name: "Änderung anwenden" }).click();
  await expect(dialog.getByText("Bitte erneut versuchen.")).toBeVisible();
  expect(server.sent.filter((entry) => entry.startsWith("rows.bulk"))).toEqual([]);
  await dialog.getByRole("button", { name: "Schließen", exact: true }).click();
  expect(await stored()).toMatchObject({ note: "Alt", version: 1 });

  await page.getByRole("button", { name: "Auswahl aufheben" }).click();
  await cell(page, 2).hover();
  await page.locator("tr[data-row-id]").first().getByRole("button", { name: /öffnen/i }).click();
  await page.getByRole("dialog", { name: "Eintrag", exact: true }).getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "In den Papierkorb" }).or(page.getByRole("button", { name: "In den Papierkorb" })).click();
  await expect(page.locator("tr[data-row-id]")).toHaveCount(0);
  await expect(waiting(page)).toContainText("2 Offline-Änderungen warten");
  server.sent.length = 0;
  server.busy = false;
  await sendWaiting(page);
  expect(server.sent).toEqual(["row.update Neu", "row.delete"]);
  await expect(conflictDialog(page)).toHaveCount(0);
  await expect(page.locator("tr[data-row-id]")).toHaveCount(0);
  await command({ action: "page.delete", pageId: db.id });
});

test("a waiting change is not sent under another account that signed in meanwhile", async ({ page, context }, testInfo) => {
  const { command, db, stored } = await openRecord(page, testInfo);
  const { user } = await (await page.request.get("/api/bootstrap")).json();
  await context.setOffline(true);
  await typeCell(page, 2, "Notiz", "Meine");
  await expect(waiting(page)).toContainText("1 Offline-Änderung");
  let other = true;
  await page.route("**/api/command", async (route) => {
    const headers = route.request().headers();
    if (!other || route.request().postDataJSON()?.action !== "row.update" || headers["x-flowplan-account"] !== user.id) await route.continue();
    else await route.continue({ headers: { ...headers, "x-flowplan-account": crypto.randomUUID() } });
  });
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/command") && r.request().postDataJSON()?.action === "row.update");
  await context.setOffline(false);
  const answer = await answered;
  expect(answer.status()).toBe(409);
  expect((await answer.json()).code).toBe("account_changed");
  expect(await keptChanges(page)).toHaveLength(1);
  await expect(waiting(page)).toContainText("1 Offline-Änderung");
  await expect(page.getByText("Offline-Änderung verworfen")).toHaveCount(0);
  expect(await stored()).toMatchObject({ note: "Alt", version: 1 });

  other = false;
  await sendWaiting(page);
  expect(await stored()).toMatchObject({ note: "Meine", version: 2 });
  await command({ action: "page.delete", pageId: db.id });
});
