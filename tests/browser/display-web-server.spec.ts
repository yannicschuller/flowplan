// The display in a browser (#1474) with the real server: paired with the
// code it shows, its token a cookie the page never sees, changes arriving
// over the event stream, and its end. The page's own behaviour, with
// answers of its own: display-web.spec.ts.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { z } from "zod";

const idRow = z.object({ id: z.string() });

const origin = () => process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const db = () => {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  return d;
};
const setDisplays = (on: boolean) => {
  const d = db();
  d.prepare("INSERT INTO instance_settings(key,value) VALUES('displays',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(on));
  d.close();
};
const roomName = `Elbe ${randomBytes(3).toString("hex")}`;
test.afterEach(() => {
  setDisplays(false);
  const d = db();
  d.prepare("DELETE FROM rooms WHERE name=?").run(roomName);
  d.close();
});

test("pairs, shows what is assigned, follows changes at once, and ends", async ({ browser, playwright }) => {
  setDisplays(true);
  const d = db();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `display-web:${uid}`, "Dana Display", `${uid}@example.test`, Date.now());
  d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
  const workspaceId = idRow.parse(d.prepare("SELECT id FROM workspaces LIMIT 1").get()).id;
  // Whose rights the content is read with: a member.
  d.prepare("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')").run(workspaceId, uid);
  d.close();
  const admin = await playwright.request.newContext({ baseURL: origin(), extraHTTPHeaders: { cookie: `flowplan_session=${token}`, origin: origin() } });
  const act = async (data: NonNullable<Parameters<typeof admin.post>[1]>["data"]) => {
    const response = await admin.post("/api/admin/displays", { data });
    expect(response.ok(), await response.text()).toBe(true);
    return await response.json();
  };

  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: "en-GB" });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => /Content Security Policy/.test(message.text()) && errors.push(message.text()));
  const name = `Foyer ${uid.slice(0, 6)}`;
  await page.goto("/display");
  // The scene that stands, not one that is still fading out.
  const scene = page.locator(".scene:last-child");
  const shown = page.locator(".code-text");
  await expect(shown).toHaveText(/^\w{4} \w{4}$/);
  const code = (await shown.textContent())!.replace(" ", "");
  await act({ action: "pair", code, name, kind: "wall", workspaceId, roomId: null, zone: "Europe/Berlin" });
  // Paired: the brand and the clock, until something is assigned.
  await expect(page.locator(".big-clock")).toBeVisible({ timeout: 15_000 });
  const cookie = (await context.cookies(`${origin()}/api/display/state`)).find((c) => c.name === "flowplan-display")!;
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Strict", path: "/api/display" });
  expect(await page.evaluate(() => document.cookie + JSON.stringify(localStorage))).not.toContain("fpt_");

  const e = db();
  const id = idRow.parse(e.prepare("SELECT id FROM displays WHERE name=?").get(name)).id;
  e.close();
  // Over the event stream: well before the next poll.
  await act({ action: "content", id, rotateSeconds: 30, schedule: { power: [], slots: [] }, items: [{ type: "welcome", config: { headline: "Welcome to the house", guests: ["Ms. Novak, ACME"], text: "Coffee is **left**." }, seconds: null, slot: "" }] });
  await expect(scene.getByText("Ms. Novak, ACME")).toBeVisible({ timeout: 15_000 });
  await expect(scene.getByText("left", { exact: true })).toHaveClass("b");
  await act({ action: "identify", id });
  await expect(page.locator(".identify")).toHaveText(name);
  await act({ action: "message", id, text: "Fire drill at 11", level: "urgent", minutes: 5 });
  await expect(page.getByRole("alert")).toHaveText("Fire drill at 11");
  await act({ action: "message.clear", id });
  await expect(scene.getByText("Ms. Novak, ACME")).toBeVisible();
  await page.reload();
  await expect(scene.getByText("Ms. Novak, ACME")).toBeVisible();

  // A real room (modules/rooms/): booked, seen by the server, ended.
  const added = await admin.post("/api/rooms/admin", { data: { action: "create", room: { name: roomName, capacity: 4, timeZone: "UTC", guestQr: [{ title: "Guest Wi-Fi", text: "", qr: "WIFI:T:WPA;S:Guests;P:example;;" }] } } });
  expect(added.ok(), await added.text()).toBe(true);
  const roomId = z.object({ rooms: z.array(z.object({ id: z.string(), name: z.string() })) }).parse(await added.json()).rooms.find((r) => r.name === roomName)!.id;
  await act({ action: "save", id, name, kind: "room", roomId, appearance: "auto", lang: null, zone: "UTC" });
  const room = page.locator(".scene:last-child .room");
  // Free: the playlist goes on until somebody touches the screen.
  await expect.poll(async () => (await (await context.request.get(`${origin()}/api/display/state`)).json()).room?.name).toBe(roomName);
  await page.waitForTimeout(2000);
  await page.mouse.click(5, 5);
  await expect(room.locator(".room-name")).toHaveText(roomName, { timeout: 15_000 });
  await expect(room.locator(".code-card svg")).toBeVisible();
  const status = async () => (await (await context.request.get(`${origin()}/api/display/state`)).json()).room;
  expect((await status()).status).toBe("free");
  await room.locator('[data-key^="book"]').first().click();
  await expect(room.locator('[data-key="end"]')).toBeVisible();
  expect((await status()).status).toBe("busy");
  await room.locator('[data-key="end"]').click();
  await room.locator('[data-key="end"].danger').click();
  await expect(room.locator('[data-key^="book"]').first()).toBeVisible();
  expect((await status()).status).toBe("free");

  // Removed: a code again, nothing of the old content.
  await act({ action: "remove", id });
  await expect(shown).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("Ms. Novak, ACME")).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
  await admin.dispose();
});
