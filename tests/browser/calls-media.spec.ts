import { test, expect, type Browser, type Locator, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { switchOn } from "./workspace-modules";

// The media of a call beyond microphone and camera (components/calls/
// effects.ts, segmenter.ts, noise.ts, media.ts): the camera's background
// blurred or replaced – the person segmentation loaded from Flowplan itself
// only when switched on, the oval when it cannot load, the blur without the
// canvas's filter (Safari on iPhone) –, the enhanced noise suppression
// (RNNoise in an AudioWorklet) on and off, and screens shared with their
// sound, two at once. Chromium's fake camera and microphone; the screen is a
// stand-in (getDisplayMedia answers with a drawn picture and a tone) that
// notes what was asked for.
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

// getDisplayMedia's stand-in: a drawn picture, and a tone when sound is asked for.
function fakeScreen() {
  // Pages without media devices (about:blank before the app) are left alone.
  if (!navigator.mediaDevices) return;
  const w = window as unknown as { __display: unknown[] };
  w.__display = [];
  navigator.mediaDevices.getDisplayMedia = async (options?: DisplayMediaStreamOptions) => {
    w.__display.push(JSON.parse(JSON.stringify(options ?? {})));
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext("2d")!;
    let n = 0;
    setInterval(() => {
      ctx.fillStyle = `hsl(${(n += 10) % 360} 60% 50%)`;
      ctx.fillRect(0, 0, 640, 360);
    }, 100);
    const stream = canvas.captureStream(10);
    if (options?.audio) {
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const out = audio.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      stream.addTrack(out.stream.getAudioTracks()[0]);
    }
    return stream;
  };
}

async function open(p: Page, pageId: string) {
  await p.goto("about:blank");
  await p.goto(`${origin}/#page=${pageId}`);
  await expect(p.locator(".page-top-actions")).toBeVisible({ timeout: 30_000 });
}

async function setup(page: Page) {
  const dataDir = process.env.FLOWPLAN_DATA_DIR || "";
  if (!dataDir.startsWith("/tmp/")) throw new Error("The call spec writes a second account into the server's database: it needs a throwaway data directory under /tmp.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, boot.workspace.id, ["calls"]);
  const r = await page.request.post("/api/command", { data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Anruf ${randomUUID().slice(0, 8)}`, kind: "whiteboard" }, headers: { origin } });
  expect(r.ok(), await r.text()).toBe(true);
  return { board: (await r.json()) as { id: string }, workspaceId: boot.workspace.id as string, dataDir };
}

// A colleague with a session of her own.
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
  return context;
}

// What the own tile shows: the camera as it comes, or drawn (an effect).
const ownTrack = (p: Page) =>
  p.locator(".call-tile.me video").evaluate((el) => {
    const track = ((el as HTMLVideoElement).srcObject as MediaStream | null)?.getVideoTracks()[0];
    return { drawn: !!track && typeof CanvasCaptureMediaStreamTrack !== "undefined" && track instanceof CanvasCaptureMediaStreamTrack, live: track?.readyState === "live", width: (el as HTMLVideoElement).videoWidth };
  });
// The colour of the own picture near its top left corner.
const corner = (p: Page) =>
  p.locator(".call-tile.me video").evaluate((el) => {
    const video = el as HTMLVideoElement;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(video, 0, 0);
    return Array.from(ctx.getImageData(8, 8, 1, 1).data.slice(0, 3));
  });

// The device check before joining (components/calls/pre-join.tsx): straight in.
async function skipCheck(p: Page) {
  await p.locator(".side-panel-call").getByRole("button", { name: "Direkt beitreten" }).click({ timeout: 15_000 });
}

// An entry of "Mehr" in the call's bar (a menu above it).
async function moreEntry(panel: Locator, name: string) {
  await panel.getByRole("button", { name: "Mehr", exact: true }).click();
  return panel.getByRole("menu", { name: "Mehr" }).getByRole("menuitemcheckbox", { name });
}
async function more(panel: Locator, name: string) {
  await (await moreEntry(panel, name)).click();
}

// "Geräte und Einstellungen" (components/calls/call-settings.tsx): the dialog at one of its sections.
async function settingsAt(p: Page, panel: Locator, section: "Audio" | "Video und Hintergrund") {
  await panel.getByRole("button", { name: "Mehr", exact: true }).click();
  await panel.getByRole("menu", { name: "Mehr" }).getByRole("menuitem", { name: "Geräte und Einstellungen" }).click();
  const dialog = p.getByRole("dialog", { name: "Geräte und Einstellungen" });
  await dialog.getByRole("tab", { name: section }).click();
  return dialog;
}
async function closeSettings(p: Page) {
  await p.keyboard.press("Escape");
  await expect(p.getByRole("dialog", { name: "Geräte und Einstellungen" })).toHaveCount(0);
}

async function startCall(page: Page, boardId: string) {
  await open(page, boardId);
  await page.getByRole("button", { name: "Anruf starten" }).click();
  await skipCheck(page);
  const panel = page.locator(".side-panel-call");
  await expect(panel.locator(".call-tile")).toHaveCount(1, { timeout: 15_000 });
  return panel;
}

test("background blur, a picture behind the person, the fallbacks and the enhanced noise suppression switch on and off", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same call screen on phones.");
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { board } = await setup(page);
  // Nothing of the model before an effect is switched on.
  const loaded: string[] = [];
  page.on("response", (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith("/calls-media/") || path.startsWith("/call-effects/")) loaded.push(`${r.status()} ${path}`);
  });
  const panel = await startCall(page, board.id);
  await panel.getByRole("button", { name: "Kamera an", exact: true }).click();
  await expect.poll(() => ownTrack(page)).toMatchObject({ drawn: false, live: true });
  expect(loaded).toEqual([]);

  // Blur: drawn at once (the oval), then the person segmentation from Flowplan itself.
  let dialog = await settingsAt(page, panel, "Video und Hintergrund");
  await expect(dialog.locator(".call-settings-preview video")).toHaveCount(1);
  const background = dialog.locator("[data-effect-pipeline]");
  await dialog.getByRole("button", { name: "Leicht weichzeichnen" }).click();
  await expect.poll(() => ownTrack(page)).toMatchObject({ drawn: true, live: true });
  await expect(background).toHaveAttribute("data-effect-pipeline", "segment", { timeout: 60_000 });
  expect(loaded).toEqual(expect.arrayContaining(["200 /calls-media/vision_wasm_internal.js", "200 /calls-media/vision_wasm_internal.wasm", "200 /call-effects/selfie-segmenter-landscape.tflite"]));
  // Escape closes the dialog alone, the call's column stays.
  await closeSettings(page);
  await expect(panel).toBeVisible();
  await expect(await moreEntry(panel, "Hintergrund weichzeichnen")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  // A picture: the forest behind the (fake camera's) picture – its pale sky in the corner.
  // The arrow beside the camera leads straight to the backgrounds.
  await panel.getByRole("button", { name: "Video und Hintergrund" }).click();
  await dialog.getByRole("button", { name: "Wald" }).click();
  await closeSettings(page);
  await expect(await moreEntry(panel, "Virtueller Hintergrund")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => {
      const [r, g, b] = await corner(page);
      return Math.abs(r - 0xdf) + Math.abs(g - 0xee) + Math.abs(b - 0xe0) < 60;
    }, { timeout: 20_000 })
    .toBe(true);

  // Off: the camera as it comes again; on: the last effect.
  await more(panel, "Virtueller Hintergrund");
  await expect.poll(() => ownTrack(page)).toMatchObject({ drawn: false, live: true });
  dialog = await settingsAt(page, panel, "Video und Hintergrund");
  await expect(background).toHaveAttribute("data-effect-pipeline", "none");
  await closeSettings(page);
  await more(panel, "Virtueller Hintergrund");
  await expect.poll(() => ownTrack(page)).toMatchObject({ drawn: true, live: true });
  dialog = await settingsAt(page, panel, "Video und Hintergrund");
  // A picture of one's own that cannot be read: said at its button, until one that can is chosen.
  const own = dialog.locator(".call-effect-own input[type=file]");
  await own.setInputFiles({ name: "kaputt.png", mimeType: "image/png", buffer: Buffer.from("kein Bild") });
  await expect(dialog.getByRole("alert")).toHaveText("Dieses Bild ließ sich nicht verwenden.");
  await own.setInputFiles({ name: "rot.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  await expect(dialog.getByRole("button", { name: "Eigenes Bild", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByText("Dieses Bild ließ sich nicht verwenden.")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Aus", exact: true }).click();
  await expect.poll(() => ownTrack(page)).toMatchObject({ drawn: false, live: true });
  await closeSettings(page);

  // The enhanced noise suppression: RNNoise from Flowplan itself, on and off.
  await panel.getByRole("button", { name: "Mikrofon an", exact: true }).click();
  // The arrow beside the microphone leads straight to the sound.
  await panel.getByRole("button", { name: "Audioeinstellungen" }).click();
  const sound = dialog.locator("[data-noise]");
  await expect(sound).toHaveAttribute("data-noise", "off");
  await dialog.getByRole("checkbox", { name: "Rauschunterdrückung (verstärkt)" }).check();
  await expect(sound).toHaveAttribute("data-noise", "on", { timeout: 20_000 });
  // (The worklet's module is fetched by the audio worklet, which the page's responses do not list.)
  expect(loaded.some((l) => /^200 \/calls-media\/rnnoise(_simd)?\.wasm$/.test(l))).toBe(true);
  await closeSettings(page);
  await expect(panel.getByRole("button", { name: "Stummschalten", exact: true })).toBeVisible();
  // Muted and on again: it comes back with the microphone.
  await panel.getByRole("button", { name: "Stummschalten", exact: true }).click();
  await panel.getByRole("button", { name: "Audioeinstellungen" }).click();
  await expect(sound).toHaveAttribute("data-noise", "off");
  await closeSettings(page);
  await panel.getByRole("button", { name: "Mikrofon an", exact: true }).click();
  await panel.getByRole("button", { name: "Audioeinstellungen" }).click();
  await expect(sound).toHaveAttribute("data-noise", "on", { timeout: 20_000 });
  await dialog.getByRole("checkbox", { name: "Rauschunterdrückung (verstärkt)" }).uncheck();
  await expect(sound).toHaveAttribute("data-noise", "off");
  await closeSettings(page);
  await panel.getByRole("button", { name: "Auflegen" }).click();
  expect(errors).toEqual([]);
});

test("the settings dialog leaves the call running: shortcuts, focus, camera, hanging up", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same call screen on phones.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { board } = await setup(page);
  const panel = await startCall(page, board.id);
  const cam = panel.getByRole("button", { name: /^Kamera (an|aus)$/, includeHidden: true });
  const mic = panel.getByRole("button", { name: /^(Mikrofon an|Stummschalten)$/, includeHidden: true });
  const dialogs = page.getByRole("dialog", { name: "Geräte und Einstellungen" });

  // The bar is one Tab stop, the arrow keys move between its buttons.
  await expect(panel.getByRole("toolbar", { name: "Anruf steuern" }).locator("button[tabindex='0']")).toHaveCount(1);
  await mic.focus();
  await page.keyboard.press("ArrowRight");
  await expect(panel.getByRole("button", { name: "Audioeinstellungen" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(panel.getByRole("button", { name: "Auflegen" })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(mic).toBeFocused();

  // Opened with the keyboard from "Mehr": the camera stays off and the preview says so.
  await panel.getByRole("button", { name: "Mehr", exact: true }).focus();
  await page.keyboard.press("Enter");
  await panel.getByRole("menu", { name: "Mehr" }).getByRole("menuitem", { name: "Geräte und Einstellungen" }).press("Enter");
  await expect(dialogs).toBeVisible();
  await dialogs.getByRole("tab", { name: "Audio" }).focus();
  await page.keyboard.press("ArrowDown");
  const preview = dialogs.locator(".call-settings-preview");
  await expect(preview).toContainText("Kamera aus");
  await expect(preview.locator("video")).toHaveCount(0);
  // The panel behind the dialog is hidden from screen readers: no computed name.
  await expect(cam).toHaveAttribute("aria-label", "Kamera an");

  // Its shortcuts work meanwhile.
  await page.keyboard.press("ControlOrMeta+e");
  await expect(preview.locator("video")).toHaveCount(1);
  await expect(cam).toHaveAttribute("aria-label", "Kamera aus");
  const before = (await mic.getAttribute("aria-label"))!;
  await page.keyboard.press("ControlOrMeta+d");
  await expect(mic).toHaveAttribute("aria-label", before === "Stummschalten" ? "Mikrofon an" : "Stummschalten");

  // Escape: the focus is back where the dialog was opened from.
  await closeSettings(page);
  await expect(panel.getByRole("button", { name: "Mehr", exact: true })).toBeFocused();
  const arrow = panel.getByRole("button", { name: "Audioeinstellungen" });
  await arrow.focus();
  await page.keyboard.press("Enter");
  await expect(dialogs).toBeVisible();
  await closeSettings(page);
  await expect(arrow).toBeFocused();

  // Full screen shows the call alone: the settings leave it, and F does not bring it back over them.
  const fullscreen = () => page.evaluate(() => !!document.fullscreenElement);
  await panel.getByRole("button", { name: "Groß anzeigen" }).click();
  await page.keyboard.press("f");
  await expect.poll(fullscreen).toBe(true);
  await arrow.click();
  await expect(dialogs).toBeVisible();
  await expect.poll(fullscreen).toBe(false);
  await dialogs.getByRole("tab", { name: "Audio" }).focus();
  await page.keyboard.press("f");
  await page.waitForTimeout(300);
  expect(await fullscreen()).toBe(false);
  await closeSettings(page);

  // The call ends while the dialog is open: it closes with it.
  await arrow.press("Enter");
  await expect(dialogs).toBeVisible();
  await panel.getByRole("button", { name: "Auflegen", includeHidden: true }).dispatchEvent("click");
  await expect(dialogs).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a microphone that does not start by its shortcut is said once", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same call screen on phones.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // What is said in polite lines (lib/announce.ts), and a microphone that can be refused.
  await page.addInitScript(() => {
    const w = window as unknown as { __said: string[]; __refuse?: boolean };
    w.__said = [];
    const heard = new WeakSet<Element>();
    new MutationObserver(() => {
      for (const el of document.querySelectorAll("body > .sr-only[aria-live]"))
        if (el.textContent && !heard.has(el)) {
          heard.add(el);
          w.__said.push(el.textContent);
        }
    }).observe(document, { childList: true, subtree: true });
    if (!navigator.mediaDevices) return;
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (w.__refuse) throw new DOMException("Permission denied", "NotAllowedError");
      return real(constraints);
    };
  });
  const said = () => page.evaluate(() => (window as unknown as { __said: string[] }).__said.filter((line) => line.startsWith("Das Mikrofon")));
  const { board } = await setup(page);
  const panel = await startCall(page, board.id);
  await page.evaluate(() => void ((window as unknown as { __refuse: boolean }).__refuse = true));
  await page.keyboard.press("ControlOrMeta+d");
  await expect(panel.getByRole("alert")).toContainText("Mikrofon nicht erlaubt.");

  // The settings show it as well, but do not say it again, nor does the panel drawn anew.
  const dialog = await settingsAt(page, panel, "Audio");
  await expect(dialog.getByText("Mikrofon nicht erlaubt.", { exact: false })).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await closeSettings(page);
  await panel.getByRole("button", { name: "Als kleine Leiste zeigen" }).click();
  await page.locator(".call-bar").getByRole("button", { name: "Öffnen" }).click();
  await expect(panel.locator(".call-notice")).toContainText("Mikrofon nicht erlaubt.");
  await expect(panel.getByRole("alert")).toHaveCount(0);

  // Switched on with its button later: that says it itself. Off by the shortcut is said.
  await page.evaluate(() => void ((window as unknown as { __refuse: boolean }).__refuse = false));
  await panel.getByRole("button", { name: "Mikrofon an", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Stummschalten", exact: true })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+d");
  await expect.poll(said).toEqual(["Das Mikrofon ist aus."]);
  await panel.getByRole("button", { name: "Auflegen" }).click();
  expect(errors).toEqual([]);
});

test("without the model the oval stands in, with a notice; without the canvas's filter the blur still draws", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same call screen on phones.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Safari on iPhone: no CanvasRenderingContext2D.filter. And the model's runtime unreachable.
  await page.addInitScript(() => {
    delete (CanvasRenderingContext2D.prototype as unknown as { filter?: string }).filter;
  });
  await page.route("**/calls-media/vision_wasm_internal.*", (route) => route.fulfill({ status: 404, body: "" }));
  const { board } = await setup(page);
  const panel = await startCall(page, board.id);
  await panel.getByRole("button", { name: "Kamera an", exact: true }).click();
  const dialog = await settingsAt(page, panel, "Video und Hintergrund");
  await dialog.getByRole("button", { name: "Stark weichzeichnen" }).click();
  await expect.poll(() => ownTrack(page)).toMatchObject({ drawn: true, live: true });
  await expect(dialog.locator("[data-effect-pipeline]")).toHaveAttribute("data-effect-pipeline", "oval");
  await expect(dialog.getByText("Die Personenerkennung ließ sich nicht laden", { exact: false }).first()).toBeVisible({ timeout: 60_000 });
  // Frames keep coming.
  await expect.poll(async () => (await ownTrack(page)).width).toBeGreaterThan(0);
  await closeSettings(page);
  await panel.getByRole("button", { name: "Auflegen" }).click();
  expect(errors).toEqual([]);
});

test("screens are shared with their sound, two at once, and each side hears the other's", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "The same call screen on phones.");
  test.setTimeout(180_000);
  const errors: string[] = [];
  await page.addInitScript(fakeScreen);
  const { board, workspaceId, dataDir } = await setup(page);
  const context = await colleague(browser, page, workspaceId, dataDir);
  const other = await context.newPage();
  for (const p of [page, other]) p.on("pageerror", (e) => errors.push(e.message));
  try {
    const panel = await startCall(page, board.id);
    await open(other, board.id);
    await other.getByRole("button", { name: "Anruf läuft – beitreten" }).click();
    await skipCheck(other);
    const otherPanel = other.locator(".side-panel-call");
    await expect(panel.locator(".call-tile")).toHaveCount(2, { timeout: 15_000 });
    await expect(otherPanel.locator(".call-tile")).toHaveCount(2, { timeout: 15_000 });

    // "Ton teilen" is on by default: the screen is asked for with its sound.
    await panel.getByRole("button", { name: "Bildschirm teilen" }).click();
    await expect(panel.locator(".call-stage figcaption")).toContainText("Du teilst deinen Bildschirm mit Ton.");
    const asked = (await page.evaluate(() => (window as unknown as { __display: { audio?: unknown; systemAudio?: string }[] }).__display)) ?? [];
    expect(asked.at(-1)?.audio).toBeTruthy();
    expect(asked.at(-1)?.systemAudio).toBe("include");
    await expect(otherPanel.locator(".call-stage figcaption")).toContainText("teilt den Bildschirm mit Ton", { timeout: 30_000 });
    // Her side plays the screen's sound (no microphone is on).
    await expect
      .poll(() => other.locator(".call-audio audio").evaluateAll((els) => els.map((el) => ((el as HTMLAudioElement).srcObject as MediaStream | null)?.getAudioTracks()[0]?.readyState ?? "none")), { timeout: 30_000 })
      .toEqual(["live"]);

    // She shares too, without sound: two screens at once, on both sides.
    const herSettings = await settingsAt(other, otherPanel, "Audio");
    await herSettings.getByRole("checkbox", { name: "Ton teilen" }).uncheck();
    await closeSettings(other);
    await otherPanel.getByRole("button", { name: "Bildschirm teilen" }).click();
    const herAsk = (await other.evaluate(() => (window as unknown as { __display: { audio?: unknown }[] }).__display)) ?? [];
    expect(herAsk.at(-1)?.audio).toBeFalsy();
    await expect(otherPanel.locator(".call-stage")).toHaveCount(2, { timeout: 30_000 });
    await expect(panel.locator(".call-stage")).toHaveCount(2, { timeout: 30_000 });
    await expect(panel.locator(".call-stage figcaption").nth(1)).toHaveText("Anruf Kollegin teilt den Bildschirm.");

    // Stopping one leaves the other.
    await panel.getByRole("button", { name: "Teilen beenden" }).click();
    await expect(otherPanel.locator(".call-stage")).toHaveCount(1, { timeout: 30_000 });
    await expect(other.locator(".call-audio audio")).toHaveCount(0);
    await otherPanel.getByRole("button", { name: "Auflegen" }).click();
    await panel.getByRole("button", { name: "Auflegen" }).click();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
