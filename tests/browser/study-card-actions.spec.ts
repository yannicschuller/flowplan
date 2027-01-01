import { test, expect, type Locator, type Page } from "@playwright/test";
import { menuLevel } from "./page-top-bar";

// Card actions and deck options of flashcards (#811): in the focus mode by
// key (desktop) or from the card menu (phone) – bury, flag, card info,
// suspend, with undo –, the card list with a row action, a bulk action and
// undo, and the deck options in "Meine Einstellungen" and "Karten
// einrichten". All of it is the person's own learning state.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signedIn(page: Page) {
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
  return { boot, command };
}
async function deck(page: Page, name: string) {
  const { boot, command } = await signedIn(page);
  const created = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: name,
    kind: "database",
    databaseKind: "empty",
  });
  const pageId = created.id as string;
  const db = (await (await page.request.get(`/api/pages/${pageId}`)).json()).database;
  await command({
    action: "database.update",
    pageId,
    version: db.version,
    fields: [
      { id: "title", name: "Wort", type: "text" },
      { id: "answer", name: "Übersetzung", type: "text" },
    ],
    views: [
      {
        id: "study",
        name: "Lernen",
        type: "study",
        filters: [],
        sorts: [],
        default: true,
      },
      { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] },
    ],
  });
  await command({
    action: "study.settings",
    pageId,
    settings: {
      version: 1,
      front: { field: "title" },
      back: { field: "answer" },
    },
  });
  for (const [word, answer] of [
    ["hola", "hallo"],
    ["perro", "Hund"],
    ["gato", "Katze"],
  ])
    await command({
      action: "row.create",
      pageId,
      cells: { title: word, answer },
    });
  return { pageId, command };
}

test("card actions in the focus mode by key or menu, with undo and the card info", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mobile = info.project.name === "mobile";
  const { pageId, command } = await deck(page, `Aktionen ${info.project.name} ${Date.now()}`);
  await page.goto(`/#page=${pageId}`);
  await expect(page.locator(".study-today .study-count.new strong")).toHaveText("3");
  await page.getByRole("button", { name: "Lernen starten" }).click();
  const focus = page.getByRole("dialog", { name: /^Lernen: / });
  await expect(focus.locator(".study-front")).toContainText("hola");
  const menu = async (item: string | RegExp) => {
    await focus.getByRole("button", { name: "Kartenaktionen" }).click();
    await page
      .getByRole("menuitem", { name: item })
      .or(page.getByRole("menuitemcheckbox", { name: item }))
      .first()
      .click();
  };

  // Bury: the card waits until tomorrow, the next one comes; undo brings it back.
  if (mobile) await menu(/^Bis morgen zurückstellen/);
  else await page.keyboard.press("-");
  await expect(focus.locator(".study-front")).toContainText("perro");
  await expect(focus.locator(".study-focus-count.new b")).toHaveText("2");
  if (mobile) await focus.getByRole("button", { name: "Letzte Wertung rückgängig" }).click();
  else await page.keyboard.press("z");
  await expect(focus.locator(".study-front")).toContainText("hola");
  await expect(focus.locator(".study-focus-count.new b")).toHaveText("3");

  // A flag: shown on the card, in the menu as checked.
  if (mobile) {
    await focus.getByRole("button", { name: "Kartenaktionen" }).click();
    await menuLevel(page, "Markierung");
    await page.getByRole("menuitemcheckbox", { name: /^Grün/ }).click();
  }
  else await page.keyboard.press("Control+3");
  await expect(focus.locator(".study-card-flag.flag-3")).toBeVisible();
  await focus.getByRole("button", { name: "Kartenaktionen" }).click();
  await menuLevel(page, "Markierung");
  await expect(page.getByRole("menuitemcheckbox", { name: /^Grün/ })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(focus).toBeVisible();

  // The card info: state and history, above the session; Escape closes only it.
  await page.keyboard.press("Space");
  await expect(focus.locator(".study-back")).toContainText("hallo");
  await page.keyboard.press("3");
  await expect(focus.locator(".study-front")).toContainText("perro");
  await page.keyboard.press("z");
  await expect(focus.locator(".study-front")).toContainText("hola");
  if (mobile) await menu("Karteninfo");
  else await page.keyboard.press("i");
  const cardInfo = page.getByRole("dialog", { name: "Karteninfo" });
  await expect(cardInfo).toBeVisible();
  await expect(cardInfo).toContainText("hola");
  await expect(cardInfo).toContainText("Grün");
  await page.screenshot({
    path: `test-results/study-card-info-${info.project.name}.png`,
  });
  await page.keyboard.press("Escape");
  await expect(cardInfo).toBeHidden();
  await expect(focus).toBeVisible();

  // Suspend: out of the session; the counts follow.
  if (mobile) await menu("Aussetzen");
  else await page.keyboard.press("@");
  await expect(focus.locator(".study-front")).toContainText("perro");
  await expect(focus.locator(".study-focus-count.new b")).toHaveText("2");
  await page.keyboard.press("Escape");
  await expect(focus).toBeHidden();
  await expect(page.locator(".study-deck")).toContainText("1 ausgesetzt");
  const queue = await command({
    action: "study.queue",
    pageId,
    zone: "Europe/Berlin",
    limit: 0,
  });
  expect(queue.states.suspended).toBe(1);
  expect(errors).toEqual([]);
});

