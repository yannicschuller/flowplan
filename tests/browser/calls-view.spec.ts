import { test, expect, type Browser, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { switchOn } from "./workspace-modules";

// The call's own view and controls (calls package, B1; components/calls/
// call-stage.tsx, call-view-controls.tsx): two people in a call with
// Chromium's fake camera and microphone – the speaker view and the gallery,
// a pin for oneself, a spotlight the other side sees, the full view and the
// browser's full screen, "Nur Ton", push to talk and ⌘/Ctrl+D, and the
// presenter's "Andere dürfen zeigen" on a shared screen (a stand-in for
// getDisplayMedia).
test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  },
  permissions: ["microphone", "camera"],
});

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});

// getDisplayMedia's stand-in: a drawn picture.
function fakeScreen() {
  if (!navigator.mediaDevices) return;
  navigator.mediaDevices.getDisplayMedia = async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext("2d")!;
    let n = 0;
    setInterval(() => {
      ctx.fillStyle = `hsl(${(n += 10) % 360} 60% 50%)`;
      ctx.fillRect(0, 0, 640, 360);
    }, 100);
    return canvas.captureStream(10);
  };
}

async function open(p: Page, pageId: string) {
  await p.goto("about:blank");
  await p.goto(`${origin}/#page=${pageId}`);
  await expect(p.locator(".page-top-actions")).toBeVisible({ timeout: 30_000 });
}
async function skipCheck(p: Page) {
  await p.locator(".side-panel-call").getByRole("button", { name: "Direkt beitreten" }).click({ timeout: 15_000 });
}

