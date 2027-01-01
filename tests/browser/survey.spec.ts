import { test, expect } from "@playwright/test";

// A survey from the template: build, share publicly, answer, see results.
test("survey builder, public survey and results", async ({ page, browser }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  // A new account would see the introduction first.
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin, "accept-language": "de" },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Umfrage ${info.project.name}`, kind: "database", starterTemplate: "survey" },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const pageId = (await created.json()).id;
  await page.goto(`/#page=${pageId}`);
  await page.getByRole("button", { name: /Umfrage bearbeiten|Edit survey/ }).click();
  const builder = page.getByRole("dialog");
  await builder.getByRole("button", { name: /Frage hinzufügen|Add question/ }).click();
  await builder.getByRole("button", { name: /^(Sterne|Star rating)$/ }).click();
  // The new question is empty with the caret in it. Until it has a text it is
  // not saved, the rest is: no property is made up for it.
  const status = builder.locator(".survey-save-status");
  await expect(builder.getByLabel(/^(Frage|Question)$/)).toBeFocused();
  await expect(builder.getByLabel(/^(Frage|Question)$/)).toHaveValue("");
  await expect(status).toHaveClass(/is-paused/);
  // Closing would lose it: asked first, and "Weiter bearbeiten" keeps it.
  await page.keyboard.press("Escape");
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText(/Umfrage schließen\?|Close the survey\?/);
  await question.getByRole("button", { name: /Weiter bearbeiten|Continue editing/ }).click();
  await expect(question).toHaveCount(0);
  await expect(status).toHaveClass(/is-paused/);
  const properties = async () => (await (await page.request.get(`/api/pages/${pageId}`)).json()).database.fields.length;
  const before = await properties();
  await builder.getByRole("tab", { name: /Einstellungen|Settings/ }).click();
  const limit = builder.getByLabel(/Höchstens so viele Antworten|At most this many answers/);
  await limit.fill("500");
  await expect.poll(async () => (await (await page.request.get(`/api/pages/${pageId}`)).json()).form.config.survey.limit).toBe(500);
  expect(await properties()).toBe(before);
  await limit.fill("");
  await builder.getByRole("tab", { name: /Fragen|Questions/ }).click();
  await builder.getByLabel(/^(Frage|Question)$/).fill("Wie gefällt dir das Design?");
  // Saved by itself shortly after typing; the indicator stays calm.
  await expect(status).toHaveClass(/is-pending|is-saving/);
  await expect(status).toHaveText(/Automatisch gespeichert|Saved automatically/);
  await expect(status).toHaveClass(/is-saved/, { timeout: 10_000 });
  // An empty question is not saved and says why.
  await builder.getByLabel(/^(Frage|Question)$/).fill("");
  await expect(status).toHaveClass(/is-paused/);
  await expect(status).toContainText(/keinen Text|no text/);
  await builder.getByLabel(/^(Frage|Question)$/).fill("Wie gefällt dir das Design?");
  await expect(status).toHaveClass(/is-saved/, { timeout: 10_000 });
  // A deleted question is back at its place with "Rückgängig".
  const outline = builder.locator(".survey-outline li");
  const order = await outline.allTextContents();
  await builder.getByRole("button", { name: /^(Wie gefällt dir das Design\? löschen|Delete Wie gefällt dir das Design\?)$/ }).click();
  await expect(outline).toHaveCount(order.length - 1);
  await page.locator(".toast").getByRole("button", { name: /^(Rückgängig|Undo)$/ }).click();
  await expect(outline).toHaveText(order);
  await expect(status).toHaveClass(/is-saved/, { timeout: 10_000 });
  // The tabs with the arrow keys (#2024).
  await builder.getByRole("tab", { name: /Fragen|Questions/ }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(builder.getByRole("tab").nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(builder.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", (await builder.getByRole("tab").nth(1).getAttribute("id"))!);
  await builder.getByRole("tab", { name: /Teilen|Share/ }).click();
  await builder.getByLabel(/Umfrage ist geöffnet|Survey is open/).check();
  await builder.getByLabel(/Öffentlich|Public/).check();
  await builder.getByLabel(/Anonym|Anonymous/).check();
  const link = builder.getByLabel(/Link zur Umfrage|Survey link/);
  await expect(link).toHaveValue(/\/forms\//);
  const url = await link.inputValue();

  // Someone without an account answers.
  const visitor = await browser.newContext({ locale: "de-DE", ...(info.project.name === "mobile" ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}) });
  const guest = await visitor.newPage();
  guest.on("pageerror", (e) => errors.push(e.message));
  await guest.goto(url);
  await guest.getByRole("button", { name: /Los geht/ }).click();
  const send = guest.getByRole("button", { name: "Absenden" });
  await send.click();
  await expect(guest.getByRole("alert").first()).toBeVisible();
  await guest.getByRole("radio", { name: /: 3$/ }).click();
  // A low score asks why.
  await guest.getByRole("textbox", { name: /besser machen/ }).fill("Mehr Vorlagen");
  await guest.getByText("Datenbanken", { exact: true }).click();
  await guest.getByRole("radio", { name: "3 von 5 Sternen" }).click();
  await guest.keyboard.press("ArrowRight");
  await expect(guest.getByRole("radio", { name: "4 von 5 Sternen" })).toHaveAttribute("aria-checked", "true");
  await send.click();
  await expect(guest.getByRole("heading", { name: "Danke für deine Antwort!" })).toBeFocused();
  await visitor.close();

  // Results in the builder.
  await page.reload();
  await page.getByRole("button", { name: /Umfrage bearbeiten|Edit survey/ }).click();
  await builder.getByRole("tab", { name: /Ergebnisse|Results/ }).click();
  const results = builder.locator(".survey-results");
  await expect(results.locator(".result-summary strong")).toHaveText("1");
  await expect(results).toContainText("-100");
  await expect(results).toContainText("Mehr Vorlagen");
  // The question typed before is there after reopening (autosave).
  await builder.getByRole("tab", { name: /Fragen|Questions/ }).click();
  await expect(builder.locator(".survey-outline")).toContainText("Wie gefällt dir das Design?");

  // #1740: back to an ordinary form, with its questions; the survey's own
  // settings are there again when it is turned into one once more.
  await builder.getByRole("tab", { name: /Einstellungen|Settings/ }).click();
  await builder.getByRole("button", { name: /^(Wieder als Formular|Turn back into a form)$/ }).click();
  await expect(builder).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^(Formular gestalten|Design form)$/ })).toBeVisible();
  await expect(page.locator(".form-preview")).toContainText("Wie gefällt dir das Design?");
  await page.reload();
  await page.getByRole("button", { name: /^(Als Umfrage gestalten|Turn into a survey)$/ }).click();
  await expect(builder.locator(".survey-outline")).toContainText("Wie gefällt dir das Design?");
  await builder.getByRole("tab", { name: /Einstellungen|Settings/ }).click();
  await expect(builder.getByLabel(/^(Begrüßungsseite zeigen|Show a welcome page)$/)).toBeChecked();
  // It is a survey right away, without any further change.
  await expect(builder.getByRole("button", { name: /^(Wieder als Formular|Turn back into a form)$/ })).toBeEnabled();
  await page.reload();
  await expect(page.getByRole("button", { name: /Umfrage bearbeiten|Edit survey/ })).toBeVisible();
  expect(errors).toEqual([]);
});