test("Z right after a rating takes it back, also while the rating is still being saved", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "keys");
  const { pageId } = await deck(page, `Schnell zurück ${Date.now()}`);
  await page.goto(`/#page=${pageId}`);
  await page.getByRole("button", { name: "Lernen starten" }).click();
  const focus = page.getByRole("dialog", { name: /^Lernen: / });
  await expect(focus.locator(".study-front")).toContainText("hola");
  // The rating waits on its way to the server until the key was pressed.
  let asked = () => {},
    go = () => {};
  const sent = new Promise<void>((resolve) => (asked = resolve)),
    released = new Promise<void>((resolve) => (go = resolve));
  await page.route("**/api/command", async (route) => {
    if (route.request().postDataJSON()?.action === "study.review") {
      asked();
      await released;
    }
    await route.continue();
  });
  const undone = page.waitForResponse((r) => r.url().endsWith("/api/command") && r.request().postDataJSON()?.action === "study.undo");
  await page.keyboard.press("Space");
  await expect(focus.getByRole("button", { name: /^Gut/ })).toBeVisible();
  await page.keyboard.press("3");
  await sent;
  // The next card is there already; the one before comes back once its
  // rating is saved.
  await expect(focus.locator(".study-front")).not.toContainText("hola");
  await page.keyboard.press("z");
  go();
  expect((await undone).ok()).toBe(true);
  await expect(focus.locator(".study-front")).toContainText("hola");
  await expect(focus.locator(".study-focus-count.new b")).toHaveText("3");
});

test("a rating right after a flag counts, and Z twice takes back two, while the first is still being saved", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "keys");
  const { pageId } = await deck(page, `Schnell hintereinander ${Date.now()}`);
  await page.goto(`/#page=${pageId}`);
  await page.getByRole("button", { name: "Lernen starten" }).click();
  const focus = page.getByRole("dialog", { name: /^Lernen: / });
  const front = focus.locator(".study-front");
  await expect(front).toContainText("hola");
  // Holds the next command of this kind until `go`.
  const hold = async (kind: string) => {
    let asked = () => {},
      go = () => {};
    const sent = new Promise<void>((resolve) => (asked = resolve)),
      released = new Promise<void>((resolve) => (go = resolve));
    let held = false;
    await page.route("**/api/command", async (route) => {
      if (!held && route.request().postDataJSON()?.action === kind) {
        held = true;
        asked();
        await released;
      }
      await route.fallback();
    });
    return { sent, go };
  };
  await page.keyboard.press("Space");
  await expect(focus.getByRole("button", { name: /^Gut/ })).toBeVisible();
  const flag = await hold("study.card");
  await page.keyboard.press("Control+3");
  await flag.sent;
  await page.keyboard.press("4");
  await expect(front).toContainText("hola");
  flag.go();
  await expect(front).toContainText("perro");
  await page.keyboard.press("Space");
  await expect(focus.getByRole("button", { name: /^Gut/ })).toBeVisible();
  await page.keyboard.press("4");
  await expect(front).toContainText("gato");
  await expect(focus.locator(".study-focus-count.new b")).toHaveText("1");
  const undo = await hold("study.undo");
  await page.keyboard.press("z");
  await undo.sent;
  await page.keyboard.press("z");
  undo.go();
  await expect(front).toContainText("hola");
  await expect(focus.locator(".study-focus-count.new b")).toHaveText("3");
  // The flag, given before the rating, is still there.
  await expect(focus.locator(".study-card-flag.flag-3")).toBeVisible();
});

