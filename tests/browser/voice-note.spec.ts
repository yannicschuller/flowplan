import { test, expect, type Locator, type Page } from "@playwright/test";

// Chromium's fake microphone. These launch options replace the config's, so
// they keep its choice of browser (PLAYWRIGHT_CHROMIUM_EXECUTABLE).
test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
  permissions: ["microphone"],
});

test("a voice note is recorded and inserted as audio", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Same recorder on mobile.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const pageId = (
    await (
      await page.request.post("/api/command", {
        headers: { origin },
        data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Sprachnotiz ${Date.now()}`, kind: "document" },
      })
    ).json()
  ).id;
  await page.goto(`/#page=${pageId}`);
  await page.getByLabel("Dokumentinhalt", { exact: true }).click();
  await page.keyboard.type("/sprachnotiz");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Sprachnotiz" });
  await dialog.getByRole("button", { name: "Aufnahme starten" }).click();
  // The phase is said, the running clock is not (#2025).
  const said = (text: string) => dialog.locator('.sr-only[aria-live="polite"]', { hasText: text });
  await expect(said("Aufnahme läuft")).toHaveCount(1);
  await expect(dialog.getByRole("timer")).toHaveText("00:02", { timeout: 5000 });
  await expect(dialog.locator("[aria-live] .voice-time, .voice-time[aria-live]")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Aufnahme beenden" }).click();
  await expect(said("Aufnahme beendet")).toHaveCount(1);
  await expect(dialog.getByLabel("Aufnahme anhören")).toBeVisible();
  // Without WHISPER_URL there is no transcription, only the audio.
  await expect(dialog).toContainText("nicht eingerichtet");
  await dialog.getByRole("button", { name: "Einfügen" }).click();
  await expect(page.getByLabel("Dokumentinhalt", { exact: true }).locator("audio")).toBeVisible();
  expect(errors).toEqual([]);
});

// The recorder used to close before the upload: a failed one took the
// recording with it.
test("a recording whose upload fails is still there to try again", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Same recorder on mobile.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id: pageId } = await (
    await page.request.post("/api/command", {
      headers: { origin },
      data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Sprachnotiz behalten ${Date.now()}`, kind: "document" },
    })
  ).json();
  await page.goto(`/#page=${pageId}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await page.keyboard.type("/sprachnotiz");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Sprachnotiz" });
  await dialog.getByRole("button", { name: "Aufnahme starten" }).click();
  await expect(dialog.locator(".voice-time")).toHaveText("00:01", { timeout: 5000 });
  await dialog.getByRole("button", { name: "Aufnahme beenden" }).click();
  await page.route("**/api/upload", (route) => route.fulfill({ status: 507, json: { error: "Der Speicher ist voll." } }));
  await dialog.getByRole("button", { name: "Einfügen" }).click();
  await expect(page.getByText("Der Speicher ist voll.").first()).toBeVisible();
  await expect(dialog.getByLabel("Aufnahme anhören")).toBeVisible();
  await expect(editor.locator("audio")).toHaveCount(0);
  await page.unroute("**/api/upload");
  await dialog.getByRole("button", { name: "Einfügen" }).click();
  await expect(editor.locator("audio")).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

// #759: closing the dialog mid-recording discards the recording – the
// recorder's late onstop must not bring it back when the dialog reopens.
test("closing the dialog mid-recording discards the recording", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Same recorder on mobile.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const pageId = (
    await (
      await page.request.post("/api/command", {
        headers: { origin },
        data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Sprachnotiz verwerfen ${Date.now()}`, kind: "document" },
      })
    ).json()
  ).id;
  await page.goto(`/#page=${pageId}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await page.keyboard.type("/sprachnotiz");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Sprachnotiz" });
  await dialog.getByRole("button", { name: "Aufnahme starten" }).click();
  await expect(dialog.getByRole("button", { name: "Aufnahme beenden" })).toBeVisible();
  await page.waitForTimeout(1500);
  // Asked first: a second Escape keeps the recording.
  const question = page.getByRole("alertdialog", { name: "Aufnahme verwerfen?" });
  await page.keyboard.press("Escape");
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(dialog.locator(".voice-time")).toBeVisible();
  await page.keyboard.press("Escape");
  await question.getByRole("button", { name: "Verwerfen" }).click();
  await expect(dialog).toBeHidden();
  // Give the recorder's asynchronous onstop time to fire.
  await page.waitForTimeout(500);
  await editor.click();
  await page.keyboard.type("/sprachnotiz");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: "Aufnahme starten" })).toBeVisible();
  await expect(dialog.getByLabel("Aufnahme anhören")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Einfügen" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

// A new page of a server that turns speech into text, opened by the app itself.
async function pageWithSpeech(page: Page, title: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await (
    await page.request.post("/api/command", {
      headers: { origin },
      data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${Date.now()}`, kind: "document" },
    })
  ).json();
  await page.route("**/api/bootstrap?*", async (route) => {
    const headers = { ...route.request().headers() };
    delete headers["if-none-match"];
    const response = await route.fetch({ headers });
    const json = await response.json();
    await route.fulfill({ response, json: { ...json, instance: { ...json.instance, transcription: true } } });
  });
  await page.route("**/api/transcribe/quota", (route) => route.fulfill({ json: { enabled: true, limitSeconds: null, leftSeconds: null, usedSeconds: 0 } }));
  // The page as rendered on the server does not know about it: loaded again,
  // once the app answers (Next.js undoes a hash changed before that).
  await page.goto("/#home");
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __flowplanWorkspaceRenders?: number }).__flowplanWorkspaceRenders ?? -1), { timeout: 30_000 })
    .toBeGreaterThan(0);
  await Promise.all([page.waitForResponse((r) => r.url().includes("/api/bootstrap?")), page.evaluate(() => window.dispatchEvent(new Event("flowplan:pages-changed")))]);
  await page.evaluate((to) => (location.hash = `page=${to}`), id);
  return page.getByLabel("Dokumentinhalt", { exact: true });
}
async function insertVoiceNote(page: Page, editor: Locator) {
  await editor.click();
  await page.keyboard.type("/sprachnotiz");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Sprachnotiz" });
  await dialog.getByRole("button", { name: "Aufnahme starten" }).click();
  await expect(dialog.getByRole("timer")).toHaveText("00:02", { timeout: 5000 });
  await dialog.getByRole("button", { name: "Aufnahme beenden" }).click();
  await dialog.getByRole("button", { name: "Einfügen" }).click();
  await expect(editor.locator("audio")).toBeVisible();
}
const SAID = { text: "Milch und Brot kaufen.", segments: [{ start: 0, end: 2, text: "Milch und Brot kaufen." }], speakers: false };

// Turning a voice note into text takes a while: a placeholder below the
// recording says so, one writes on, and the words go below the recording.
test("the text of a voice note arrives below the recording, not where one writes", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Same recorder on mobile.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let arrive = () => {};
  const ready = new Promise<void>((resolve) => (arrive = resolve));
  await page.route("**/api/transcribe", async (route) => {
    await ready;
    await route.fulfill({ json: SAID });
  });
  const editor = await pageWithSpeech(page, "Sprachnotiz Text");
  await insertVoiceNote(page, editor);
  const placeholder = editor.locator(".upload-placeholder");
  await expect(placeholder.getByRole("progressbar", { name: "Sprachnotiz wird in Text umgewandelt …" })).toBeVisible();
  await expect(placeholder.getByRole("button", { name: "Umwandlung der Sprachnotiz in Text abbrechen" })).toBeVisible();
  // On with the page below it.
  await editor.locator(":scope > p").last().click();
  await page.keyboard.type("Und danach");
  arrive();
  await expect(editor.locator("details, [data-type='details']").first()).toContainText("Transkript");
  await expect(placeholder).toHaveCount(0);
  await page.keyboard.type(" weiter");
  await expect(editor.locator(":scope > p").last()).toHaveText("Und danach weiter");
  expect(errors).toEqual([]);
});

// It did not work: the line below the recording says why and tries again.
test("a voice note that was not turned into text can be tried again", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Same recorder on mobile.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let works = false;
  await page.route("**/api/transcribe", (route) =>
    works ? route.fulfill({ json: SAID }) : route.fulfill({ status: 503, json: { error: "Der Transkriptionsdienst ist gerade ausgelastet. Bitte versuche es später noch einmal." } }),
  );
  const editor = await pageWithSpeech(page, "Sprachnotiz Fehler");
  await insertVoiceNote(page, editor);
  const placeholder = editor.locator(".upload-placeholder");
  const again = placeholder.getByRole("button", { name: "Erneut versuchen" });
  await expect(again).toBeVisible();
  await expect(placeholder).toContainText("Die Sprachnotiz wurde nicht in Text umgewandelt.");
  await expect(placeholder).toContainText("Der Transkriptionsdienst ist gerade ausgelastet. Bitte versuche es später noch einmal.");
  // One writes on meanwhile, and nothing of the line is part of the page.
  await editor.locator(":scope > p").last().click();
  await page.keyboard.type("Und danach");
  works = true;
  await again.click();
  await expect(editor.locator("details, [data-type='details']").first()).toContainText("Transkript");
  await expect(placeholder).toHaveCount(0);
  await expect(editor.locator("audio")).toBeVisible();
  await expect(editor.locator(":scope > p").last()).toHaveText("Und danach");
  expect(errors).toEqual([]);
});
