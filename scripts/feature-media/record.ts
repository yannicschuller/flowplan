// Recording one demo (scripts/feature-media/run.ts): the page's frames as
// Chromium paints them (DevTools screencast, each frame with its time),
// then one ffmpeg run turns them into the loop – VP9 WebM without audio,
// with a short cross-fade from the last frame back to the first so it loops
// without a jump – and sharp turns the still into WebP.
import type { Locator, Page } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STILL_SIZE, VIDEO_SIZE } from "../../modules/feature-modules/feature-media";

// The demos' window: 832×520 CSS pixels (16:10) – just wide and high
// enough for the app's desktop layout (up to 760 wide or 500 high it
// switches to the phone's), as small as that allows so the text stays
// legible on a card – at 1.54, so the still is 1280×800 (a 640×400 card
// at 2x).
export const VIEWPORT = { width: 832, height: 520 };
export const SCALE = 1280 / 832;
export const STILL = STILL_SIZE;
// The loop: 960×600 at 25 frames per second, 4–6 seconds. Cards show it at
// about 300–450 CSS pixels wide, so this is sharp on 2x screens.
export const VIDEO = { ...VIDEO_SIZE, fps: 25 };
export const MIN_SECONDS = 4;
export const MAX_SECONDS = 6;
const FADE = 0.5;
// VP9 quality steps: the first that fits the budget wins.
const CRF = [36, 40, 44, 48, 52];

export function hasFfmpeg() {
  return spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
}

type Frame = { at: number; file: string };
type Point = { x: number; y: number };

// The screencast of a page: frames as JPEG (quality 92, re-encoded
// anyway) into `dir`, each with the time Chromium painted it.
export async function startScreencast(page: Page, dir: string) {
  mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const frames: Frame[] = [];
  let n = 0;
  let ackFailed = false;
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = join(dir, `f${String(n++).padStart(5, "0")}.jpg`);
    writeFileSync(file, Buffer.from(data, "base64"));
    frames.push({ at: metadata.timestamp ?? Date.now() / 1000, file });
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {
      if (!ackFailed && !page.isClosed()) console.debug("Screencast frame acknowledgement failed");
      ackFailed = true;
    });
  });
  const started = Date.now() / 1000;
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: STILL.width, maxHeight: STILL.height, everyNthFrame: 1 });
  return {
    stop: async () => {
      const stopped = Date.now() / 1000;
      await Promise.allSettled([cdp.send("Page.stopScreencast")]);
      await Promise.allSettled([cdp.detach()]);
      return { frames, started, stopped };
    },
  };
}

// ffmpeg's concat list: every frame shown until the next one, the last
// until the recording stopped. Frames before the start (a repaint the
// screencast sends first) start at 0.
function concatList({ frames, started, stopped }: { frames: Frame[]; started: number; stopped: number }) {
  const lines: string[] = [];
  const sorted = [...frames].sort((a, b) => a.at - b.at);
  for (const [i, f] of sorted.entries()) {
    const from = Math.max(started, f.at);
    const to = i + 1 < sorted.length ? Math.max(from, sorted[i + 1].at) : stopped;
    lines.push(`file '${f.file}'`, `duration ${Math.max(0.001, to - from).toFixed(4)}`);
  }
  // The concat demuxer takes the last file's duration only when it is
  // listed once more.
  if (sorted.length) lines.push(`file '${sorted[sorted.length - 1].file}'`);
  return { text: `${lines.join("\n")}\n`, seconds: stopped - Math.max(started, sorted[0]?.at ?? started), first: sorted[0]?.file };
}

