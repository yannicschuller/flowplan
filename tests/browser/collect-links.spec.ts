import { test, expect, type Browser, type Page } from "@playwright/test";

// Links to collect files (#1661): the owner makes one from the folder, a
// visitor without an account gives a name, sends files, sees them arrive
// and says it is done; a file of the wrong kind stays out, one can be
// cancelled and one sent again after the connection dropped. A password is
// asked for first, and a paused link says one neutral sentence.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64");
const text = (name: string, content = name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(content) });

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const folder = async (title: string) => (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "folder", title })).id as string;
  const files = async (pageId: string) => (await (await page.request.get(`/api/pages/${pageId}/folder`)).json()).files as { name: string; sentBy?: { name: string } }[];
  await command({ action: "profile.onboarded" });
  return { command, folder, files };
}
async function visitor(browser: Browser, page: Page) {
  const context = await browser.newContext({ baseURL: origin, locale: "de-DE", viewport: page.viewportSize() });
  const guest = await context.newPage();
  const errors: string[] = [];
  guest.on("pageerror", (e) => errors.push(e.message));
  // The page loads nothing from elsewhere.
  guest.on("request", (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== origin) errors.push(r.url());
  });
  return { context, guest, errors };
}
const picker = (page: Page) => page.locator('.collect-pick input[type="file"]');
const item = (page: Page, name: string) => page.getByRole("list", { name: "Deine Dateien" }).getByRole("listitem").filter({ hasText: name });
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("a link is made in the folder, a visitor sends files, the owner sees who", async ({ page, browser }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, folder, files } = await setup(page);
  const title = `Interner Ordner ${info.project.name}${Date.now()}`;
  const id = await folder(title);
  await page.goto(`/#page=${id}`);
  await page.getByRole("button", { name: "Weitere Aktionen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Dateien sammeln …" }).click();
  const dialog = page.getByRole("dialog", { name: "Dateien sammeln" });
  await dialog.getByRole("button", { name: "Neuer Link zum Sammeln" }).click();
  // The long form shows how to go on without scrolling.
  await expect(dialog.getByRole("button", { name: "Link erstellen" })).toBeInViewport({ ratio: 1 });
  // Never filled in with the folder's name.
  await expect(dialog.getByRole("textbox", { name: "Titel" })).toHaveValue("");
  await dialog.getByRole("textbox", { name: "Titel" }).fill("Fotos vom Fest");
  await dialog.getByRole("textbox", { name: "Text (optional)" }).fill("Bitte bis Ende Juni.");
  await dialog.getByRole("button", { name: "Link erstellen" }).click();
  await expect(dialog.getByText("nimmt Dateien an")).toBeVisible();
  await expect(dialog.getByText(/^Link erstellt/)).toBeVisible();
  const url = await dialog.getByRole("textbox", { name: "Adresse von Fotos vom Fest" }).inputValue();
  await page.keyboard.press("Escape");

  const { context, guest, errors: guestErrors } = await visitor(browser, page);
  const answer = await guest.goto(new URL(url).pathname);
  expect(await answer!.text()).not.toContain(title);
  await expect(guest.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(guest.getByRole("heading", { name: "Fotos vom Fest" })).toBeVisible();
  await expect(guest.getByText("Bitte bis Ende Juni.")).toBeVisible();
  await guest.getByRole("textbox", { name: "Dein Name" }).fill("Ada");
  await guest.getByRole("button", { name: "Weiter zu den Dateien" }).click();
  await picker(guest).setInputFiles([{ name: "Bild.png", mimeType: "image/png", buffer: png }, text("Notiz.txt")]);
  await expect(item(guest, "Bild.png")).toContainText("angekommen", { timeout: 20_000 });
  await expect(item(guest, "Notiz.txt")).toContainText("angekommen", { timeout: 20_000 });
  expect(await fits(guest)).toBe(true);
  // A reload goes on where it was, without files to open.
  await guest.reload();
  await expect(item(guest, "Notiz.txt")).toContainText("angekommen");
  await expect(guest.getByRole("list", { name: "Deine Dateien" }).getByRole("link")).toHaveCount(0);
  await guest.getByRole("button", { name: "Fertig" }).click();
  await expect(guest.getByRole("heading", { name: "Danke, alles ist da" })).toBeFocused();
  await guest.screenshot({ path: `test-results/collect-links/done-${info.project.name}.png` });
  expect(guestErrors).toEqual([]);
  await context.close();

  await page.reload();
  await expect(page.getByRole("list", { name: "Unterordner, Seiten und Dateien" }).getByRole("link", { name: "Notiz.txt" })).toBeVisible();
  expect((await files(id)).map((f) => [f.name, f.sentBy?.name])).toEqual([["Bild.png", "Ada"], ["Notiz.txt", "Ada"]]);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: id });
});

