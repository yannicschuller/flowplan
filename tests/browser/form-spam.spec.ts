import { test, expect } from "@playwright/test";
import { formProof } from "./form-proof";

// Spam protection of anonymous forms (#847): the form page solves the
// proof-of-work in the background and the answer goes through; the honeypot
// stays out of sight, and an answer with it filled is dropped silently; a
// script that sends right after fetching its challenge is refused with the
// message; the owner sees the blocked answers and the limits in "Formular
// teilen".
test("anonymous forms: proof-of-work in the background, honeypot, minimum time and the owner's counter", async ({ page, browser }, info) => {
  test.setTimeout(Math.max(info.timeout, 90_000));
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Feedback ${info.project.name} ${Date.now()}`, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  const initial = await read();
  await command({ action: "database.update", pageId: db.id, version: initial.database.version, fields: [{ id: "title", name: "Name", type: "text" }, { id: "idea", name: "Idee", type: "text" }], views: initial.database.views });
  await command({ action: "form.update", pageId: db.id, enabled: true, internal: false, anonymous: true });
  const token = (await read()).form.token as string;

  // A visitor fills in the form; the challenge is fetched and solved while
  // they type, the answer carries the solution.
  const visitor = await browser.newContext(info.project.name === "mobile" ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {});
  const form = await visitor.newPage();
  form.on("pageerror", (e) => errors.push(e.message));
  const challenge = form.waitForResponse((r) => r.url().endsWith(`/api/forms/${token}/challenge`));
  await form.goto(`${origin}/forms/${token}`);
  expect((await challenge).ok()).toBe(true);
  // The honeypot: in the page, but off screen, hidden from assistive
  // technology, out of the tab order and without autofill.
  const trap = form.locator(".form-hp input");
  await expect(trap).toHaveCount(1);
  await expect(form.locator(".form-hp")).toHaveAttribute("aria-hidden", "true");
  await expect(trap).toHaveAttribute("tabindex", "-1");
  await expect(trap).toHaveAttribute("autocomplete", "off");
  const box = await trap.boundingBox();
  expect(box && box.x + box.width <= 0).toBe(true);
  await expect(form.getByRole("textbox", { name: /Website/ })).toHaveCount(0);
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Kim");
  await form.getByRole("textbox", { name: "Idee", exact: true }).fill("Dunkler Modus für Formulare");
  const sent = form.waitForRequest((r) => r.url().endsWith(`/api/forms/${token}`) && r.method() === "POST");
  await form.getByRole("button", { name: "Antwort senden", exact: true }).click();
  const body = (await sent).postDataJSON() as { proof?: { challenge: string; nonce: string }; honeypot?: string };
  expect(body.proof?.challenge).toBeTruthy();
  expect(body.proof?.nonce).toMatch(/^[0-9a-z]+$/);
  expect(body.honeypot).toBe("");
  await expect(form.getByRole("heading", { name: "Vielen Dank!" })).toBeVisible();
  expect((await read()).rows.map((r: { cells: { title: string } }) => r.cells.title)).toEqual(["Kim"]);

  // A bot that fills every field: thanked, nothing stored.
  const bot = await visitor.newPage();
  await bot.goto(`${origin}/forms/${token}`);
  await bot.getByRole("textbox", { name: "Name", exact: true }).fill("Bot");
  await bot.locator(".form-hp input").fill("https://spam.example");
  await bot.getByRole("button", { name: "Antwort senden", exact: true }).click();
  await expect(bot.getByRole("heading", { name: "Vielen Dank!" })).toBeVisible();
  expect((await read()).rows).toHaveLength(1);

  // A script sending right after it got its challenge: refused with the
  // message.
  const quick = await visitor.request.post(`${origin}/api/forms/${token}`, {
    headers: { origin },
    data: { cells: { title: "Schnell" }, proof: await formProof(visitor.request, origin, token, false) },
  });
  expect(quick.status()).toBe(429);
  expect((await quick.json()).error).toBe("Bitte warte einen Moment und sende noch einmal.");
  // Without a solution at all.
  const none = await visitor.request.post(`${origin}/api/forms/${token}`, { headers: { origin }, data: { cells: { title: "Ohne" } } });
  expect(none.status()).toBe(400);
  expect((await read()).rows).toHaveLength(1);
  await visitor.close();

  // The owner sees the blocked answers and the limits in "Formular teilen".
  await page.goto(`/#page=${db.id}`);
  const views = page.getByRole("group", { name: "Ansichten" });
  const tab = views.getByRole("button", { name: "Formular", exact: true });
  if (await tab.isVisible()) await tab.click();
  else {
    await views.getByRole("button", { name: /^Weitere Ansichten/ }).click();
    await page.getByRole("menuitem", { name: "Formular", exact: true }).click();
  }
  const spam = page.getByRole("group", { name: "Schutz vor Spam" });
  await expect(spam).toBeVisible();
  await expect(spam.getByText("Blockierte Antworten (7 Tage): 3")).toBeVisible();
  await expect(spam).toContainText("Sicherheitsprüfung nicht bestanden: 1");
  await expect(spam).toContainText("Verstecktes Feld: 1");
  await expect(spam).toContainText("Zu schnell: 1");
  const perSender = spam.getByRole("spinbutton", { name: "Antworten pro Person in 10 Minuten" });
  await expect(perSender).toHaveValue("5");
  await expect(spam.getByRole("spinbutton", { name: "Antworten pro Stunde insgesamt" })).toHaveValue("200");
  await perSender.fill("3");
  await perSender.press("Enter");
  await expect.poll(async () => (await read()).form.config.answerLimits.perSender).toBe(3);
  await expect(perSender).toHaveValue("3");
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: db.id });
});
