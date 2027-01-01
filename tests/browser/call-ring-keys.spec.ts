import { test, expect, type Browser, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { menuLevel } from "./page-top-bar";

// #2099: an incoming call is accepted with Ctrl + Alt + Shift + A (⌥ ⇧ ⌘ A)
// and declined with D, wherever the focus is, also while writing, and only
// while it rings. The card names the keys where a keyboard is; they are
// changed and switched off in the overview like the others. The ring is the
// live signal's event (components/use-workspace-signals.ts); the call itself
// starts for real, with the browser's fake microphone and camera.
test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// An account of its own with calls switched on and two pages.
async function signedIn(browser: Browser, phone: boolean) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `call-ring-keys:${uid}`, "Rita Ruf", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3_600_000);
  db.close();
  const context = await browser.newContext({
    locale: "de-DE",
    ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 860 } }),
    permissions: ["microphone", "camera"],
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  await page.goto(`${origin}/#home`);
  await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 60_000 });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const answer = await page.request.post("/api/command", { headers: { origin }, data });
    expect(answer.ok(), await answer.text()).toBe(true);
    return await answer.json();
  };
  const modules = (change: Record<string, string[]>) => command({ action: "workspace.modules", workspaceId: boot.workspace.id, ...change });
  await modules({ turnOn: ["calls"] });
  const create = async (title: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" })).id as string;
  return { context, page, modules, note: await create("Notiz"), meeting: await create("Besprechung") };
}
// Loaded anew: about:blank in between, or only the address would change.
async function open(page: Page, pageId: string) {
  await page.goto("about:blank");
  await page.goto(`${origin}/#page=${pageId}`);
  await expect(page.locator(".page-top-actions")).toBeVisible({ timeout: 30_000 });
}
const ring = (page: Page, pageId: string) =>
  page.evaluate(
    (context) => void window.dispatchEvent(new CustomEvent("flowplan:call-ring", { detail: { call: crypto.randomUUID(), context, by: "Kim", at: Date.now(), quiet: true } })),
    `page:${pageId}`,
  );
const place = (page: Page) => page.evaluate(() => location.hash);

// In the call, then out of it. Waits for the server both times: a page left
// while it still joins counts as another device in the call for a while, and
// the next answer would ask how to join.
async function hangUp(page: Page) {
  const call = page.locator(".side-panel-call");
  await expect(call.locator(".call-tile")).toHaveCount(1, { timeout: 30_000 });
  const left = page.waitForResponse((r) => r.url().endsWith("/leave") && r.request().method() === "POST");
  await call.getByRole("button", { name: "Auflegen" }).click();
  await left;
}

