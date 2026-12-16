import { z } from "zod";
import { test, expect, type Page, type BrowserContext, type Browser } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { switchOn } from "./workspace-modules";

// In-call features with server state (calls package, modules/calls/
// call-features.ts) with Chromium's fake microphone and camera: a poll
// with a colleague's vote and its live result, asking her to switch on
// her microphone (she accepts – nothing is switched for her), and a page
// shared with "Bearbeiten" that a guest without an account sees beside the
// call on the guest page. These launch options replace the config's, so
// they keep its choice of browser.
test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
  permissions: ["microphone", "camera"],
});

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// Screenshots for the review, when asked for (CALLS_FEATURES_SHOTS=<dir>).
const shots = process.env.CALLS_FEATURES_SHOTS || "";
async function shot(p: Page, name: string) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await p.screenshot({ path: join(shots, `${name}.png`) });
}

let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});

async function skipCheck(p: Page) {
  await p.locator(".side-panel-call").getByRole("button", { name: "Direkt beitreten" }).click({ timeout: 15_000 });
}
async function open(p: Page, pageId: string) {
  await p.goto("about:blank");
  await p.goto(`${origin}/#page=${pageId}`);
  await expect(p.locator(".page-top-actions")).toBeVisible({ timeout: 30_000 });
}
// A colleague with a session of her own, in a browser context of her own.
async function colleague(page: Page, browser: Browser, workspaceId: string, name: string): Promise<{ context: BrowserContext; other: Page; id: string }> {
  const dataDir = process.env.FLOWPLAN_DATA_DIR || "";
  if (!dataDir.startsWith("/tmp/")) throw new Error("This spec writes a second account into the server's database: it needs a throwaway data directory under /tmp.");
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, name, `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(workspaceId, uid, "editor");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600000);
  db.close();
  const context = await browser.newContext({
    viewport: page.viewportSize(),
    permissions: ["microphone", "camera"],
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  return { context, other: await context.newPage(), id: uid };
}

test("a poll with a live result, and asking someone to switch on – she accepts", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "The same call screen on phones.");
  const errors: string[] = [];
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { data, headers: { origin } });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  restore = await switchOn(page.request, boot.workspace.id, ["calls"]);
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Umfrage ${randomUUID().slice(0, 8)}` });
  const { context, other } = await colleague(page, browser, boot.workspace.id, `Umfrage Kollegin ${randomUUID().slice(0, 6)}`);
  for (const p of [page, other]) p.on("pageerror", (e) => errors.push(e.message));
  try {
    await open(page, doc.id);
    await page.getByRole("button", { name: "Anruf starten" }).click();
    await skipCheck(page);
    const panel = page.locator(".side-panel-call");
    await expect(panel.locator(".call-tile")).toHaveCount(1, { timeout: 15_000 });
    await open(other, doc.id);
    await other.getByRole("button", { name: "Anruf läuft – beitreten" }).click({ timeout: 15_000 });
    await skipCheck(other);
    const otherPanel = other.locator(".side-panel-call");
    await expect(panel.locator(".call-tile")).toHaveCount(2, { timeout: 15_000 });

    // The poll: started from the "Werkzeuge" tab.
    await panel.getByRole("tab", { name: "Werkzeuge" }).click();
    const tools = panel.locator(".call-feature-tools");
    await tools.getByRole("textbox", { name: "Frage" }).fill("Wann treffen wir uns?");
    await tools.getByRole("textbox", { name: "Antwort 1" }).fill("Montag");
    await tools.getByRole("textbox", { name: "Antwort 2" }).fill("Dienstag");
    await tools.getByRole("checkbox", { name: /Anonym/ }).check();
    await shot(page, "poll-form-desktop-light");
    await tools.getByRole("button", { name: "Umfrage starten" }).click();

    // She votes; both see the result live.
    const poll = otherPanel.locator(".call-poll").filter({ hasText: "Wann treffen wir uns?" });
    await expect(poll).toBeVisible({ timeout: 15_000 });
    await poll.getByRole("radio", { name: "Dienstag" }).check();
    await poll.getByRole("button", { name: "Abstimmen" }).click();
    await expect(poll.getByRole("button", { name: "Stimme ändern" })).toBeVisible();
    await expect(poll).toContainText("1 Stimme(n)");
    const mine = panel.locator(".call-poll").filter({ hasText: "Wann treffen wir uns?" });
    await expect(mine).toContainText("1 Stimme(n)", { timeout: 15_000 });
    await shot(other, "poll-vote-desktop-light");

    // Asking her to switch on her microphone: she sees the request; only her
    // click switches it on.
    await panel.getByRole("tab", { name: /^Personen/ }).click();
    await panel.getByRole("button", { name: /bitten, das Mikrofon einzuschalten/ }).click();
    const ask = otherPanel.getByRole("alert").filter({ hasText: "bittet dich, dein Mikrofon einzuschalten" });
    await expect(ask).toBeVisible({ timeout: 15_000 });
    await expect(otherPanel.getByRole("button", { name: "Mikrofon an", exact: true })).toBeVisible();
    await shot(other, "ask-to-unmute-desktop-light");
    await ask.getByRole("button", { name: "Einschalten" }).click();
    await expect(otherPanel.getByRole("button", { name: "Stummschalten", exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(ask).toHaveCount(0);

    // The moderator ends the poll.
    await mine.getByRole("button", { name: "Umfrage beenden" }).click();
    await expect(poll).toContainText("beendet", { timeout: 15_000 });

    await otherPanel.getByRole("button", { name: "Auflegen" }).click();
    await panel.getByRole("button", { name: "Auflegen" }).click();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

// A guest of the call sees the shared page in a frame on the guest page.
// The frame stays on the app's address even where public pages have one of
// their own (PUBLIC_PAGES_URL, #819): moved there, the frame was refused
// and stayed blank (0.14.1).
type GuestShare = {
  guestDevice: "desktop" | "phone";
  kind: "document" | "database";
  role: "viewer" | "editor";
  shot?: string;
  whileShared?: (guest: Page, admit: (visitor: Page, name: string) => Promise<void>) => Promise<void>;
};
async function pageShareForGuest(page: Page, browser: Browser, o: GuestShare) {
  const errors: string[] = [];
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { data, headers: { origin } });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  restore = await switchOn(page.request, boot.workspace.id, ["calls", "scheduling", "guestlinks"]);
  const room = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Raum ${randomUUID().slice(0, 8)}` });
  const title = `${o.kind === "database" ? "Feature / Bugs" : "Agenda"} ${randomUUID().slice(0, 8)}`;
  const agenda = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, ...(o.kind === "database" && { kind: "database" }) });
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page, room.id);
  await page.getByRole("button", { name: "Anruf starten" }).click();
  await skipCheck(page);
  const panel = page.locator(".side-panel-call");
  await expect(panel.locator(".call-tile")).toHaveCount(1, { timeout: 15_000 });
  const state = await (await page.request.get(`/api/calls/state?kind=page&id=${room.id}`)).json();
  const callId = z.string().parse(state.call.id);
  const link = await (await page.request.post("/api/calls/guest-link", { data: { call: callId, mode: "on" }, headers: { origin } })).json();
  expect(link.url).toContain("/meet/");

  // The guest: no account, a context of its own.
  const device = o.guestDevice === "phone" ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: page.viewportSize() };
  const guestContext = await browser.newContext({ ...device, permissions: ["microphone", "camera"] });
  const guest = await guestContext.newPage();
  async function admit(visitor: Page, name: string) {
    visitor.on("pageerror", (e) => errors.push(e.message));
    await visitor.goto(link.url.replace(/^https?:\/\/[^/]+/, origin));
    await visitor.getByRole("textbox", { name: "Dein Name" }).fill(name);
    await visitor.getByRole("button", { name: "In den Warteraum" }).click();
    await expect(visitor.getByText("Du bist im Warteraum.")).toBeVisible({ timeout: 15_000 });
    const waiting = await (await page.request.get(`/api/calls/guest-link?call=${callId}`)).json();
    const participant = waiting.guests.find((g: { name: string }) => g.name === name);
    await page.request.post("/api/calls/guest-admit", { data: { call: callId, guest: participant.id, allow: true }, headers: { origin } });
  }
  try {
    await admit(guest, "Gast Gerda");
    await expect(panel.locator(".call-tile")).toHaveCount(2, { timeout: 30_000 });

    // "Seite freigeben" with the right of the case.
    await panel.getByRole("tab", { name: "Werkzeuge" }).click();
    const tools = panel.locator(".call-feature-tools");
    await tools.getByRole("textbox", { name: "Seite suchen" }).fill(title);
    await expect(tools.getByRole("combobox", { name: "Seite" })).toContainText(title, { timeout: 15_000 });
    await tools.getByRole("combobox", { name: "Recht für alle im Anruf" }).selectOption(o.role);
    await tools.getByRole("button", { name: "Freigeben" }).click();
    await expect(panel.locator(".call-share-banner")).toContainText(title, { timeout: 15_000 });
    // Folge mir: the page opens beside the call for the sharer too.
    await expect(page).toHaveURL(new RegExp(`page=${agenda.id}`), { timeout: 15_000 });
    if (o.guestDevice === "desktop") await shot(page, "page-share-member-desktop-light");

    // The guest sees it beside the call, through the call's own link.
    const frame = guest.locator("iframe.meet-share-frame");
    await expect(frame).toBeVisible({ timeout: 30_000 });
    await expect(frame).toHaveAttribute("src", /^\/share\//);
    await expect(guest.locator(".call-share-banner")).toContainText(title);
    await expect(guest.frameLocator("iframe.meet-share-frame").getByText(title).first()).toBeVisible({ timeout: 30_000 });
    // On the guest page's own address, not moved to the public pages' one.
    const shared = guest.frames().find((f) => f.url().includes("/share/"));
    expect(shared && new URL(shared.url()).origin).toBe(new URL(guest.url()).origin);
    await guest.locator("iframe.meet-share-frame").scrollIntoViewIfNeeded();
    if (o.shot) await shot(guest, o.shot);
    await o.whileShared?.(guest, admit);

    // Stopped: the guest's frame goes.
    await panel.getByRole("button", { name: "Freigabe beenden" }).click();
    await expect(frame).toHaveCount(0, { timeout: 15_000 });
    await panel.getByRole("button", { name: "Auflegen" }).click();
    expect(errors).toEqual([]);
  } finally {
    await guestContext.close();
  }
}

test("a page shared in the call: a guest without an account sees it beside the call", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "Once is enough.");
  await pageShareForGuest(page, browser, { guestDevice: "desktop", kind: "document", role: "editor", shot: "page-share-guest-desktop-light" });
});

test("a database shared in the call to read: a guest on a phone sees it below the call", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "The member on a desktop, the guest on a phone of its own.");
  await pageShareForGuest(page, browser, { guestDevice: "phone", kind: "database", role: "viewer", shot: "page-share-guest-phone-light" });
});

test.describe(() => {
  test.use({ viewport: { width: 1440, height: 1000 }, isMobile: false, hasTouch: false });

  test("the shared editor keeps its document and draft when another guest leaves", async ({ page, browser }, info) => {
    const phone = info.project.name === "mobile";
    await pageShareForGuest(page, browser, {
      guestDevice: phone ? "phone" : "desktop",
      kind: "document",
      role: "editor",
      async whileShared(guest, admit) {
        const other = await browser.newPage({ permissions: ["microphone", "camera"] });
        try {
          const unlock = "**/api/meet/guest/call/share-open";
          const [opened] = await Promise.all([other.waitForResponse(unlock), admit(other, "Gast Bruno")]);
          expect(opened.ok()).toBe(true);
          const before = await opened.json();
          const tiles = page.locator(".side-panel-call .call-tile");
          await expect(tiles).toHaveCount(3, { timeout: 15_000 });

          const frame = guest.locator("iframe.meet-share-frame");
          const editor = frame.contentFrame();
          const edit = editor.getByRole("button", { name: "Inhalt bearbeiten", exact: true });
          if (phone) await edit.tap();
          else await edit.click();
          const title = editor.getByLabel("Seitentitel", { exact: true });
          await title.fill("Ungespeicherter Entwurf");
          await expect(title).toHaveValue("Ungespeicherter Entwurf");
          const original = await frame.evaluateHandle((el: HTMLIFrameElement) => el.contentDocument);
          const sameDocument = () => frame.evaluate((el: HTMLIFrameElement, doc) => el.contentDocument === doc, original);
          expect(await sameDocument()).toBe(true);

          const [refreshed] = await Promise.all([guest.waitForResponse(unlock), other.getByRole("button", { name: "Auflegen" }).click()]);
          expect(refreshed.ok()).toBe(true);
          const after = await refreshed.json();
          expect(after.token).toBe(before.token);
          expect(after.rev).toBeGreaterThan(before.rev);
          await expect(tiles).toHaveCount(2, { timeout: 15_000 });
          await expect(frame).toBeVisible();
          expect.soft(await sameDocument(), "The guest stayed in the original shared document").toBe(true);
          await expect.soft(title).toHaveValue("Ungespeicherter Entwurf");
        } finally {
          await other.close();
        }
      },
    });
  });
});
