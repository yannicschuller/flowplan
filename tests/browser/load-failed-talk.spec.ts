import { test, expect, type Page } from "@playwright/test";
import { switchOn } from "./workspace-modules";
import { viewTabs } from "./database-controls";

// What failed to load or still loads is never told as an answer (#2027):
// a waiting guest is not "refused" by a hiccup, "Dokumente" of the media
// library are not "leer", meetings, widgets and a calendar's subscription
// offer another try. And what cannot be taken says so: "Später senden" in
// the past, quiet hours without a length, the fourth property of a widget.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const broken = { status: 500, contentType: "application/json", body: '{"error":"boom"}' };
const again = "Erneut versuchen";

async function workspace(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { boot, command };
}

let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});

test("a guest in the waiting room keeps waiting through a hiccup; only the server refuses", async ({ page }) => {
  let landing = 0,
    wait: "ok" | "proxy" | "refused" = "ok";
  await page.route(/\/api\/meet\/guest(\?|$)/, (route) =>
    ++landing === 1
      ? route.fulfill(broken)
      : route.fulfill({ json: { kind: "meeting", title: "Planung", start: null, duration: 30, timeZone: "UTC", organizer: "Olga", running: false, call: false, share: null } }),
  );
  await page.route("**/api/meet/guest/knock", (route) => route.fulfill({ json: { guest: "g1", key: "k1", name: "Gina" } }));
  await page.route(/\/api\/meet\/guest\/wait/, (route) =>
    wait === "ok"
      ? route.fulfill({ json: { state: "waiting", call: false, position: 1 } })
      : wait === "proxy"
        ? route.fulfill({ status: 502, contentType: "text/html", body: "<h1>Bad gateway</h1>" })
        : route.fulfill({ status: 403, json: { error: "Du wurdest nicht hereingelassen." } }),
  );
  await page.goto(`${origin}/meet/ein-link`);
  await expect(page.locator(".load-failed")).toContainText("Konnte nicht geladen werden.");
  await expect(page.getByText("Dieser Link gilt nicht mehr")).toHaveCount(0);
  await page.getByRole("button", { name: again }).click();
  await page.getByLabel("Dein Name").fill("Gina");
  await page.getByRole("button", { name: "In den Warteraum" }).click();
  await expect(page.getByText("Du bist im Warteraum.")).toBeVisible();
  wait = "proxy";
  await expect(page.getByText("Keine Verbindung. Es wird weiter versucht …")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Du bist im Warteraum.")).toBeVisible();
  wait = "ok";
  await expect(page.getByText("Keine Verbindung. Es wird weiter versucht …")).toHaveCount(0, { timeout: 20_000 });
  wait = "refused";
  await expect(page.getByRole("heading", { name: "Du wurdest nicht hereingelassen." })).toBeVisible({ timeout: 20_000 });
});

test("the meetings that cannot be loaded are not told as none", async ({ page }) => {
  const { boot } = await workspace(page);
  restore = await switchOn(page.request, boot.workspace.id, ["scheduling"]);
  let failing = true;
  await page.route(/\/api\/scheduling\/meetings\?/, (route) => (failing ? route.fulfill(broken) : route.continue()));
  await page.goto("/#meetings");
  const failed = page.locator("main .load-failed");
  await expect(failed).toContainText("Konnte nicht geladen werden.", { timeout: 30_000 });
  await expect(page.locator("main").getByText("Lädt …", { exact: true })).toHaveCount(0);
  failing = false;
  await failed.getByRole("button", { name: again }).click();
  await expect(failed).toHaveCount(0);
});

test("chat: a pinned message from far back, a time in the past, quiet hours without a length", async ({ page }, info) => {
  const { boot, command } = await workspace(page);
  restore = await switchOn(page.request, boot.workspace.id, ["chat"]);
  const { id } = await command({ action: "chat.channel.create", spaceId: boot.spaces[0].id, name: `angeheftet-${info.project.name}-${Date.now()}` });
  const old = crypto.randomUUID();
  await command({ action: "chat.send", channelId: id, messageId: old, text: "Ganz am Anfang" });
  await command({ action: "chat.pin", messageId: old });
  await command({ action: "chat.send", channelId: id, messageId: crypto.randomUUID(), text: "Danach" });
  // As if the page of the conversation did not reach back to it.
  await page.route(`**/api/chat/messages?*channel=${id}*`, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    await route.fulfill({ response, json: { ...json, messages: json.messages.filter((m: { id: string }) => m.id !== old) } });
  });
  let failing = true;
  await page.route("**/api/chat/pins?*", (route) => (failing ? route.fulfill(broken) : route.continue()));
  await page.goto(`/#chat/${id}`);
  await page.getByRole("button", { name: "1 angeheftet" }).click({ timeout: 30_000 });
  const pins = page.getByRole("group", { name: "Angeheftete Nachrichten" });
  await expect(pins).toContainText("Konnte nicht geladen werden.");
  failing = false;
  await pins.getByRole("button", { name: again }).click();
  await expect(pins.getByRole("link")).toContainText("Ganz am Anfang");

  const composer = page.locator(".chat-composer").first();
  await composer.locator("textarea").fill("Zu spät");
  await composer.getByRole("button", { name: "Später senden" }).click();
  const when = composer.getByLabel("Senden am");
  await when.fill("2020-01-01T10:00");
  await composer.getByRole("button", { name: "Senden", exact: true }).click();
  await expect(composer.getByRole("alert")).toHaveText("Bitte einen Zeitpunkt in der Zukunft wählen.");
  await expect(when).toBeFocused();
  await expect(composer.locator("textarea")).toHaveValue("Zu spät");

  await page.goto("/#chat");
  await page.locator("main").getByRole("button", { name: "Status", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Status" });
  const on = dialog.getByLabel("Ruhezeit jeden Tag");
  await expect(dialog.getByRole("button", { name: "Speichern" })).toBeEnabled();
  await on.check();
  await dialog.getByLabel("Von", { exact: true }).fill("22:00");
  await dialog.getByLabel("Bis", { exact: true }).fill("22:00");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Beginn und Ende müssen sich unterscheiden.");
  await dialog.getByLabel("Bis", { exact: true }).fill("07:00");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await on.uncheck();
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toHaveCount(0);
});

test("the media library asks the server for documents and says when it cannot", async ({ page }, info) => {
  const { boot, command } = await workspace(page);
  restore = await switchOn(page.request, boot.workspace.id, ["chat"]);
  const { id } = await command({ action: "chat.channel.create", spaceId: boot.spaces[0].id, name: `mediathek-${info.project.name}-${Date.now()}` });
  let failing = true;
  const asked: (string | null)[] = [];
  await page.route(/\/api\/media\?/, (route) => {
    const kind = new URL(route.request().url()).searchParams.get("kind");
    asked.push(kind);
    if (kind === "document") return failing ? route.fulfill(broken) : route.fulfill({ json: { items: [], total: 0 } });
    return route.continue();
  });
  await page.goto(`/#chat/${id}`);
  await page.locator(".chat-composer").first().getByRole("button", { name: "Datei anhängen" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Aus der Mediathek" });
  await dialog.getByRole("radio", { name: "Dokumente" }).click();
  await expect(dialog.locator(".load-failed")).toContainText("Konnte nicht geladen werden.");
  await expect(dialog.locator(".media-picker-empty")).toHaveCount(0);
  failing = false;
  await dialog.getByRole("button", { name: again }).click();
  await expect(dialog.locator(".media-picker-empty")).toContainText("Noch keine Dokumente in der Mediathek.");
  expect(asked).toContain("document");
});

test("start page: widgets offer another try, and a full choice cannot be added to", async ({ page }) => {
  const { boot, command } = await workspace(page);
  for (let i = 0; i < 2; i++) await command({ action: "home.reset", workspaceId: boot.workspace.id, scope: "personal" });
  await command({
    action: "home.save",
    workspaceId: boot.workspace.id,
    scope: "personal",
    layout: { version: 1, widgets: [{ id: "tasks", kind: "tasks", size: "l", config: {} }], appearance: {} },
  });
  let failing = true;
  await page.route("**/api/home/data", (route) => (failing ? route.fulfill(broken) : route.continue()));
  const database = boot.pages.find((p: { kind: string }) => p.kind === "database");
  await page.route(/\/api\/home\/options\?.*kind=database/, (route) =>
    route.fulfill({ json: { database: { id: database.id, views: [], properties: ["Titel", "Eins", "Zwei", "Drei", "Vier"].map((name) => ({ id: name.toLowerCase(), name, type: "text" })) } } }),
  );
  await page.goto("/#home");
  const failed = page.locator(".home-grid .load-failed").first();
  await expect(failed).toContainText("Konnte nicht geladen werden.", { timeout: 30_000 });
  failing = false;
  await failed.getByRole("button", { name: again }).click();
  await expect(page.locator(".home-grid .load-failed")).toHaveCount(0);

  // Only this widget failed: another try as well. A page that is gone does not come back by one.
  let own: { status: number; error: string } | null = { status: 500, error: "Fehler" };
  await page.route("**/api/home/data", (route) => (own ? route.fulfill({ json: { widgets: [{ id: "tasks", kind: "tasks", ok: false, ...own }] } }) : route.continue()));
  await page.reload();
  await expect(failed).toContainText("Auf dem Server ist etwas schiefgelaufen.", { timeout: 30_000 });
  own = { status: 404, error: "Seite nicht gefunden." };
  await failed.getByRole("button", { name: again }).click();
  await expect(page.locator(".home-grid .home-failed")).toContainText("Nicht verfügbar");
  await expect(page.locator(".home-grid").getByRole("button", { name: again })).toHaveCount(0);
  own = null;
  await page.reload();
  await expect(page.locator(".home-grid .home-widget-head")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".home-grid .load-failed, .home-grid .home-failed")).toHaveCount(0);

  await page.getByRole("button", { name: "Anpassen", exact: true }).click();
  await page.getByRole("toolbar", { name: "Startseite anpassen" }).getByRole("button", { name: "Widget hinzufügen" }).click();
  await page.getByRole("dialog", { name: "Widget hinzufügen" }).getByRole("button", { name: /^Datenbankansicht/ }).click();
  // It needs a database: its settings open by themselves.
  const settings = page.getByRole("dialog", { name: /einstellen$/ });
  await settings.getByRole("combobox", { name: "Datenbank" }).selectOption(database.id);
  for (const name of ["Eins", "Zwei", "Drei"]) await settings.getByRole("checkbox", { name, exact: true }).check();
  await expect(settings.getByRole("checkbox", { name: "Vier" })).toBeDisabled();
  await settings.getByRole("checkbox", { name: "Zwei" }).uncheck();
  await settings.getByRole("checkbox", { name: "Vier" }).check();
  await expect(settings.getByRole("checkbox", { name: "Eins" })).toBeChecked();
  await command({ action: "home.reset", workspaceId: boot.workspace.id, scope: "personal" });
});

// #2081: the limits counted calendars and decks that were deleted since, and
// nothing could be chosen any more.
test("start page: calendars and decks that are gone take no place in a widget's choice", async ({ page }) => {
  const { boot, command } = await workspace(page);
  const workspaceId = boot.workspace.id;
  for (let i = 0; i < 2; i++) await command({ action: "home.reset", workspaceId, scope: "personal" });
  const gone = (n: number) => Array.from({ length: n }, () => crypto.randomUUID());
  const [calendar, deck] = gone(2);
  const sources = gone(30).map((pageId) => ({ pageId, viewId: "cal" }));
  const pageIds = gone(20);
  await command({
    action: "home.save",
    workspaceId,
    scope: "personal",
    layout: { version: 1, widgets: [{ id: "agenda", kind: "calendar", size: "m", config: { sources } }, { id: "cards", kind: "study", size: "m", config: { pageIds } }], appearance: {} },
  });
  await page.route(/\/api\/home\/options\?.*kind=calendar/, (route) => route.fulfill({ json: { calendars: [{ pageId: calendar, viewId: "cal", name: "Monat", database: "Redaktion", synced: null }] } }));
  await page.route(/\/api\/home\/options\?.*kind=study/, (route) => route.fulfill({ json: { decks: [{ id: deck, name: "Vokabeln" }] } }));
  await page.goto("/#home");
  await page.getByRole("button", { name: "Anpassen", exact: true }).click();
  const choose = async (widget: string, name: string) => {
    await page.locator(`[data-widget-id="${widget}"]`).getByRole("button", { name: /einstellen$/ }).click();
    const settings = page.getByRole("dialog", { name: /einstellen$/ });
    const box = settings.getByRole("checkbox", { name, exact: true });
    await expect(box).toBeEnabled();
    await box.check();
    await expect(box).toBeChecked();
    await settings.getByRole("button", { name: "Übernehmen" }).click();
    await expect(settings).toHaveCount(0);
  };
  await choose("agenda", "Redaktion · Monat");
  await choose("cards", "Vokabeln");
  await page.getByRole("toolbar", { name: "Startseite anpassen" }).getByRole("button", { name: "Fertig" }).click();
  // Saved within what a widget takes: only the oldest made room.
  await expect
    .poll(async () => {
      const { widgets } = (await (await page.request.get("/api/bootstrap")).json()).home.layout as { widgets: { id: string; config: { sources?: { pageId: string }[]; pageIds?: string[] } }[] };
      const config = (id: string) => widgets.find((w) => w.id === id)?.config;
      return [config("agenda")?.sources?.map((s) => s.pageId), config("cards")?.pageIds];
    })
    .toEqual([[...sources.slice(1).map((s) => s.pageId), calendar], [...pageIds.slice(1), deck]]);
  for (let i = 0; i < 2; i++) await command({ action: "home.reset", workspaceId, scope: "personal" });
});

test("a calendar's subscription that cannot be loaded offers no new link", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1440) <= 767, "Desktop toolbar.");
  const { boot, command } = await workspace(page);
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Abo lädt ${Date.now()}` });
  let failing = true;
  await page.route(/\/api\/calendar-feed\?/, (route) => (failing ? route.fulfill(broken) : route.continue()));
  await page.goto(`/#page=${id}`);
  await viewTabs(page).getByRole("button", { name: "Kalender", exact: true }).click();
  await page.getByRole("button", { name: "Abonnieren" }).click();
  const dialog = page.getByRole("dialog", { name: "Kalender abonnieren" });
  await expect(dialog.locator(".load-failed")).toContainText("Konnte nicht geladen werden.");
  await expect(dialog.getByRole("button", { name: "Link erzeugen" })).toHaveCount(0);
  failing = false;
  await dialog.getByRole("button", { name: again }).click();
  await expect(dialog.getByRole("button", { name: "Link erzeugen" })).toBeVisible();
});