test("the wrong kind stays out, one is cancelled, one sent again", async ({ page, browser }, info) => {
  test.setTimeout(90_000);
  const { command, folder, files } = await setup(page);
  const id = await folder(`Sammeln ${info.project.name}${Date.now()}`);
  const link = await command({ action: "collect.create", pageId: id, title: "Nur Texte", options: { name: "off", types: ["document"] } });
  const { context, guest, errors } = await visitor(browser, page);
  await guest.goto(new URL(link.url).pathname);
  await picker(guest).setInputFiles([{ name: "Bild.png", mimeType: "image/png", buffer: png }]);
  await expect(item(guest, "Bild.png")).toContainText("Diese Art von Datei wird hier nicht angenommen.");
  // Said as well, although nothing was sent (#2025).
  await expect(guest.getByRole("status").filter({ hasText: "Eine Datei ist nicht angekommen: Bild.png – Diese Art von Datei" })).toBeAttached();
  // One hangs on its way and is cancelled.
  await guest.route("**/api/collect/*/files/*?offset=*", () => undefined);
  await picker(guest).setInputFiles([text("Haengt.txt")]);
  await guest.getByRole("button", { name: "Haengt.txt abbrechen" }).click();
  await expect(item(guest, "Haengt.txt")).toHaveCount(0);
  await guest.unroute("**/api/collect/*/files/*?offset=*");
  // One fails and is sent again.
  let refused = 0;
  await guest.route("**/api/collect/*/files", async (route) => (refused++ ? await route.continue() : await route.fulfill({ status: 500, json: { error: "Das hat nicht geklappt. Bitte schicke die Datei noch einmal." } })));
  await picker(guest).setInputFiles([text("Nochmal.txt")]);
  await guest.getByRole("button", { name: "Nochmal.txt noch einmal schicken" }).click();
  await expect(item(guest, "Nochmal.txt")).toContainText("angekommen", { timeout: 20_000 });
  expect((await files(id)).map((f) => f.name)).toEqual(["Nochmal.txt"]);
  expect(errors).toEqual([]);
  await context.close();
  await command({ action: "page.delete", pageId: id });
});

test("a password first; paused, the page says one neutral sentence", async ({ page, browser }, info) => {
  const { command, folder } = await setup(page);
  const title = `Privat ${info.project.name}${Date.now()}`;
  const id = await folder(title);
  const password = `p-${Date.now()}`;
  const link = await command({ action: "collect.create", pageId: id, title: "Belege", password });
  const { context, guest } = await visitor(browser, page);
  const path = new URL(link.url).pathname;
  const first = await guest.goto(path);
  expect(await first!.text()).not.toContain("Belege");
  await guest.getByLabel("Passwort", { exact: true }).fill("falsch");
  await guest.getByRole("button", { name: "Öffnen" }).click();
  await expect(guest.locator(".collect-card").getByRole("alert")).toBeVisible();
  await guest.getByLabel("Passwort", { exact: true }).fill(password);
  await guest.getByRole("button", { name: "Öffnen" }).click();
  await expect(guest.getByRole("heading", { name: "Belege" })).toBeVisible();
  await command({ action: "collect.update", pageId: id, id: link.id, enabled: false });
  const closed = await guest.goto(path);
  expect(closed!.status()).toBe(404);
  await expect(guest.getByRole("heading", { name: "Hier kannst du gerade nichts schicken" })).toBeVisible();
  expect(await closed!.text()).not.toContain(title);
  await context.close();
  await command({ action: "page.delete", pageId: id });
});