test("the card list: filter, a row action, a bulk action and undo; deck options", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { pageId, command } = await deck(page, `Kartenliste ${info.project.name} ${Date.now()}`);
  const rows = (await (await page.request.get(`/api/pages/${pageId}`)).json()).rows as { id: string; cells: { title: string } }[];
  const gato = rows.find((r) => r.cells.title === "gato")!.id;
  await command({
    action: "study.card",
    pageId,
    op: "suspend",
    cards: [{ rowId: gato, sub: "" }],
    zone: "Europe/Berlin",
  });
  await page.goto(`/#page=${pageId}`);
  await page.getByRole("button", { name: "Kartenliste", exact: true }).click();
  const list = page.getByRole("dialog", { name: "Kartenliste" });
  await expect(list.locator(".study-list-table tbody tr")).toHaveCount(3);
  // "Spalten" and the choice before it are as high as the search field (#2081), and in the table "…" stands in its row's first line.
  const box = async (locator: Locator) => (await locator.boundingBox())!;
  const columns = await box(list.getByRole("button", { name: "Spalten wählen" }));
  const search = await box(list.getByRole("searchbox"));
  expect(Math.abs(columns.height - search.height)).toBeLessThanOrEqual(1);
  expect(Math.abs((await box(list.locator(".study-list-filter .fp-select"))).height - search.height)).toBeLessThanOrEqual(1);
  if (info.project.name === "desktop") {
    const line = await box(list.locator(".study-list-front").first()),
      dots = await box(list.locator(".study-list-actions button").first());
    expect(Math.abs(line.y + line.height / 2 - (dots.y + dots.height / 2))).toBeLessThanOrEqual(2);
  }
  await list.getByRole("combobox", { name: "Zeigen" }).selectOption("suspended");
  await expect(list.locator(".study-list-table tbody tr")).toHaveCount(1);
  await expect(list.locator(".study-list-table tbody tr")).toContainText("gato");
  await page.screenshot({
    path: `test-results/study-card-list-${info.project.name}.png`,
  });
  // A row action, undone.
  await list.getByRole("button", { name: "Aktionen für „gato“" }).click();
  await page.getByRole("menuitem", { name: "Wieder aufnehmen" }).click();
  await expect(list.locator(".study-list-notice")).toContainText("1 Karte wieder aufgenommen.");
  await expect(list.locator(".study-list-table tbody tr")).toHaveCount(0);
  await list.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect(list.locator(".study-list-notice")).toContainText("Rückgängig gemacht.");
  await expect(list.locator(".study-list-table tbody tr")).toHaveCount(1);
  // All cards selected and flagged at once.
  await list.getByRole("combobox", { name: "Zeigen" }).selectOption("all");
  await list.getByRole("checkbox", { name: "Alle gezeigten auswählen" }).check();
  await list.getByRole("toolbar", { name: "Ausgewählte Karten" }).getByRole("button", { name: "Markieren" }).click();
  await page.getByRole("menuitem", { name: "Blau" }).click();
  await expect(list.locator(".study-list-notice")).toContainText("3 Karten markiert.");
  await expect(list.locator(".study-flag.flag-4")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();

  // Own deck options: learning steps for me only.
  await page.getByRole("button", { name: "Meine Einstellungen" }).click();
  const prefs = page.getByRole("dialog", { name: "Meine Einstellungen" });
  const steps = prefs.getByLabel("Lernschritte", { exact: true });
  await expect(steps).toHaveAttribute("placeholder", "1m 10m");
  await steps.fill("5m 1x");
  await expect(prefs.locator(".study-deck-options .study-error")).toBeVisible();
  await expect(prefs.getByRole("button", { name: "Speichern" })).toBeDisabled();
  await steps.fill("5m 1h");
  await prefs.getByRole("combobox", { name: "Bei einer Lernbremse" }).selectOption("suspend");
  // A failed save is said in the dialog, which keeps what was entered.
  let refused = 0;
  await page.route("**/api/command", (route) => {
    if (refused || !route.request().postData()?.includes('"study.prefs"')) return route.continue();
    refused++;
    return route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"boom"}' });
  });
  await prefs.getByRole("button", { name: "Speichern" }).click();
  await expect(prefs.getByRole("alert")).toBeVisible();
  await expect(steps).toHaveValue("5m 1h");
  await prefs.getByRole("button", { name: "Speichern" }).click();
  await expect(prefs).toBeHidden();
  expect(refused).toBe(1);
  const mine = await command({
    action: "study.queue",
    pageId,
    zone: "Europe/Berlin",
    limit: 0,
  });
  expect(mine.params.learningSteps).toEqual([5, 60]);
  expect(mine.prefs.options).toEqual({
    learningSteps: [5, 60],
    leechAction: "suspend",
  });

  // The deck's options (write access): the leech threshold for everyone.
  await page.getByRole("button", { name: "Karten einrichten" }).click();
  const setup = page.getByRole("dialog", { name: "Karten einrichten" });
  await setup.getByRole("tab", { name: "Lernschritte", exact: true }).click();
  await expect(setup.getByRole("textbox", { name: "Lernschritte", exact: true })).toHaveValue("1m 10m");
  await setup.getByLabel("Lernbremse ab … Mal vergessen (0 = aus)").fill("4");
  await setup.getByRole("button", { name: "Speichern" }).click();
  await expect(setup).toBeHidden();
  const deckNow = await command({
    action: "study.queue",
    pageId,
    zone: "Europe/Berlin",
    limit: 0,
  });
  expect(deckNow.deckDefaults.options.leechThreshold).toBe(4);
  expect(deckNow.options.leechAction).toBe("suspend");
  expect(errors).toEqual([]);
});

