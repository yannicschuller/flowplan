import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { switchOn } from "./workspace-modules";

// Calls without a media server (#952): two people open the same whiteboard,
// one starts a call, the other sees "Anruf läuft" and joins; their browsers
// connect peer to peer (Chromium's fake microphone and camera), the call's
// chat reaches the other side, leaving shows. These launch options replace
// the config's, so they keep its choice of browser.
test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
  permissions: ["microphone", "camera"],
});

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// The demo's workspace goes back to its features afterwards: the next specs
// of this worker share it (tests/browser/workspace-modules.ts).
let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});

// The device check before joining (components/calls/pre-join.tsx):
// "Direkt beitreten" – muted, camera off.
async function skipCheck(p: Page) {
  await p.locator(".side-panel-call").getByRole("button", { name: "Direkt beitreten" }).click({ timeout: 15_000 });
}

async function open(p: Page, pageId: string) {
  await p.goto("about:blank");
  await p.goto(`${origin}/#page=${pageId}`);
  await expect(p.locator(".page-top-actions")).toBeVisible({ timeout: 30_000 });
}

test("two people join a call on a whiteboard, connect and write in its chat", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "The same call screen on phones (a bottom sheet).");
  const dataDir = process.env.FLOWPLAN_DATA_DIR || "";
  if (!dataDir.startsWith("/tmp/")) throw new Error("The call spec writes a second account into the server's database: it needs a throwaway data directory under /tmp.");
  const errors: string[] = [];
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { data, headers: { origin } });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  // Calls are off until the workspace's owners switch them on.
  restore = await switchOn(page.request, boot.workspace.id, ["calls"]);
  const board = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Anruf ${randomUUID().slice(0, 8)}`, kind: "whiteboard" });

  // A colleague with a session of her own.
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  // An id after the demo's: hers is the side that gives way when both offer
  // at once, so the first side ignores her offer (mesh-transport.ts).
  const uid = `ffffffff${randomUUID().slice(8)}`,
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, "Anruf Kollegin", `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, uid, "editor");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600000);
  db.close();
  const context = await browser.newContext({
    viewport: page.viewportSize(),
    permissions: ["microphone", "camera"],
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  const other = await context.newPage();
  for (const p of [page, other]) p.on("pageerror", (e) => errors.push(e.message));

  try {
    await open(page, board.id);
    await page.getByRole("button", { name: "Anruf starten" }).click();
    await skipCheck(page);
    const panel = page.locator(".side-panel-call");
    await expect(panel.locator(".call-tile")).toHaveCount(1, { timeout: 15_000 });
    await panel.getByRole("button", { name: "Mikrofon an", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Stummschalten", exact: true })).toBeVisible();

    // Her event stream comes up late, as on a slow connection: the first
    // side's offer is sent before and reaches nobody. Both must connect all
    // the same (once they waited for each other for good).
    let late = false;
    await other.route("**/api/calls/stream?*", async (route) => {
      late = true;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    // Whoever opens the page sees the running call and joins it.
    await open(other, board.id);
    const join = other.getByRole("button", { name: "Anruf läuft – beitreten" });
    await expect(join).toBeVisible({ timeout: 15_000 });
    await join.click();
    await skipCheck(other);
    const otherPanel = other.locator(".side-panel-call");
    await expect(otherPanel.locator(".call-tile")).toHaveCount(2, { timeout: 15_000 });
    await expect(panel.locator(".call-tile")).toHaveCount(2, { timeout: 15_000 });
    await otherPanel.getByRole("button", { name: "Kamera an", exact: true }).click();

    // Peer to peer: the connection comes up, the other's microphone plays.
    // ("connecting" turns into "no connection" after a while: neither may stay.)
    for (const side of [otherPanel, panel]) await expect(side.locator(".call-badge.call-connecting, .call-badge.call-stalled")).toHaveCount(0, { timeout: 30_000 });
    await expect
      .poll(() => other.locator(".call-audio audio").evaluateAll((els) => els.map((el) => ((el as HTMLAudioElement).srcObject as MediaStream | null)?.getAudioTracks()[0]?.readyState ?? "none")), { timeout: 30_000 })
      .toEqual(["live"]);
    expect(late, "her event stream was held back").toBe(true);
    // Her camera shows as video on the first side.
    await expect(panel.locator(".call-tile.has-video video")).toHaveCount(1, { timeout: 30_000 });
    await expect(panel.locator(".call-tile.has-video")).toContainText("Anruf Kollegin");

    // The call's chat.
    await otherPanel.getByRole("tab", { name: /^Chat/ }).click();
    await otherPanel.getByRole("textbox", { name: "Nachricht an alle im Anruf" }).fill("Hallo aus dem Anruf");
    await other.keyboard.press("Enter");
    // The unread message on the "Chat" tab.
    await panel.getByRole("tab", { name: "Chat (1 neu)" }).click();
    await expect(panel.locator(".call-chat-list")).toContainText("Hallo aus dem Anruf");

    // The whiteboard and its facilitation tools stay beside the call.
    await expect(page.getByRole("button", { name: "Moderation", exact: true })).toBeVisible();

    // Leaving: the other side sees one person again.
    await otherPanel.getByRole("button", { name: "Auflegen" }).click();
    await expect(panel.locator(".call-tile")).toHaveCount(1, { timeout: 15_000 });
    await panel.getByRole("button", { name: "Auflegen" }).click();
    await expect(page.getByRole("button", { name: "Anruf starten" })).toBeVisible({ timeout: 15_000 });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

// A call in a direct conversation (#951 with #952): starting it rings the
// other person – a toast with "Annehmen" –, who joins from it; the call's
// chat goes into the conversation.
test("a call in a direct message rings the other person, who accepts", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "Once is enough.");
  const dataDir = process.env.FLOWPLAN_DATA_DIR || "";
  if (!dataDir.startsWith("/tmp/")) throw new Error("The call spec writes a second account into the server's database: it needs a throwaway data directory under /tmp.");
  const errors: string[] = [];
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { data, headers: { origin } });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  restore = await switchOn(page.request, boot.workspace.id, ["calls", "chat"]);
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  // A name of its own: a retry finds the earlier attempt's colleague in the sidebar too.
  const colleague = `Ruf Kollege ${uid.slice(0, 8)}`;
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, colleague,`${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, uid, "editor");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600000);
  db.close();
  const dm = await command({ action: "chat.dm.open", workspaceId: boot.workspace.id, userIds: [uid] });
  const context = await browser.newContext({
    viewport: page.viewportSize(),
    permissions: ["microphone", "camera"],
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  const other = await context.newPage();
  for (const p of [page, other]) p.on("pageerror", (e) => errors.push(e.message));
  try {
    await other.goto(`${origin}/#home`);
    await other.getByRole("tab", { name: /^Chat/ }).click(); // the sidebar's Chat tab (#1082)
    await expect(other.locator("[data-chat-nav]")).toBeVisible({ timeout: 60_000 });
    await page.goto(`${origin}/#home`);
    await page.getByRole("tab", { name: /^Chat/ }).click(); // the sidebar's Chat tab (#1082)
    await page.locator("[data-chat-nav]").getByRole("link", { name: new RegExp(`^${colleague}`) }).click();
    await page.getByRole("button", { name: "Anruf starten" }).click();
    await skipCheck(page);
    await expect(page.locator(".side-panel-call .call-tile")).toHaveCount(1, { timeout: 15_000 });

    // The ring: accepted from the toast, the conversation opens beside the call.
    const ring = other.getByRole("alert").filter({ hasText: "ruft dich an" });
    await expect(ring).toBeVisible({ timeout: 30_000 });
    // The card takes no focus by itself (someone may be writing).
    expect(await ring.evaluate((el) => el.contains(document.activeElement))).toBe(false);
    await ring.getByRole("button", { name: "Annehmen" }).click();
    await expect(other.locator(".side-panel-call .call-tile")).toHaveCount(2, { timeout: 15_000 });
    await expect(other.locator("[data-chat-message]").filter({ hasText: "hat einen Anruf gestartet" })).toBeVisible({ timeout: 15_000 });

    // The call's chat is the conversation's.
    // Not loaded yet is not "read only": it says so and offers another try.
    const otherPanel = other.locator(".side-panel-call");
    let failing = true;
    await other.route(/\/api\/chat\/messages\?.*limit=40$/, (route) => (failing ? route.fulfill({ status: 500, json: { error: "boom" } }) : route.continue()));
    await otherPanel.getByRole("tab", { name: /^Chat/ }).click();
    await expect(otherPanel.locator(".load-failed")).toContainText("Konnte nicht geladen werden.");
    await expect(otherPanel.getByText("Du kannst hier nur lesen.")).toHaveCount(0);
    failing = false;
    await otherPanel.getByRole("button", { name: "Erneut versuchen" }).click();
    await otherPanel.getByRole("textbox", { name: "Nachricht an die Unterhaltung" }).fill("Aus dem Anruf");
    await other.keyboard.press("Enter");
    await expect(page.locator("[data-chat-message]").filter({ hasText: "Aus dem Anruf" })).toBeVisible({ timeout: 30_000 });

    await otherPanel.getByRole("button", { name: "Auflegen" }).click();
    await page.locator(".side-panel-call").getByRole("button", { name: "Auflegen" }).click();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

// One account on several devices (#956): the second device asks – "Dieses Gerät
// hinzufügen" keeps both in the call, the person shows once with two
// devices; "Hierher übertragen" from a third tab moves the call there and
// the first tab shows it was transferred; hanging up there hands the call
// to the added device (promotion), until the last device leaves.
test("the same account on a second tab adds the device or transfers the call", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "Once is enough.");
  const errors: string[] = [];
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const r = await page.request.post("/api/command", {
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Geräte ${randomUUID().slice(0, 8)}`, kind: "whiteboard" },
    headers: { origin },
  });
  expect(r.ok(), await r.text()).toBe(true);
  const board = await r.json();
  restore = await switchOn(page.request, boot.workspace.id, ["calls"]);
  // The other "devices": browser contexts of their own with the same
  // session (a context's six connections per host would not carry three
  // tabs' event streams).
  const cookies = await page.context().cookies();
  const device = async () => {
    const context = await browser.newContext({
      viewport: page.viewportSize(),
      permissions: ["microphone", "camera"],
      storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
    });
    await context.addCookies(cookies);
    return context;
  };
  const contexts = [await device(), await device()];
  const second = await contexts[0].newPage();
  const third = await contexts[1].newPage();
  for (const p of [page, second, third]) p.on("pageerror", (e) => errors.push(e.message));
  try {
    await open(page, board.id);
    await page.getByRole("button", { name: "Anruf starten" }).click();
    await skipCheck(page);
    const panel = page.locator(".side-panel-call");
    await expect(panel.locator(".call-tile")).toHaveCount(1, { timeout: 15_000 });

    // The second tab asks; added, both stay in – one person, two devices.
    await open(second, board.id);
    await second.getByRole("button", { name: "Anruf läuft – beitreten" }).click({ timeout: 15_000 });
    await skipCheck(second);
    const secondPanel = second.locator(".side-panel-call");
    await expect(secondPanel.getByText("Du bist schon auf einem anderen Gerät in diesem Anruf.")).toBeVisible({ timeout: 15_000 });
    await secondPanel.getByRole("button", { name: "Dieses Gerät hinzufügen" }).click();
    await expect(secondPanel.locator(".call-tile")).toHaveCount(1, { timeout: 15_000 });
    await expect(secondPanel.locator(".call-tile [aria-label='Auf 2 Geräten im Anruf']")).toHaveCount(1);
    await expect(panel.locator(".call-tile")).toHaveCount(1);
    await expect(panel.locator(".call-tile [aria-label='Auf 2 Geräten im Anruf']")).toHaveCount(1, { timeout: 15_000 });
    // The added device starts muted, with the others' sound off.
    await expect(secondPanel.getByRole("button", { name: "Mikrofon an", exact: true })).toBeVisible();
    await expect(secondPanel.getByRole("button", { name: "Ton auf diesem Gerät an" })).toBeVisible();

    // A third tab takes the call over: the first one shows it moved.
    await open(third, board.id);
    await third.getByRole("button", { name: "Anruf läuft – beitreten" }).click({ timeout: 15_000 });
    await skipCheck(third);
    const thirdPanel = third.locator(".side-panel-call");
    await thirdPanel.getByRole("button", { name: "Hierher übertragen" }).click({ timeout: 15_000 });
    await expect(panel.getByText("Auf ein anderes Gerät übertragen.")).toBeVisible({ timeout: 15_000 });
    await expect(panel.getByRole("button", { name: "Hierher zurückholen" })).toBeVisible();
    await expect(thirdPanel.locator(".call-tile [aria-label='Auf 2 Geräten im Anruf']")).toHaveCount(1, { timeout: 15_000 });

    // Leaving on the main device hands the call to the added one: it stays
    // in, is the person's only device now, and asks about the sound.
    await thirdPanel.getByRole("button", { name: "Auflegen" }).click();
    await expect(secondPanel.getByText("Du bist jetzt hier im Anruf – Ton an?")).toBeVisible({ timeout: 15_000 });
    await expect(secondPanel.locator(".call-tile")).toHaveCount(1);
    await expect(secondPanel.locator(".call-tile [aria-label='Auf 2 Geräten im Anruf']")).toHaveCount(0, { timeout: 15_000 });
    await expect(secondPanel.getByRole("button", { name: "Mikrofon an", exact: true })).toBeVisible();
    await secondPanel.getByRole("button", { name: "Ton an", exact: true }).click();
    await expect(secondPanel.getByText("Du bist jetzt hier im Anruf – Ton an?")).toHaveCount(0);
    await expect(secondPanel.getByRole("button", { name: "Ton auf diesem Gerät aus" })).toBeVisible();
    // The last device leaving takes the person out: hanging up closes the
    // call screen (closeCall, as for anyone who leaves – "Der Anruf ist für
    // dich beendet." is for a call ended by others), and with nobody left
    // the call is over – the page offers to start one again.
    await secondPanel.getByRole("button", { name: "Auflegen" }).click();
    await expect(secondPanel).toHaveCount(0);
    await expect(second.getByRole("button", { name: "Anruf starten" })).toBeVisible({ timeout: 15_000 });
    expect(errors).toEqual([]);
  } finally {
    for (const context of contexts) await context.close();
  }
});

// Reloaded while the join is on its way: the server has the tab in the call,
// the page does not know. It is the same tab, not another device.
test("a page reloaded while it joins a call is back in it without a question", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Once is enough.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const r = await page.request.post("/api/command", {
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Neu geladen ${randomUUID().slice(0, 8)}`, kind: "whiteboard" },
    headers: { origin },
  });
  expect(r.ok(), await r.text()).toBe(true);
  const board = await r.json();
  restore = await switchOn(page.request, boot.workspace.id, ["calls"]);
  const joined = Promise.withResolvers<number>();
  await page.route("**/api/calls/join", async (route) => joined.resolve((await route.fetch()).status()), { times: 1 });
  await open(page, board.id);
  await page.getByRole("button", { name: "Anruf starten" }).click();
  await skipCheck(page);
  expect(await joined.promise).toBe(200);
  await page.reload({ waitUntil: "commit" });
  // Its own place is no other device's in the bar at the top either.
  await page.waitForResponse(/\/api\/calls\/mine/);
  const join = page.getByRole("button", { name: "Anruf läuft – beitreten" });
  await expect(join).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".other-device-call")).toHaveCount(0);
  await join.click();
  await skipCheck(page);
  const panel = page.locator(".side-panel-call");
  await expect(panel.getByRole("button", { name: "Auflegen" })).toBeVisible({ timeout: 15_000 });
  await expect(panel.locator(".call-tile")).toHaveCount(1);
  await expect(panel.getByText("Du bist schon auf einem anderen Gerät in diesem Anruf.")).toHaveCount(0);
  await panel.getByRole("button", { name: "Auflegen" }).click();
  await expect(page.getByRole("button", { name: "Anruf starten" })).toBeVisible({ timeout: 15_000 });
});
