import { parsedJson } from "../../modules/shared/json-value";
import { z } from "zod";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

test.use({ screenshot: "off" });

async function makePublicDateForm(page: Page, name: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { id: pageId } = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: name,
    kind: "database",
  });
  const read = async () => (await page.request.get(`/api/pages/${pageId}`)).json();
  const { database } = await read();
  await command({
    action: "database.update",
    pageId,
    version: database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "due", name: "Due", type: "date", noTime: true },
      { id: "note", name: "Note", type: "text" },
      { id: "topic", name: "Topic", type: "select", options: ["Praise", "Feedback"] },
      { id: "score", name: "Score", type: "number" },
    ],
    views: [{ id: "table", name: "Table", type: "table", filters: [], sorts: [] }],
  });
  await command({
    action: "form.update",
    pageId,
    enabled: true,
    internal: false,
    anonymous: true,
    config: { requiredFields: ["title"], questionStyles: { note: "long" } },
  });
  return { origin, pageId, token: z.string().parse((await read()).form.token), read, command };
}

async function holdScripts(context: BrowserContext, page: Page) {
  let release!: () => void;
  let sawScript!: () => void;
  const scriptsReleased = new Promise<void>((resolve) => (release = resolve));
  const firstScript = new Promise<void>((resolve) => (sawScript = resolve));
  let blocked = 0;
  await page.route("**/*", async (route) => {
    // The language's catalogue (en-US) stands in the head and blocks the parser
    // by design; only the app's own scripts are held back.
    const request = route.request();
    if (request.resourceType() !== "script" || new URL(request.url()).pathname.startsWith("/i18n/")) return route.continue();
    blocked++;
    sawScript();
    await scriptsReleased;
    await Promise.allSettled([route.continue()]);
  });
  return {
    firstScript,
    release,
    blockedScripts: () => blocked,
    close: async () => {
      release();
      await Promise.allSettled([page.unroute("**/*")]);
      await Promise.allSettled([context.close()]);
    },
  };
}

async function enterAnswers(form: Page, name: string, note: string, topic: string, score: string) {
  await form.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await form.getByLabel("Due", { exact: true }).fill("2026-09-07");
  await form.getByLabel("Note", { exact: true }).fill(note);
  await form.getByLabel("Topic", { exact: true }).selectOption({ label: topic });
  await form.getByLabel("Score", { exact: true }).fill(score);
}

async function expectGuardedForm(form: Page) {
  const name = form.getByRole("textbox", { name: "Name", exact: true });
  const submit = form.getByRole("button", { name: /^(send answer|antwort senden)$/i });
  await expect(name).toBeVisible();
  await expect(name).toBeDisabled();
  for (const label of ["Due", "Note", "Topic", "Score"]) {
    await expect(form.getByLabel(label, { exact: true })).toBeDisabled();
  }
  await expect(submit).toBeDisabled();
  return { name, submit };
}

test("a public form blocks editing until hydration and saves all answers after it", async ({ page, browser }) => {
  const fixture = await makePublicDateForm(page, `Hydration name ${Date.now()}`);
  const visitor = await browser.newContext({ locale: "en-US", timezoneId: "UTC" });
  const form = await visitor.newPage();
  const gate = await holdScripts(visitor, form);
  try {
    await form.goto(`${fixture.origin}/forms/${fixture.token}`, { waitUntil: "commit" });
    await gate.firstScript;

    const { name, submit } = await expectGuardedForm(form);
    expect(gate.blockedScripts()).toBeGreaterThan(0);

    const challenge = form.waitForResponse((response) =>
      response.url().endsWith(`/api/forms/${fixture.token}/challenge`) && response.status() === 200,
    );
    gate.release();
    await challenge;

    const note = "Note entered after hydration guard";
    await enterAnswers(form, "Entered after hydration", note, "Feedback", "8");
    await expect(name).toHaveValue("Entered after hydration");
    await expect(form.getByLabel("Due", { exact: true })).toHaveValue("2026-09-07");
    await expect(form.getByLabel("Note", { exact: true })).toHaveValue(note);
    await expect(form.getByLabel("Topic", { exact: true })).toHaveValue("Feedback");
    await expect(form.getByLabel("Score", { exact: true })).toHaveValue("8");
    const submission = form.waitForResponse((response) =>
      response.url().endsWith(`/api/forms/${fixture.token}`) && response.request().method() === "POST",
    );
    await submit.click();
    expect((await submission).ok()).toBe(true);
    await expect(form.getByRole("heading", { name: /^(thank you|vielen dank)!?$/i })).toBeVisible();

    const rows = z.array(z.looseObject({ cells: z.record(z.string(), parsedJson.optional()) })).parse((await fixture.read()).rows);
    expect(rows.map((row) => row.cells)).toContainEqual({
      title: "Entered after hydration",
      due: "2026-09-07",
      note,
      topic: "Feedback",
      score: 8,
    });
  } finally {
    await gate.close();
    await Promise.allSettled([fixture.command({ action: "page.delete", pageId: fixture.pageId })]);
  }
});

test("an early public date-form submit saves every entered field instead of reloading an empty form", async ({ page, browser }) => {
  const fixture = await makePublicDateForm(page, `Early date submit ${Date.now()}`);
  const visitor = await browser.newContext({ locale: "en-US", timezoneId: "UTC" });
  const form = await visitor.newPage();
  const gate = await holdScripts(visitor, form);
  try {
    await form.goto(`${fixture.origin}/forms/${fixture.token}`, { waitUntil: "commit" });
    await gate.firstScript;

    const { submit } = await expectGuardedForm(form);
    expect(gate.blockedScripts()).toBeGreaterThan(0);

    // Native requestSubmit bypasses the disabled button. It must not reload the page.
    const navigation: string[] = [];
    form.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === form.mainFrame()) navigation.push(request.url());
    });
    const nativeForm = form.locator("form").filter({ has: submit });
    await expect(nativeForm).toHaveAttribute("method", "dialog");
    await nativeForm.evaluate((element: HTMLFormElement) => element.requestSubmit());
    const challenge = form.waitForResponse((response) =>
      response.url().endsWith(`/api/forms/${fixture.token}/challenge`) && response.status() === 200,
    );
    gate.release();
    await challenge;
    expect(navigation).toEqual([]);
    await enterAnswers(form, "Early date answer", "Early note", "Praise", "5");
    const post = form.waitForResponse((response) =>
      response.url().endsWith(`/api/forms/${fixture.token}`) && response.request().method() === "POST",
    );
    await submit.click();
    expect((await post).ok()).toBe(true);

    const rows = z.array(z.looseObject({ cells: z.record(z.string(), parsedJson.optional()) })).parse((await fixture.read()).rows);
    expect(rows.map((row) => row.cells)).toContainEqual({
      title: "Early date answer",
      due: "2026-09-07",
      note: "Early note",
      topic: "Praise",
      score: 5,
    });
  } finally {
    await gate.close();
    await Promise.allSettled([fixture.command({ action: "page.delete", pageId: fixture.pageId })]);
  }
});
