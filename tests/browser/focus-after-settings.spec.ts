import { test, expect, type Browser, type Page } from "@playwright/test";

// Where the focus is after an action (#2025) on public forms and surveys, the
// pages before signing in and in the settings: a new page or step starts at
// its heading, a form that opens in place at its first field, and the button
// has the focus again when it closes. The booking pages, links to collect
// files, shared calendars and wizards are checked in their own specs.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin, "accept-language": "de" }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { command, boot };
}
// A public form over a database with these properties.
async function publicForm(page: Page, title: string, fields: Record<string, unknown>[], config: Record<string, unknown>) {
  const { command, boot } = await setup(page);
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  const { database } = await read();
  await command({ action: "database.update", pageId: db.id, version: database.version, fields, views: database.views });
  await command({ action: "form.update", pageId: db.id, enabled: true, internal: false, anonymous: true, config });
  return { url: `${origin}/forms/${(await read()).form.token}`, end: () => command({ action: "page.delete", pageId: db.id }) };
}
const visit = async (browser: Browser, page: Page) => {
  const context = await browser.newContext({ locale: "de-DE", viewport: page.viewportSize() });
  return { context, guest: await context.newPage() };
};

test("a form's pages start at their heading, the thank-you too; the fields say what they are for", async ({ page, browser }) => {
  const title = `Anmeldung ${Date.now()}`;
  const form = await publicForm(
    page,
    title,
    [
      { id: "title", name: "Name", type: "text" },
      { id: "mail", name: "Adresse", type: "email" },
    ],
    { blocks: [{ id: "p2", kind: "page", before: "mail", title: "Kontakt" }], descriptions: { mail: "Nur für Rückfragen" } },
  );
  const { context, guest } = await visit(browser, page);
  await guest.goto(form.url);
  await expect(guest).toHaveTitle(title);
  await guest.getByRole("textbox", { name: "Name" }).fill("Kim");
  await guest.getByRole("button", { name: "Weiter" }).press("Enter");
  await expect(guest.getByRole("heading", { name: "Kontakt" })).toBeFocused();
  const mail = guest.locator('input[type="email"]');
  await expect(mail).toHaveAttribute("autocomplete", "email");
  await expect(mail).toHaveAccessibleDescription(/Nur für Rückfragen/);
  await guest.getByRole("button", { name: "Zurück" }).press("Enter");
  await expect(guest.getByRole("heading", { name: "Seite 1 von 2" })).toBeFocused();
  await guest.getByRole("button", { name: "Weiter" }).press("Enter");
  await guest.getByRole("button", { name: "Antwort senden" }).press("Enter");
  await expect(guest.getByRole("heading", { name: "Vielen Dank!" })).toBeFocused();
  await context.close();
  await form.end();
});

test("a survey: required is said, the slider's middle can be chosen, ranking keeps the focus", async ({ page, browser }) => {
  const form = await publicForm(
    page,
    `Umfrage ${Date.now()}`,
    [
      { id: "title", name: "Name", type: "text" },
      { id: "n", name: "Zufriedenheit", type: "number" },
      { id: "r", name: "Reihenfolge", type: "multiselect", options: ["Nord", "Mitte", "Süd"] },
    ],
    {
      survey: {
        enabled: true,
        items: [
          { kind: "question", id: "q1", type: "slider", field: "n", title: "Wie zufrieden bist du?", required: true },
          { kind: "question", id: "q2", type: "ranking", field: "r", title: "Was zuerst?" },
        ],
      },
    },
  );
  const { context, guest } = await visit(browser, page);
  await guest.goto(form.url);
  const question = guest.getByRole("group", { name: /Wie zufrieden bist du/ });
  await expect(question.locator("legend")).toContainText("Pflichtfeld");
  const slider = question.getByRole("slider");
  await expect(slider).toHaveAttribute("aria-valuetext", "noch keine Antwort");
  await slider.press("Enter");
  await expect(question.locator("output")).toHaveText("50");
  await expect(slider).not.toHaveAttribute("aria-valuetext", /.*/);
  // At the end of the list the other arrow takes over; the place is said.
  await guest.getByRole("button", { name: "Mitte nach unten" }).press("Enter");
  await expect(guest.getByText("„Mitte“ ist jetzt an Position 3 von 3.")).toBeAttached();
  await expect(guest.getByRole("button", { name: "Mitte nach oben" })).toBeFocused();
  await context.close();
  await form.end();
});

test("the pages behind the links of e-mails say what happened, and every public page its name", async ({ page }) => {
  await page.context().clearCookies();
  await page.route("**/api/auth/reactivate", (route) => route.fulfill({ json: { ok: true } }));
  await page.goto("/reactivate?token=x");
  await page.getByRole("button", { name: "Konto reaktivieren" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Dein Konto ist wieder aktiv" })).toBeFocused();
  for (const [path, title] of [
    ["/book/gibt-es-nicht", "Hier lässt sich gerade nichts buchen"],
    ["/book/m/unbekannt", "Dein Termin"],
    ["/ticket/unbekannt", "Deine Anfrage"],
    ["/meet/unbekannt", "Besprechung"],
    ["/share-screen", "Bildschirm teilen"],
  ]) {
    await page.goto(path);
    await expect(page, path).toHaveTitle(title);
  }
});

test("settings: a link to a setting focuses it, a form in place has the focus and gives it back", async ({ page }) => {
  await setup(page);
  await page.goto("/#settings/about/whats-new");
  await expect(page.locator("#whats-new :focus")).toHaveCount(1, { timeout: 30_000 });
  await page.goto("/#settings/appearance/theme-gallery");
  const open = page.getByRole("button", { name: "Klar duplizieren und bearbeiten" });
  await open.press("Enter", { timeout: 30_000 });
  await expect(page.locator(".theme-editor input:focus")).toHaveCount(1);
  await page.locator(".theme-editor").getByRole("button", { name: "Abbrechen" }).press("Enter");
  await expect(open).toBeFocused();
});