test("an action on more cards than one request takes reaches all of them, and so does its undo", async ({ page }, info) => {
  test.setTimeout(180_000);
  const { pageId, command } = await deck(page, `Viele Karten ${info.project.name} ${Date.now()}`);
  await command({ action: "rows.import", pageId, rows: Array.from({ length: 600 }, (_, i) => ({ title: `Wort ${i + 1}`, answer: `Antwort ${i + 1}` })) });
  const suspended = async () => (await command({ action: "study.queue", pageId, zone: "Europe/Berlin", limit: 0 })).states.suspended;
  await page.goto(`/#page=${pageId}`);
  await page.getByRole("button", { name: "Kartenliste", exact: true }).click();
  const list = page.getByRole("dialog", { name: "Kartenliste" });
  await expect(list.locator(".study-list-summary")).toContainText("603 Karten", { timeout: 30_000 });
  await list.getByRole("checkbox", { name: "Alle gezeigten auswählen" }).check();
  // The second part waits, so the progress can be seen.
  let parts = 0;
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  await page.route("**/api/command", async (route) => {
    if (route.request().postData()?.includes('"study.card"') && ++parts === 2) await held;
    await route.continue();
  });
  await list.getByRole("toolbar", { name: "Ausgewählte Karten" }).getByRole("button", { name: "Aussetzen" }).click();
  await expect(list.locator(".study-list-progress")).toContainText("500 von 603 Karten", { timeout: 30_000 });
  go();
  await expect(list.locator(".study-list-notice")).toContainText("603 Karten ausgesetzt.", { timeout: 30_000 });
  await expect(list.locator(".study-list-progress")).toHaveCount(0);
  expect(await suspended()).toBe(603);
  await list.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect(list.locator(".study-list-notice")).toContainText("Rückgängig gemacht.", { timeout: 30_000 });
  expect(await suspended()).toBe(0);
});
