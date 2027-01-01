import { test, expect, type Locator, type Page } from "@playwright/test";
import { pageErrors } from "./engines";

// The formatting bars of the smaller editors and the bars for what is
// selected work as the document's one: one Tab stop, the arrow keys move
// between the buttons (components/toolbar-keys.ts).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function movesWithArrows(bar: Locator) {
  await expect(bar).toBeVisible();
  await expect(bar.locator("button[tabindex='0']")).toHaveCount(1);
  const bold = bar.getByRole("button", { name: /Fett$/ });
  await bold.focus();
  await bold.press("ArrowRight");
  await expect(bar.getByRole("button", { name: /Kursiv$/ })).toBeFocused();
  await bar.page().keyboard.press("ArrowLeft");
  await expect(bold).toBeFocused();
  await bar.page().keyboard.press("End");
  await expect(bold).not.toBeFocused();
  await expect(bar.locator("button:focus")).toHaveCount(1);
  await expect(bar.locator("button[tabindex='0']")).toHaveCount(1);
}

test("the bars of a form's long text and of a shared page's editor are one Tab stop with arrow keys", async ({ page, browser }, info) => {
  const errors = pageErrors(page);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const create = (kind: string) =>
    command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Toolbar keys ${kind} ${info.project.name} ${Date.now()}`, kind });
  const db = await create("database");
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  const initial = await read();
  await command({
    action: "database.update",
    pageId: db.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Betreff", type: "text" },
      { id: "desc", name: "Beschreibung", type: "text" },
    ],
    views: initial.database.views,
  });
  await command({ action: "form.update", pageId: db.id, enabled: true, internal: false, anonymous: true, config: { questionStyles: { desc: "long" }, richText: { desc: "document" } } });
  const link = await command({ action: "share.create", pageId: db.id, role: "editor", name: "Keys" });
  const visitor = await browser.newContext({ viewport: page.viewportSize()!, isMobile: info.project.name === "mobile" });
  try {
    const guest = await visitor.newPage();
    pageErrors(guest, errors);
    await guest.goto(`${origin}/forms/${(await read()).form.token}`);
    await movesWithArrows(guest.getByRole("toolbar", { name: "Beschreibung: Formatieren", exact: true }));
    await guest.goto(`${origin}/share/${link.token}`);
    await guest.getByLabel("Name des neuen Eintrags").fill("Keys");
    await guest.getByRole("button", { name: "Eintrag erstellen" }).click();
    await guest.getByRole("button", { name: "Inhalt bearbeiten", exact: true }).click();
    await movesWithArrows(guest.getByRole("toolbar", { name: "Textformatierung", exact: true }));
  } finally {
    await visitor.close();
    await command({ action: "page.delete", pageId: db.id });
  }
  expect(errors).toEqual([]);
});

// From the first button with the arrow keys to the second, the last and back.
async function firstToLast(bar: Locator, buttons: RegExp[]) {
  await expect(bar).toBeVisible();
  await expect(bar.locator("button[tabindex='0']")).toHaveCount(1);
  const press = (key: string) => bar.page().keyboard.press(key);
  const [first, second] = buttons.map((name) => bar.getByRole("button", { name }));
  const last = bar.getByRole("button", { name: buttons.at(-1)! });
  await first.focus();
  await press("ArrowRight");
  await expect(second).toBeFocused();
  await press("ArrowLeft");
  await expect(first).toBeFocused();
  await press("End");
  await expect(last).toBeFocused();
  await press("Home");
  await expect(first).toBeFocused();
  // One Tab leaves it.
  await press("Tab");
  await expect(bar.locator("button:focus")).toHaveCount(0);
  await expect(bar.locator("button[tabindex='0']")).toHaveCount(1);
}
async function signedIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const database = async (title: string, fields: Record<string, unknown>[], views: Record<string, unknown>[], rows: Record<string, unknown>[]) => {
    const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" });
    const { database } = await (await page.request.get(`/api/pages/${db.id}`)).json();
    await command({ action: "database.update", pageId: db.id, version: database.version, fields, views });
    for (const cells of rows) await command({ action: "row.create", pageId: db.id, cells });
    return db.id as string;
  };
  return { boot, command, database };
}
const NAME = { id: "title", name: "Name", type: "text" };

test("the bar of a table's selected records is one Tab stop with arrow keys", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "phones have cards, below");
  const errors = pageErrors(page);
  const { database } = await signedIn(page);
  const id = await database(`Auswahlleiste ${Date.now()}`, [NAME], [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }], [{ title: "Eins" }, { title: "Zwei" }]);
  await page.goto(`/#page=${id}`);
  await page.getByRole("checkbox", { name: "Alle sichtbaren Einträge auswählen" }).check();
  await firstToLast(page.getByRole("toolbar", { name: "Ausgewählte Einträge" }), [/^Auswahl aufheben$/, /^Gemeinsam bearbeiten$/, /^In den Papierkorb$/]);
  expect(errors).toEqual([]);
});