// The loop: frames → VP9 WebM, sped up to MAX_SECONDS when longer, held at
// the end to MIN_SECONDS when shorter, then cross-faded back to the first
// frame. No audio track. The smallest CRF whose file fits `maxBytes`.
export function encodeLoop(recording: { frames: Frame[]; started: number; stopped: number }, work: string, out: string, maxBytes: number) {
  if (!recording.frames.length) throw new Error("no frames recorded");
  const list = concatList(recording);
  const listFile = join(work, "frames.txt");
  writeFileSync(listFile, list.text);
  const speed = list.seconds > MAX_SECONDS - FADE ? (MAX_SECONDS - FADE) / list.seconds : 1;
  const main = list.seconds * speed;
  const hold = Math.max(0, MIN_SECONDS - FADE - main);
  const total = main + hold;
  const scale = `scale=${VIDEO.width}:${VIDEO.height}:flags=lanczos,setsar=1,format=yuv420p`;
  const filter = [
    `[0:v]setpts=${speed.toFixed(5)}*PTS,fps=${VIDEO.fps},${scale},tpad=stop_mode=clone:stop_duration=${(hold + FADE).toFixed(3)}[a]`,
    `[1:v]fps=${VIDEO.fps},${scale}[b]`,
    `[a][b]xfade=transition=fade:duration=${FADE}:offset=${total.toFixed(3)}[v]`,
  ].join(";");
  let size = 0;
  for (const crf of CRF) {
    rmSync(out, { force: true });
    const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      listFile,
      "-loop",
      "1",
      "-t",
      String(FADE + 0.2),
      "-i",
      list.first!,
      "-filter_complex",
      filter,
      "-map",
      "[v]",
      "-an",
      "-c:v",
      "libvpx-vp9",
      "-b:v",
      "0",
      "-crf",
      String(crf),
      "-row-mt",
      "1",
      "-deadline",
      "good",
      "-cpu-used",
      "2",
      "-g",
      "250",
      "-threads",
      "4",
      "-metadata",
      "title=",
      "-map_metadata",
      "-1",
      out,
    ];
    const r = spawnSync("ffmpeg", args, { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr.slice(0, 400)}`);
    size = statSync(out).size;
    if (size <= maxBytes) return { seconds: total + FADE, size, crf, speed };
  }
  throw new Error(`the loop is ${Math.round(size / 1024)} KB even at CRF ${CRF.at(-1)} (budget ${Math.round(maxBytes / 1024)} KB)`);
}

// The still: a screenshot at 2x as WebP (sharp); a lower quality when it
// is over `maxBytes`.
export async function encodeStill(png: Buffer, out: string, maxBytes: number) {
  const sharp = (await import("sharp")).default;
  let size = 0;
  for (const quality of [84, 78, 72, 64]) {
    await sharp(png).resize(STILL.width, STILL.height, { fit: "cover" }).webp({ quality, effort: 6, smartSubsample: true }).toFile(out);
    size = statSync(out).size;
    if (size <= maxBytes) return { size, quality };
  }
  throw new Error(`the still is ${Math.round(size / 1024)} KB even at quality 64 (budget ${Math.round(maxBytes / 1024)} KB)`);
}

// ---- a visible pointer
// Headless Chromium draws no mouse pointer, so a demo would change as if by
// itself. An arrow follows Playwright's mouse and rings on a click –
// added through DevTools (not the page's own scripts), positioned through
// CSSOM (no style attribute in the page's HTML).
// A string, not a function: the bundler's helpers (tsx) would not exist in
// the page.
const POINTER_SCRIPT = `(() => {
  if (document.getElementById("demo-pointer")) return;
  const ns = "http://www.w3.org/2000/svg";
  const pointer = document.createElement("div");
  pointer.id = "demo-pointer";
  const s = pointer.style;
  Object.assign(s, { position: "fixed", left: "0", top: "0", width: "22px", height: "22px", zIndex: "2147483647",
    pointerEvents: "none", transform: "translate(-100px, -100px)", filter: "drop-shadow(0 1px 2px rgba(0,0,0,.35))" });
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 22 22");
  svg.setAttribute("width", "22");
  svg.setAttribute("height", "22");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M3 2 L3 17 L7.2 13.2 L10 19.5 L12.6 18.4 L9.9 12.2 L15.5 12.2 Z");
  path.setAttribute("fill", "#111");
  path.setAttribute("stroke", "#fff");
  path.setAttribute("stroke-width", "1.4");
  path.setAttribute("stroke-linejoin", "round");
  svg.appendChild(path);
  pointer.appendChild(svg);
  document.documentElement.appendChild(pointer);
  addEventListener("pointermove", (e) => { s.transform = "translate(" + (e.clientX - 3) + "px, " + (e.clientY - 2) + "px)"; }, true);
  addEventListener("pointerdown", (e) => {
    const ring = document.createElement("div");
    const r = ring.style;
    Object.assign(r, { position: "fixed", left: (e.clientX - 14) + "px", top: (e.clientY - 14) + "px", width: "28px", height: "28px",
      borderRadius: "50%", border: "2px solid rgba(59,130,246,.85)", background: "rgba(59,130,246,.18)", zIndex: "2147483646",
      pointerEvents: "none", transition: "transform .45s ease-out, opacity .45s ease-out", transform: "scale(.4)" });
    document.documentElement.appendChild(ring);
    requestAnimationFrame(() => requestAnimationFrame(() => { r.transform = "scale(1.3)"; r.opacity = "0"; }));
    setTimeout(() => ring.remove(), 600);
  }, true);
})()`;
export async function installPointer(page: Page) {
  await page.evaluate(POINTER_SCRIPT);
}

// Moves the mouse along an eased path to the middle of `target` (or a
// point), so the pointer glides instead of jumping.
let last = { x: VIEWPORT.width * 0.62, y: VIEWPORT.height * 0.72 };
export function resetPointer() {
  last = { x: VIEWPORT.width * 0.62, y: VIEWPORT.height * 0.72 };
}
export async function glideTo(page: Page, target: Locator | Point, { ms = 450, dx = 0.5, dy = 0.5 } = {}) {
  let to: Point;
  if ("x" in target) to = target;
  else {
    await target.waitFor({ state: "visible" });
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    if (!box) throw new Error("target not on screen");
    to = { x: box.x + box.width * dx, y: box.y + box.height * dy };
  }
  const from = last;
  const steps = Math.max(6, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    await page.mouse.move(from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e);
    await page.waitForTimeout(ms / steps / 2);
  }
  last = to;
  return to;
}
export async function clickOn(page: Page, target: Locator | { x: number; y: number }, options: { ms?: number; dx?: number; dy?: number; pause?: number } = {}) {
  await glideTo(page, target, options);
  await page.waitForTimeout(90);
  await page.mouse.down();
  await page.waitForTimeout(70);
  await page.mouse.up();
  await page.waitForTimeout(options.pause ?? 250);
}
// A drag along points (drawing on a canvas, moving a card).
export async function dragAlong(page: Page, points: { x: number; y: number }[], { stepMs = 14 } = {}) {
  await glideTo(page, points[0], { ms: 300 });
  await page.mouse.down();
  for (const p of points.slice(1)) {
    await page.mouse.move(p.x, p.y);
    await page.waitForTimeout(stepMs);
  }
  await page.mouse.up();
  last = points[points.length - 1];
}