test("an incoming call is accepted and declined with keys, also while writing", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "Keys of a hardware keyboard.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(180_000);
  const { context, page, modules, note, meeting } = await signedIn(browser, false);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await open(page, note);
    const card = page.locator(".call-ring");
    const editor = page.getByLabel("Dokumentinhalt", { exact: true });
    await editor.click();
    await page.keyboard.type("Hallo");

    // Nothing rings: the keys do nothing at all.
    await page.keyboard.press("Control+Alt+Shift+A");
    await page.keyboard.press("Control+Alt+Shift+D");
    await expect(editor).toHaveText("Hallo");
    await expect(editor).toBeFocused();
    expect(await place(page)).toContain(note);

    // The card names the keys, beside the buttons' names and not in them.
    await ring(page, meeting);
    await expect(card).toBeVisible();
    const accept = card.getByRole("button", { name: "Annehmen", exact: true }),
      decline = card.getByRole("button", { name: "Ablehnen", exact: true });
    await expect(accept.locator("kbd")).toHaveText("Ctrl + Alt + Shift + A");
    await expect(decline.locator("kbd")).toHaveText("Ctrl + Alt + Shift + D");
    await expect(accept).toHaveAttribute("aria-keyshortcuts", "Control+Alt+Shift+A");
    // Who calls has a line of its own, both buttons stand side by side in the card.
    const [box, text, left, right] = await Promise.all([card, card.locator(".call-ring-text"), decline, accept].map(async (part) => (await part.boundingBox())!));
    expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(1);
    expect(text.y + text.height).toBeLessThanOrEqual(left.y + 1);
    expect(left.x).toBeGreaterThanOrEqual(box.x);
    expect(right.x + right.width).toBeLessThanOrEqual(box.x + box.width);

    // Declined from the editor: the caret stays where it was.
    await page.keyboard.press("Control+Alt+Shift+D");
    await expect(card).toHaveCount(0);
    await expect(page.locator(".sr-only", { hasText: "Anruf abgelehnt." })).toHaveCount(1);
    await page.keyboard.type(" Welt");
    await expect(editor).toHaveText("Hallo Welt");
    expect(await place(page)).toContain(note);

    // Accepted from the editor: the call's page opens with the call beside it.
    await ring(page, meeting);
    await expect(card).toBeVisible();
    await page.keyboard.press("Control+Alt+Shift+A");
    await expect(card).toHaveCount(0);
    await expect.poll(() => place(page)).toContain(meeting);
    await hangUp(page);

    // Changed and switched off in the overview, while it rings: what is
    // pressed for a new combination is recorded and answers nothing.
    await open(page, note);
    await page.keyboard.press("ControlOrMeta+/");
    const dialog = page.getByRole("dialog", { name: "Tastenkürzel" });
    await dialog.getByRole("searchbox", { name: "Tastenkürzel durchsuchen" }).fill("eingehenden anruf");
    await expect(dialog.locator(".shortcut-row")).toHaveCount(2);
    await dialog.getByRole("button", { name: "Eingehenden Anruf ablehnen: Kombination entfernen" }).click();
    await expect(dialog.locator('[data-action="callDecline"] kbd')).toHaveCount(0);
    await ring(page, meeting);
    await expect(card).toBeVisible();
    await dialog.getByRole("button", { name: "Eingehenden Anruf annehmen: Kombination ändern" }).click();
    await page.keyboard.press("Control+Alt+Shift+J");
    await expect(dialog.locator('[data-action="callAccept"] kbd')).toHaveText("Ctrl + Alt + Shift + J");
    await expect(card.locator("kbd")).toHaveText(["Ctrl + Alt + Shift + J"]);
    // Neither the keys from before nor the focus in the dialog matter.
    await page.keyboard.press("Control+Alt+Shift+D");
    await page.keyboard.press("Control+Alt+Shift+A");
    await expect(card).toBeVisible();
    expect(await place(page)).toContain(note);
    await page.keyboard.press("Control+Alt+Shift+J");
    await expect(card).toHaveCount(0);
    await expect.poll(() => place(page)).toContain(meeting);
    // The overview stays open over the call until it is closed.
    await dialog.getByRole("button", { name: "Schließen" }).click();
    await hangUp(page);

    // The ring may also start while a new combination is being recorded: the
    // key that is pressed then belongs to the recorder alone.
    await open(page, note);
    await page.keyboard.press("ControlOrMeta+/");
    await dialog.getByRole("searchbox", { name: "Tastenkürzel durchsuchen" }).fill("eingehenden anruf");
    await dialog.getByRole("button", { name: "Eingehenden Anruf ablehnen: Kombination ändern" }).click();
    await ring(page, meeting);
    await expect(card).toBeVisible();
    await page.keyboard.press("Control+Alt+Shift+J");
    await expect(card).toBeVisible();
    expect(await place(page)).toContain(note);

    // In the own full-screen presentation the card is only heard. Answered
    // there, the slides make room for the call.
    await open(page, note);
    await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
    await menuLevel(page);
    await page.getByRole("menuitem", { name: "Präsentieren" }).click();
    await expect(page.locator(".presentation")).toBeVisible();
    await ring(page, meeting);
    await expect(card).toBeAttached();
    await page.keyboard.press("Control+Alt+Shift+J");
    await expect(page.locator(".presentation")).toHaveCount(0);
    await hangUp(page);
    expect(await place(page)).toContain(meeting);

    // Calls switched off in the workspace: nothing rings, the keys are idle.
    await modules({ turnOff: ["calls"] });
    await open(page, note);
    await ring(page, meeting);
    await page.keyboard.press("Control+Alt+Shift+J");
    await expect(editor).toBeVisible();
    await expect(card).toHaveCount(0);
    expect(await place(page)).toContain(note);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("on a phone the card of an incoming call names no keys", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile", "The phone's card.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(120_000);
  const { context, page, note, meeting } = await signedIn(browser, true);
  try {
    await open(page, note);
    await ring(page, meeting);
    const card = page.locator(".call-ring");
    await expect(card.getByRole("button", { name: "Ablehnen", exact: true })).toBeVisible();
    await expect(card.locator("kbd")).toHaveCount(0);
    await card.getByRole("button", { name: "Annehmen", exact: true }).tap();
    await expect(card).toHaveCount(0);
    await expect.poll(() => place(page)).toContain(meeting);
  } finally {
    await context.close();
  }
});