test("a phone's view tools and its bar for selected records are one Tab stop each with arrow keys", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const errors = pageErrors(page);
  // The cards, not the table the other specs see (playwright.config.ts).
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.removeItem("flowplan-phone-table");
    } catch {}
  });
  const { database } = await signedIn(page);
  const id = await database(
    `Auswahlleiste Handy ${Date.now()}`,
    [NAME, { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] }],
    [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
    [{ title: "Eins", status: "Offen" }],
  );
  await page.goto(`/#page=${id}`);
  const tools = page.getByRole("toolbar", { name: "Werkzeuge der Ansicht" });
  await firstToLast(tools, [/^Suchen$/, /^Filter$/, /^Weitere Werkzeuge$/]);
  const box = (await page.locator(".phone-card").first().boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
  await page.waitForTimeout(800);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await firstToLast(page.getByRole("toolbar", { name: "Ausgewählte Einträge" }), [/^Auswahl aufheben$/, /^Status$/, /^In den Papierkorb$/]);
  expect(errors).toEqual([]);
});

test("the bars of selected tasks and of selected study cards are one Tab stop with arrow keys", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "tasks are selected with the mouse");
  const errors = pageErrors(page);
  const { boot, command, database } = await signedIn(page);
  await command({ action: "task.target", workspaceId: boot.workspace.id, databaseId: null });
  const today = new Date().toISOString().slice(0, 10),
    text = `Leiste ${Date.now()}`;
  await command({ action: "task.add", workspaceId: boot.workspace.id, text, due: today, today, locale: "de" });
  await page.goto("/#tasks");
  await page.locator(".my-tasks-group li", { hasText: text }).locator(".my-task-text").click({ modifiers: ["ControlOrMeta"] });
  const tasks = page.getByRole("toolbar", { name: "Ausgewählte Aufgaben" });
  await firstToLast(tasks, [/^Fälligkeit …$/, /^Erledigt$/, /^Auswahl aufheben$/]);
  // The days it opens belong to the bar, the date keeps its own keys.
  await tasks.getByRole("button", { name: "Fälligkeit …" }).click();
  await tasks.getByRole("button", { name: "Auswahl aufheben" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tasks.getByRole("button", { name: "Heute", exact: true })).toBeFocused();

  const deck = await database(
    `Kartenleiste ${Date.now()}`,
    [NAME, { id: "answer", name: "Antwort", type: "text" }],
    [{ id: "study", name: "Lernen", type: "study", filters: [], sorts: [], default: true }],
    [{ title: "hola", answer: "hallo" }],
  );
  await command({ action: "study.settings", pageId: deck, settings: { version: 1, front: { field: "title" }, back: { field: "answer" } } });
  await page.goto(`/#page=${deck}`);
  await page.getByRole("button", { name: "Kartenliste", exact: true }).click();
  const list = page.getByRole("dialog", { name: "Kartenliste" });
  await list.getByRole("checkbox", { name: "Alle gezeigten auswählen" }).check();
  const cards = list.getByRole("toolbar", { name: "Ausgewählte Karten" });
  await firstToLast(cards, [/^Aussetzen$/, /^Wieder aufnehmen$/, /^Auswahl aufheben$/]);
  // The menu in the bar keeps its own keys.
  await cards.getByRole("button", { name: "Markieren" }).press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Rot" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(cards.getByRole("button", { name: "Markieren" })).toBeFocused();
  expect(errors).toEqual([]);
});
