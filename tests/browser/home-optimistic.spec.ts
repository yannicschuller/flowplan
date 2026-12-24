import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// What the start page shows at once must not get lost or lie (#741): the
// notes widget saves text typed right before the view changes (no blur),
// and a tick in "Erste Schritte" that could not be saved goes back, with an
// error.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signIn(page: Page) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `home741:${uid}`, `Hanna Home ${uid.slice(0, 6)}`, `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  // The first visit makes the person's workspace.
  await page.goto("/#home");
  await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 30_000 });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  return { boot, command };
}

test("the notes widget keeps text typed right before navigating away", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await signIn(page);
  const doc = await command({ action: "page.create", spaceId: boot.spaces[0].id, title: `Ziel ${Date.now()}`, kind: "document" });
  await command({
    action: "home.save",
    scope: "workspace",
    layout: { ...boot.home.layout, widgets: [{ id: "notes", kind: "notes", size: "m", config: { text: "" } }] },
  });
  // Already on #home since the sign-in: load it again with the new layout.
  await page.reload();
  const pad = page.getByRole("textbox", { name: "Notizzettel" });
  await expect(pad).toBeVisible({ timeout: 30_000 });
  await pad.click();
  await page.keyboard.type("Rückruf Frau Meier");
  // Away at once – within the 700 ms of the debounce, without a blur first.
  await page.evaluate((id) => (location.hash = `page=${id}`), doc.id);
  await expect(pad).toHaveCount(0);
  await expect
    .poll(async () => JSON.stringify((await (await page.request.get("/api/bootstrap")).json()).home.layout), { timeout: 10_000 })
    .toContain("Rückruf Frau Meier");
  // Back on the start page the text is there.
  await page.evaluate(() => (location.hash = "home"));
  await expect(page.getByRole("textbox", { name: "Notizzettel" })).toHaveValue("Rückruf Frau Meier");
  expect(errors).toEqual([]);
});

test("notes and recent pages accept input only once Home has hydrated", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const { boot, command } = await signIn(page);
  await command({ action: "page.create", spaceId: boot.spaces[0].id, title: "Ziel", kind: "document" });
  await command({
    action: "home.save",
    scope: "workspace",
    layout: {
      ...boot.home.layout,
      widgets: [
        { id: "notes", kind: "notes", size: "m", config: { text: "Entwurf" } },
        { id: "cards", kind: "recent", size: "full", config: { style: "cards" } },
        { id: "list", kind: "recent", size: "full", config: { style: "list" } },
      ],
    },
  });
  let release!: () => void;
  const scripts = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "script") await scripts;
    await route.continue();
  });
  const pad = page.getByRole("textbox", { name: "Notizzettel" });
  const controls = [pad, page.locator(".recent-card").first(), page.locator(".visited-list button").first()];
  try {
    await page.reload({ waitUntil: "commit" });
    await expect(pad).toHaveValue("Entwurf");
    for (const control of controls) await expect(control).toBeDisabled();
  } finally {
    release();
  }
  for (const control of controls) await expect(control).toBeEnabled();
  await expect(pad).toHaveValue("Entwurf");
});

test("a getting-started tick that could not be saved goes back, with an error", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(info.project.name !== "desktop", "The list in the sidebar: once is enough.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command } = await signIn(page);
  await command({ action: "gettingStarted.start" });
  // Opened by hand: the list does not fold after the first step.
  await page.evaluate(() => localStorage.setItem("flowplan-getting-started-folded", "0"));
  await page.reload();
  const list = page.locator(".getting-started");
  await expect(list).toBeVisible({ timeout: 30_000 });
  const box = list.getByRole("checkbox", { name: "Die App installieren" });
  await expect(box).not.toBeChecked();
  // The server refuses the tick.
  await page.route("**/api/command", async (route) => {
    const body = z.looseObject({ action: z.string().optional() }).nullable().parse(route.request().postDataJSON());
    if (body?.action === "gettingStarted.mark") return route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"Interner Fehler"}' });
    return route.continue();
  });
  await box.click();
  await expect(page.locator(".toast-error")).toBeVisible({ timeout: 10_000 });
  await expect(box).not.toBeChecked();
  await expect(list.locator(".getting-started-count")).toHaveText(/^0 von \d+$/);
  // It works again once the server takes it.
  await page.unroute("**/api/command");
  await box.check();
  await expect(box).toBeChecked();
  await expect(list.locator(".getting-started-count")).toHaveText(/^1 von \d+$/);
  expect(errors).toEqual([]);
});