async function colleague(browser: Browser, page: Page, workspaceId: string, dataDir: string) {
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, "Anruf Kollegin", `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(workspaceId, uid, "editor");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600000);
  db.close();
  const context = await browser.newContext({
    viewport: page.viewportSize(),
    permissions: ["microphone", "camera"],
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  await context.addInitScript(fakeScreen);
  return { context, uid };
}

// Focus nowhere: Space then belongs to the call (not to a button).
const blur = (p: Page) => p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

test("views, pin, spotlight, full view, audio only, push to talk and pointers in a call", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "The same call screen on phones (screenshots cover them).");
  test.setTimeout(240_000);
  const dataDir = process.env.FLOWPLAN_DATA_DIR || "";
  if (!dataDir.startsWith("/tmp/")) throw new Error("The call spec writes a second account into the server's database: it needs a throwaway data directory under /tmp.");
  const errors: string[] = [];
  await page.addInitScript(fakeScreen);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, boot.workspace.id, ["calls"]);
  const r = await page.request.post("/api/command", { data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Anruf ${randomUUID().slice(0, 8)}`, kind: "whiteboard" }, headers: { origin } });
  expect(r.ok(), await r.text()).toBe(true);
  const board = (await r.json()) as { id: string };
  const { context, uid } = await colleague(browser, page, boot.workspace.id, dataDir);
  const other = await context.newPage();
  for (const p of [page, other]) p.on("pageerror", (e) => errors.push(e.message));
  try {
    await open(page, board.id);
    await page.getByRole("button", { name: "Anruf starten" }).click();
    await skipCheck(page);
    const panel = page.locator(".side-panel-call");
    await expect(panel.locator(".call-tile")).toHaveCount(1, { timeout: 15_000 });
    await open(other, board.id);
    await other.getByRole("button", { name: "Anruf läuft – beitreten" }).click();
    await skipCheck(other);
    const otherPanel = other.locator(".side-panel-call");
    await expect(panel.locator(".call-tile")).toHaveCount(2, { timeout: 15_000 });
    await expect(otherPanel.locator(".call-tile")).toHaveCount(2, { timeout: 15_000 });
    await otherPanel.getByRole("button", { name: "Kamera an", exact: true }).click();

    // The speaker view: the other person large, oneself in the strip.
    await expect(panel.locator(`.call-view-stage [data-tile="${uid}"]`)).toBeVisible();
    await expect(panel.locator(".call-view-strip .call-tile.me")).toBeVisible();
    await expect(panel.locator(".call-view-stage .call-tile.has-video video")).toHaveCount(1, { timeout: 30_000 });
    // The gallery: both in an even grid – and back.
    await panel.getByRole("button", { name: "Zur Galerieansicht wechseln" }).click();
    await expect(panel.locator(".call-view-grid .call-frame")).toHaveCount(2);
    await expect(panel.locator(".call-view-stage")).toHaveCount(0);
    await panel.getByRole("button", { name: "Zur Sprecheransicht wechseln" }).click();
    await expect(panel.locator(".call-view-stage .call-frame")).toHaveCount(1);

    // A pin for oneself: the own tile large – only here.
    const own = panel.locator(".call-view-strip .call-frame").filter({ has: page.locator(".call-tile.me") });
    await own.hover();
    await own.getByRole("button", { name: /für dich anheften/ }).click();
    await expect(panel.locator(".call-view-stage .call-tile.me")).toBeVisible();
    await expect(otherPanel.locator(".call-view-stage .call-tile.me")).toHaveCount(0);
    await panel.locator(".call-view-stage .call-frame").getByRole("button", { name: /nicht mehr anheften/ }).click();

    // A spotlight for everyone (the starter moderates): her tile large on both sides.
    const hers = panel.locator(`[data-tile="${uid}"]`);
    await hers.hover();
    await hers.getByRole("button", { name: "Anruf Kollegin für alle hervorheben" }).click();
    await expect(otherPanel.locator(`.call-view-stage [data-tile="${uid}"]`)).toBeVisible({ timeout: 15_000 });
    await expect(otherPanel.locator(".call-view-why")).toHaveText(/Für alle hervorgehoben/);
    await expect(panel.locator(".call-frame.spotlit")).toHaveCount(1);
    await hers.getByRole("button", { name: "Hervorheben von Anruf Kollegin beenden" }).click();
    await expect(otherPanel.locator(".call-view-why")).toHaveCount(0, { timeout: 15_000 });

    // The full view over the workspace, then the browser's full screen (F) – and back.
    await panel.getByRole("button", { name: "Groß anzeigen" }).click();
    await expect(page.locator(".side-panel-call.call-full")).toBeVisible();
    await expect(page.locator(".side-panel-call.call-full")).toHaveCSS("position", "fixed");
    await blur(page);
    await page.keyboard.press("f");
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement?.classList.contains("side-panel-call"))).toBe(true);
    await page.keyboard.press("f");
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
    // A question asked in the full screen is shown in it, and outlives it.
    await page.keyboard.press("f");
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await panel.getByRole("button", { name: "Anruf Kollegin entfernen", exact: true }).click();
    await expect(panel.getByRole("alertdialog", { name: /^Anruf Kollegin aus dem Anruf entfernen\?/ })).toBeVisible();
    await page.evaluate(() => document.exitFullscreen());
    await expect(panel.getByRole("alertdialog")).toHaveCount(0);
    await page.getByRole("alertdialog").getByRole("button", { name: "Abbrechen" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator(".side-panel-call.call-full")).toHaveCount(0);
    // Docked again (Escape did not close the panel to the small bar).
    await expect(panel).toBeVisible();

    // "Nur Ton": no video either way, back with one click.
    await panel.getByRole("button", { name: "Mehr", exact: true }).click();
    await panel.getByRole("menuitem", { name: "Geräte und Einstellungen" }).click();
    const settings = page.getByRole("dialog", { name: "Geräte und Einstellungen" });
    await settings.getByRole("tab", { name: "Allgemein" }).click();
    await settings.getByRole("checkbox", { name: "Nur Ton" }).check();
    await settings.getByRole("button", { name: "Schließen" }).click();
    await expect(settings).toHaveCount(0);
    await expect(panel.locator(".call-network")).toContainText("Nur Ton: Video wird weder gesendet noch empfangen.");
    await expect(panel.locator(".call-tile.has-video")).toHaveCount(0);
    await panel.getByRole("button", { name: "Video wieder an" }).click();
    await expect(panel.locator(".call-view-stage .call-tile.has-video video")).toHaveCount(1, { timeout: 30_000 });

    // Push to talk: Space held while muted, the others see the microphone on.
    await blur(page);
    await page.keyboard.down("Space");
    await expect(panel.locator(".call-talking")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Stummschalten", exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(otherPanel.locator(".call-tile:not(.me) [aria-label='Stummgeschaltet']")).toHaveCount(0, { timeout: 15_000 });
    await page.keyboard.up("Space");
    await expect(panel.getByRole("button", { name: "Mikrofon an", exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(otherPanel.locator(".call-tile:not(.me) [aria-label='Stummgeschaltet']")).toHaveCount(1, { timeout: 15_000 });
    // ⌘/Ctrl+D: the microphone on and off; ⌘/Ctrl+E: the camera.
    await page.keyboard.press("ControlOrMeta+d");
    await expect(panel.getByRole("button", { name: "Stummschalten", exact: true })).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("ControlOrMeta+d");
    await expect(panel.getByRole("button", { name: "Mikrofon an", exact: true })).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("ControlOrMeta+e");
    await expect(panel.getByRole("button", { name: "Kamera aus", exact: true })).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("ControlOrMeta+e");
    await expect(panel.getByRole("button", { name: "Kamera an", exact: true })).toBeVisible({ timeout: 15_000 });

    // A shared screen takes the stage; the others point only once the presenter lets them.
    await panel.getByRole("button", { name: "Bildschirm teilen" }).click();
    await expect(otherPanel.locator(".call-view-stage .call-stage")).toBeVisible({ timeout: 30_000 });
    await expect(otherPanel.locator(".call-view-stage figcaption")).toHaveText(/teilt den Bildschirm\.$/);
    await expect(otherPanel.locator(".call-screen.can-mark")).toHaveCount(0);
    // Enlarged with the tile's buttons (#2033), moved with the arrow keys and
    // by dragging, reset with the keyboard.
    const shared = otherPanel.locator(".call-view-stage .call-screen");
    const zoomed = () => shared.locator(".call-screen-inner").evaluate((el) => ["--call-zoom", "--call-pan-x"].map((name) => parseFloat((el as HTMLElement).style.getPropertyValue(name))));
    const zoomIn = otherPanel.getByRole("button", { name: "Vergrößern" });
    await expect(shared.getByRole("img", { name: /^Bildschirm von / })).toBeVisible();
    await expect(otherPanel.getByRole("button", { name: "Verkleinern" })).toHaveAttribute("aria-disabled", "true");
    await zoomIn.focus();
    await other.keyboard.press("Enter");
    await other.keyboard.press("ArrowRight");
    await expect.poll(zoomed).toEqual([1.5, -60]);
    const area = (await shared.boundingBox())!;
    await other.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await other.mouse.down();
    await other.mouse.move(area.x + area.width / 2 + 40, area.y + area.height / 2, { steps: 4 });
    await other.mouse.up();
    await expect.poll(zoomed).toEqual([1.5, -20]);
    await otherPanel.getByRole("button", { name: "Zoom zurücksetzen" }).press("Enter");
    await expect.poll(zoomed).toEqual([1, 0]);
    await expect(zoomIn).toBeFocused();
    await panel.getByRole("checkbox", { name: "Andere dürfen zeigen" }).check();
    await expect(otherPanel.locator(".call-screen.can-mark")).toHaveCount(1, { timeout: 15_000 });
    // She draws, also on the enlarged picture, which stays where it is; the
    // presenter sees the stroke in the own preview.
    await zoomIn.click();
    const screen = otherPanel.locator(".call-screen.can-mark");
    const box = (await screen.boundingBox())!;
    await other.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
    await other.mouse.down();
    for (let i = 1; i <= 8; i++) {
      await other.mouse.move(box.x + box.width * (0.3 + i * 0.03), box.y + box.height * 0.4);
      await other.waitForTimeout(60);
    }
    await other.mouse.up();
    expect(await zoomed()).toEqual([1.5, 0]);
    await expect(panel.locator(".call-view-stage .call-strokes line").first()).toBeAttached({ timeout: 10_000 });
    // Strokes fade: gone after a few seconds.
    await expect(panel.locator(".call-strokes line")).toHaveCount(0, { timeout: 10_000 });
    await otherPanel.getByRole("button", { name: "Zoom zurücksetzen" }).click();
    await expect.poll(zoomed).toEqual([1, 0]);
    // Switched off again: refused.
    await panel.getByRole("checkbox", { name: "Andere dürfen zeigen" }).uncheck();
    await expect(otherPanel.locator(".call-screen.can-mark")).toHaveCount(0, { timeout: 15_000 });
    await panel.getByRole("button", { name: "Teilen beenden" }).click();

    await otherPanel.getByRole("button", { name: "Auflegen" }).click();
    await panel.getByRole("button", { name: "Auflegen" }).click();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
