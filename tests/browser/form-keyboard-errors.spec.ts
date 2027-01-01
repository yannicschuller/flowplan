import { test, expect, type Page } from "@playwright/test";
import { openView } from "./database-controls";

// Public forms with the keyboard (#712, #716): the file picker opens from a
// real button and announces the chosen files; a failed send marks the
// question invalid, ties the message to it and moves the focus there; a
// survey's welcome screen hands the focus to the survey's title.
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

test("public form: files chosen with the keyboard, a failed send focuses the first error", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "Keyboard only.");
  const errors: string[] = [];
  const { command, boot } = await setup(page);
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Bewerbung ${Date.now()}`, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  const initial = await read();
  await command({
    action: "database.update",
    pageId: db.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "cv", name: "Lebenslauf", type: "files" },
    ],
    views: initial.database.views,
  });
  await command({ action: "form.update", pageId: db.id, enabled: true, internal: false, anonymous: true, config: { requiredFields: ["title"] } });
  const token = (await read()).form.token;

  const visitor = await browser.newContext({ locale: "de-DE" });
  const form = await visitor.newPage();
  form.on("pageerror", (e) => errors.push(e.message));
  // File choosers are caught from the start (turning that on takes a
  // moment; a press before it would open the system dialog).
  form.on("filechooser", () => {});
  await form.goto(`${origin}/forms/${token}`);
  const name = form.getByRole("textbox", { name: "Name" });
  await expect(name).toBeVisible();

  // The required marker is not read as "star"; the group says "required".
  const legend = form.getByRole("group", { name: /^Name/ }).locator("legend");
  await expect(legend.locator("[aria-hidden]")).toHaveText("*");
  await expect(legend).toContainText("Pflichtfeld");

  // Tab from the name reaches the picker's button; Enter opens it.
  await name.focus();
  const choose = form.getByRole("button", { name: "Lebenslauf: Dateien auswählen" });
  for (let i = 0; i < 5 && !(await choose.evaluate((el) => el === document.activeElement)); i++) await form.keyboard.press("Tab");
  await expect(choose).toBeFocused();
  const [chooser] = await Promise.all([form.waitForEvent("filechooser"), form.keyboard.press("Enter")]);
  await chooser.setFiles([{ name: "cv.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 cv") }]);
  const group = form.getByRole("group", { name: "Lebenslauf", exact: true });
  await expect(group.getByRole("listitem")).toHaveCount(1);
  await expect(group.getByRole("status")).toHaveText("Ausgewählt: cv.pdf");
  // Space opens it as well.
  await choose.focus();
  const [again] = await Promise.all([form.waitForEvent("filechooser"), form.keyboard.press("Space")]);
  await again.setFiles([]);

  // Sending without the required name: no browser bubble, the message is
  // tied to the question and the focus goes there.
  await form.getByRole("button", { name: "Antwort senden" }).click();
  const question = form.locator("fieldset.form-question").first();
  await expect(question).toHaveAttribute("aria-invalid", "true");
  const message = form.locator(".field-error").first();
  await expect(message).toBeVisible();
  const id = await message.getAttribute("id");
  expect(id).toBeTruthy();
  await expect(question).toHaveAttribute("aria-describedby", id!);
  await expect(name).toBeFocused();
  await form.screenshot({ path: "test-results/form-keyboard-errors.png", fullPage: true });

  // Filled in, it is sent.
  await name.fill("Kim");
  await expect(question).toHaveAttribute("aria-invalid", "false");
  await form.getByRole("button", { name: "Antwort senden" }).click();
  await expect(form.getByRole("heading", { name: "Vielen Dank!" })).toBeVisible();
  const rows = (await read()).rows;
  expect(rows).toHaveLength(1);
  expect(rows[0].cells.cv).toHaveLength(1);
  await visitor.close();
  expect(errors).toEqual([]);
});

test("public survey: the title takes the focus after the welcome, a failed send focuses the first error", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "Keyboard only.");
  const errors: string[] = [];
  const { command, boot } = await setup(page);
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Umfrage ${Date.now()}`, kind: "database", starterTemplate: "survey" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({ action: "form.update", pageId: db.id, enabled: true, internal: false, anonymous: true });
  const token = (await read()).form.token;

  const visitor = await browser.newContext({ locale: "de-DE" });
  const guest = await visitor.newPage();
  guest.on("pageerror", (e) => errors.push(e.message));
  await guest.goto(`${origin}/forms/${token}`);
  // The welcome screen is the page's heading.
  await expect(guest.getByRole("heading", { level: 1 })).toBeVisible();
  await guest.getByRole("button", { name: /Los geht/ }).press("Enter");
  const heading = guest.getByRole("heading", { level: 1 });
  await expect(heading).toBeFocused();
  await expect(heading).not.toHaveText("");

  await guest.getByRole("button", { name: "Absenden" }).click();
  const invalid = guest.locator('fieldset.survey-question[aria-invalid="true"]').first();
  await expect(invalid).toBeVisible();
  expect(await invalid.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await visitor.close();
  expect(errors).toEqual([]);
});

// The button goes with the thank-you screen (#2081).
test("in the app: “Weitere Antwort” goes into the first field of the new answer", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Keyboard only.");
  const { command, boot } = await setup(page);
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Noch eine ${Date.now()}`, kind: "database" });
  await command({ action: "form.update", pageId: db.id, enabled: true, internal: true, anonymous: false });
  await page.goto(`/#page=${db.id}`);
  await openView(page, "Formular");
  const form = page.locator(".form-preview .form-flow");
  const name = form.getByRole("textbox").first();
  await name.fill("Kim");
  await form.getByRole("button", { name: "Antwort senden" }).click();
  await expect(page.getByRole("heading", { name: "Vielen Dank!" })).toBeFocused();
  await page.getByRole("button", { name: "Weitere Antwort", exact: true }).press("Enter");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("");
});

// The dialog that confirms a step (#2081), as an account that only has SSO
// sees it: the methods are answered here.
test("two different new passwords: the dialog marks the second field and puts the focus there", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Keyboard only.");
  await setup(page);
  await page.route("**/api/auth/sign-in-methods", (route) =>
    route.fulfill({
      json: {
        local: true,
        password: false,
        ldap: false,
        identities: 1,
        passkeys: 0,
        totp: false,
        ssoConfigured: false,
        ssoOnly: false,
        linkedSsoOnly: false,
        list: [],
        confirm: { password: false, code: false, passkey: false, recent: true, recentOk: true },
      },
    }),
  );
  let asked = 0;
  await page.route("**/api/auth/password-set", (route) => (asked++, route.abort()));
  await page.goto("/#settings/account");
  await page.getByRole("button", { name: "Passwort festlegen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Passwort festlegen", exact: true });
  await dialog.locator('input[name="next"]').fill("ganz-neues-passwort");
  const repeat = dialog.locator('input[name="repeat"]');
  await expect(repeat).not.toHaveAttribute("aria-invalid", "true");
  await repeat.fill("ein-anderes-passwort");
  await dialog.getByRole("button", { name: "Passwort festlegen", exact: true }).press("Enter");
  await expect(repeat).toBeFocused();
  await expect(repeat).toHaveAttribute("aria-invalid", "true");
  await expect(repeat).toHaveAccessibleDescription("Die beiden Passwörter sind nicht gleich.");
  expect(asked).toBe(0);
  // The same twice is sent and no longer marked.
  await repeat.fill("ganz-neues-passwort");
  await repeat.press("Enter");
  await expect.poll(() => asked).toBe(1);
  await expect(repeat).not.toHaveAttribute("aria-invalid", "true");
});
