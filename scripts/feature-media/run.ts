// The pictures of the building blocks (#837, epic #835): for every block a
// scripted demo (scripts/feature-media/demos.ts) runs on a production build
// with fixed example content and a fixed clock, and becomes a still
// (WebP, 1280×800) and a 4–6 s silent loop (VP9 WebM, 960×600), in light
// and dark, in German and English – public/features/<language>/<id>[-dark].
// Then modules/feature-modules/feature-media.ts (FEATURE_MEDIA) and feature-catalog.json are
// written to list exactly the files there are.
//
//   pnpm run feature-media                        every block, both languages, light and dark
//   pnpm run feature-media --only flashcards,journal --lang en --theme dark
//   pnpm run feature-media --check             only check files, list, catalogue and budget (exit 1)
//   pnpm run feature-media --review <dir>      also a contact sheet and three sample loops there
//
// Needs a standalone build (`pnpm run build:e2e` → dist-e2e, or `pnpm run
// build` → dist; --dist picks one), ffmpeg with libvpx-vp9 on the PATH and
// Chromium (scripts/chromium.mjs). No network: everything the demos show
// is made on the throwaway server, AI answers come from a local stand-in.
// See CONTRIBUTING.md ("Feature media").
import { z } from "zod";
import { errorMessage } from "../../modules/platform/error-message";
import { request, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
// @ts-ignore – plain JavaScript modules
import { ACCOUNT, hasBuild, seedAccount, startProductionServer } from "../production-server.mjs";
// @ts-ignore
import { launchChromium } from "../chromium.mjs";
import { FIXED_TIME } from "../../tests/visual/shared";
import { FEATURE_BLOCKS, type BlockId } from "../../modules/feature-modules/feature-blocks";
import { MEDIA_LOCALES, MEDIA_THEMES, STILL_MAX_BYTES, VIDEO_MAX_BYTES, featureStill, featureVideo, type MediaLocale, type MediaTheme } from "../../modules/feature-modules/feature-media";
import { DEMOS } from "./demos";
import { checkFeatureMedia, completeBlocks, kb, withMediaList } from "./check";
import { SCALE, VIEWPORT, encodeLoop, encodeStill, hasFfmpeg, installPointer, resetPointer, startScreencast } from "./record";
import type { Demo, DemoContext, DemoIds } from "./types";
import { startDemoAi } from "./ai-stand-in";
import type { JsonValue } from "../../modules/shared/json-value";

const root = process.cwd();

type Options = { check: boolean; only: string[]; langs: MediaLocale[]; themes: MediaTheme[]; dist?: string; review?: string; keepFrames: boolean; list: boolean };
function parseArgs(argv: string[]): Options {
  const o: Options = { check: false, only: [], langs: [], themes: [], keepFrames: false, list: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--check") o.check = true;
    else if (a === "--only") o.only.push(...value().split(",").map((s) => s.trim()).filter(Boolean));
    else if (a === "--lang") {
      const langs = z.array(z.enum(MEDIA_LOCALES)).safeParse(value().split(","));
      if (!langs.success) throw new Error(`--lang: one of ${MEDIA_LOCALES.join(", ")}`);
      o.langs.push(...langs.data);
    } else if (a === "--theme") {
      const themes = z.array(z.enum(MEDIA_THEMES)).safeParse(value().split(","));
      if (!themes.success) throw new Error("--theme: light or dark");
      o.themes.push(...themes.data);
    }
    else if (a === "--dist") o.dist = value();
    else if (a === "--review") o.review = value();
    else if (a === "--keep-frames") o.keepFrames = true;
    else if (a === "--list") o.list = true;
    else if (a === "--help" || a === "-h") {
      console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).slice(0, 22).join("\n"));
      process.exit(0);
    } else throw new Error(`Unknown option ${a} (see --help)`);
  }
  if (!o.langs.length) o.langs = [...MEDIA_LOCALES];
  if (!o.themes.length) o.themes = [...MEDIA_THEMES];
  for (const id of o.only) if (!DEMOS.some((d) => d.id === id)) throw new Error(`--only: no demo "${id}" (see --list)`);
  return o;
}

function check(): boolean {
  const report = checkFeatureMedia(root);
  const videos = report.files.filter((f) => f.path.endsWith(".webm"));
  const stills = report.files.filter((f) => f.path.endsWith(".webp"));
  const sum = (xs: { bytes: number }[]) => xs.reduce((s, f) => s + f.bytes, 0);
  console.log(
    `${report.blocks.length}/${FEATURE_BLOCKS.length} blocks with media; ${stills.length} stills (${kb(sum(stills))}, largest ${kb(Math.max(0, ...stills.map((f) => f.bytes)))}), ` +
      `${videos.length} loops (${kb(sum(videos))}, largest ${kb(Math.max(0, ...videos.map((f) => f.bytes)))}); together ${kb(report.total)}.`,
  );
  for (const p of report.problems) console.error(`✗ ${p}`);
  if (!report.problems.length) console.log("Feature media are complete and within budget.");
  return !report.problems.length;
}

const LANGUAGE = {
  de: { locale: "de-DE", accept: "de-DE,de;q=0.9", env: { LANG: "de_DE.UTF-8", LANGUAGE: "de", LC_ALL: "de_DE.UTF-8" } },
  en: { locale: "en-US", accept: "en-US,en;q=0.9", env: { LANG: "en_US.UTF-8", LANGUAGE: "en", LC_ALL: "en_US.UTF-8" } },
} satisfies Record<MediaLocale, { locale: string; accept: string; env: Record<string, string> }>;

async function settlePage(page: Page, idle = 2500) {
  await Promise.allSettled([page.waitForLoadState("networkidle", { timeout: idle })]);
  await Promise.allSettled([page.evaluate(() => document.fonts.ready)]);
  await Promise.allSettled([page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))]);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.list) {
    for (const d of DEMOS) console.log(`${d.id.padEnd(14)} ${d.shows}`);
    return;
  }
  if (options.check) process.exit(check() ? 0 : 1);
  if (!hasFfmpeg()) throw new Error("ffmpeg is not on the PATH (with libvpx-vp9) – install it (apt install ffmpeg, brew install ffmpeg).");
  const dist = options.dist ?? (hasBuild("dist-e2e") ? "dist-e2e" : "dist");
  if (!hasBuild(dist)) throw new Error(`No standalone build in ${dist} – run \`pnpm run build:e2e\` (or \`pnpm run build\`) first.`);
  const demos = DEMOS.filter((d) => !options.only.length || options.only.includes(d.id));
  const work = mkdtempSync(join(tmpdir(), "feature-media-"));
  const failed: string[] = [];
  const done: { id: BlockId; lang: MediaLocale; theme: MediaTheme; seconds: number; video: number; still: number }[] = [];
  const ai = await startDemoAi();
  try {
    for (const lang of options.langs) {
      console.log(`\n${lang}: starting the production build (${dist}) with an empty data directory …`);
      // The server's clock starts at FIXED_TIME too (./server-clock.cjs).
      const clock = join(root, "scripts/feature-media/server-clock.cjs");
      const serverEpoch = Date.now();
      const server = await startProductionServer({
        distDir: dist,
        env: { FLOWPLAN_DEMO_NOW: FIXED_TIME.toISOString(), NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${clock}`.trim() },
      });
      let browser: Browser | null = null;
      try {
        const origin: string = server.origin;
        const L = LANGUAGE[lang];
        const api = await request.newContext({ baseURL: origin, extraHTTPHeaders: { "Accept-Language": L.accept, origin } });
        const base = await seedAccount(api, origin, ACCOUNT, { language: lang });
        const command = async (data: Record<string, JsonValue | undefined>) => {
          const response = await api.post("/api/command", { headers: { origin }, data });
          if (!response.ok()) throw new Error(`${String(data.action)}: ${response.status()} ${(await response.text()).slice(0, 300)}`);
          return response.json();
        };
        await Promise.allSettled([command({ action: "profile.settingsLevel", level: "expert" })]);
        const boot = await (await api.get("/api/bootstrap")).json();
        const ids: DemoIds = { userId: boot.user.id, ...base };
        const storage = await api.storageState();
        // Chromium's fake camera and microphone, allowed without asking:
        // the calls and guest-link demos join calls (no real devices).
        const launched = await launchChromium({ env: { ...process.env, ...L.env }, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
        if (!launched.browser) throw new Error(`No Chromium starts: ${launched.error}`);
        browser = launched.browser;
        for (const demo of demos)
          for (const theme of options.themes) {
            const label = `${demo.id} (${lang}, ${theme})`;
            const t0 = Date.now();
            try {
              const serverNow = () => FIXED_TIME.getTime() + (Date.now() - serverEpoch);
              const r = await recordOne(browser, demo, { lang, theme, origin, dataDir: server.data, api, command, ids, storage, ai, serverNow, work, keepFrames: options.keepFrames });
              done.push({ id: demo.id, lang, theme, ...r });
              console.log(`✓ ${label}: ${r.seconds.toFixed(1)} s, loop ${kb(r.video)}, still ${kb(r.still)} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
            } catch (e) {
              failed.push(label);
              console.error(`✗ ${label}: ${String(errorMessage(e) || e).split("\n").slice(0, 3).join(" ")}`);
            }
          }
        await api.dispose();
      } finally {
        await Promise.allSettled([browser?.close()]);
        await Promise.allSettled([server.stop()]);
      }
    }
  } finally {
    await ai.close();
    if (!options.keepFrames) rmSync(work, { recursive: true, force: true });
    else console.log(`Frames kept in ${work}`);
  }

  // The list and the catalogue follow the files.
  const file = join(root, "modules/feature-modules/feature-media.ts");
  const source = readFileSync(file, "utf8");
  const next = withMediaList(source, completeBlocks(root));
  if (next !== source) writeFileSync(file, next);
  const catalog = spawnSync(process.execPath, ["--import", "tsx", "scripts/feature-catalog.mjs"], { cwd: root, stdio: "inherit" });
  if (catalog.status !== 0) failed.push("pnpm run feature-catalog");
  if (options.review) await writeReview(resolve(root, options.review), done);
  const ok = spawnSync(process.execPath, ["--import", "tsx", "scripts/feature-media/run.ts", "--check"], { cwd: root, stdio: "inherit" }).status === 0;
  if (failed.length) console.error(`\n${failed.length} failed: ${failed.join(", ")}`);
  process.exit(failed.length || !ok ? 1 : 0);
}

type RecordOptions = {
  lang: MediaLocale;
  theme: MediaTheme;
  origin: string;
  dataDir: string;
  api: DemoContext["api"];
  command: DemoContext["command"];
  ids: DemoIds;
  storage: Awaited<ReturnType<BrowserContext["storageState"]>>;
  ai: DemoContext["ai"];
  serverNow: () => number;
  work: string;
  keepFrames: boolean;
};

async function recordOne(browser: Browser, demo: Demo, o: RecordOptions) {
  const L = LANGUAGE[o.lang];
  const localStorage = [
    { name: "flowplan-offline-offer", value: "never" },
    ...(demo.sidebar ? [] : [{ name: "flowplan-sidebar-collapsed", value: "1" }]),
  ];
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: SCALE,
    colorScheme: o.theme,
    reducedMotion: "no-preference",
    locale: L.locale,
    timezoneId: "Europe/Berlin",
    extraHTTPHeaders: { "Accept-Language": L.accept },
    storageState: {
      cookies: [...o.storage.cookies, ...(demo.sidebar ? [] : [{ name: "flowplan-layout", value: "0.0.0.1", domain: new URL(o.origin).hostname, path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" as const }])],
      origins: [{ origin: o.origin, localStorage }],
    },
  });
  context.setDefaultTimeout(15_000);
  const created: string[] = [];
  const dir = join(o.work, `${demo.id}-${o.lang}-${o.theme}`);
  mkdirSync(dir, { recursive: true });
  let stillPng: Buffer | null = null;
  let demoCtx: DemoContext | null = null;
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message.split("\n")[0]));
    if (demo.clockRuns) await page.clock.install({ time: FIXED_TIME });
    else await page.clock.setFixedTime(FIXED_TIME);
    const { htmlState } = await import("../../modules/document-model/document-server");
    const ctx: DemoContext = {
      lang: o.lang,
      theme: o.theme,
      origin: o.origin,
      dataDir: o.dataDir,
      ids: o.ids,
      api: o.api,
      tx: (de, en) => (o.lang === "de" ? de : en),
      ai: o.ai,
      state: {},
      serverNow: o.serverNow,
      command: o.command,
      fixture: async ({ kind = "document", title, html, parentId }) => {
        const { id } = await o.command({ action: "page.create", workspaceId: o.ids.workspaceId, spaceId: o.ids.spaceId, kind, title, ...(!!parentId && { parentId }) });
        created.push(id);
        if (html) await ctx.setHtml(id, html);
        return id;
      },
      setHtml: async (pageId, html) => {
        const { generation } = await (await o.api.get(`/api/pages/${pageId}`)).json();
        await o.command({ action: "document.sync", pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
      },
      open: async (path) => {
        await page.goto(path.startsWith("#") ? `${o.origin}/${path}` : `${o.origin}${path}`);
        if (path.startsWith("#")) await page.locator(".sidebar").first().waitFor({ state: "attached" });
        await settlePage(page);
        await installPointer(page);
      },
      settle: () => settlePage(page, 1500),
      still: async () => {
        await page.evaluate(() => document.getElementById("demo-pointer")?.style.setProperty("visibility", "hidden"));
        stillPng = await page.screenshot({ caret: "hide" });
        await page.evaluate(() => document.getElementById("demo-pointer")?.style.removeProperty("visibility"));
      },
    };
    demoCtx = ctx;
    resetPointer();
    await demo.prepare(page, ctx);
    await installPointer(page);
    await page.mouse.move(VIEWPORT.width * 0.62, VIEWPORT.height * 0.72);
    await page.waitForTimeout(300);
    const cast = await startScreencast(page, join(dir, "frames"));
    await page.waitForTimeout(400);
    await demo.play(page, ctx);
    await page.waitForTimeout(700);
    const recording = await cast.stop();
    if (!stillPng) await ctx.still();
    if (errors.length) console.warn(`  page errors: ${[...new Set(errors)].slice(0, 3).join(" | ")}`);
    const out = (path: string) => join(root, "public", path);
    mkdirSync(join(root, "public/features", o.lang), { recursive: true });
    const video = encodeLoop(recording, dir, out(featureVideo(demo.id, o.lang, o.theme)), VIDEO_MAX_BYTES);
    const still = await encodeStill(stillPng!, out(featureStill(demo.id, o.lang, o.theme)), STILL_MAX_BYTES);
    if (o.keepFrames) writeFileSync(join(dir, "still.png"), stillPng!);
    return { seconds: video.seconds, video: video.size, still: still.size };
  } catch (error) {
    // What was on screen, for --keep-frames.
    if (o.keepFrames) await Promise.allSettled([context.pages()[0]?.screenshot({ path: join(dir, "failed.png") })]);
    throw error;
  } finally {
    if (demoCtx && demo.after) await demo.after(demoCtx).catch((e) => console.warn(`  after: ${String(errorMessage(e) || e).split("\n")[0]}`));
    await Promise.allSettled([context.close()]);
    for (const id of created) await Promise.allSettled([o.command({ action: "page.delete", pageId: id })]);
    if (!o.keepFrames) rmSync(dir, { recursive: true, force: true });
  }
}

// For the maintainer's review: every still in one sheet (block × language
// × theme) and three loops.
async function writeReview(dir: string, done: { id: BlockId }[]) {
  mkdirSync(dir, { recursive: true });
  const sharp = (await import("sharp")).default;
  const W = 320,
    H = 200,
    LABEL = 22;
  const cells: { path: string; label: string }[] = [];
  for (const b of FEATURE_BLOCKS)
    for (const lang of MEDIA_LOCALES)
      for (const theme of MEDIA_THEMES) {
        const path = join(root, "public", featureStill(b.id, lang, theme));
        if (existsSync(path)) cells.push({ path, label: `${b.id} · ${lang} · ${theme}` });
      }
  const columns = 8;
  const rows = Math.ceil(cells.length / columns);
  const composite = [];
  for (const [i, c] of cells.entries()) {
    const x = (i % columns) * W,
      y = Math.floor(i / columns) * (H + LABEL);
    composite.push({ input: await sharp(c.path).resize(W, H).png().toBuffer(), left: x, top: y + LABEL });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${LABEL}"><rect width="100%" height="100%" fill="#f4f3ef"/><text x="6" y="16" font-family="sans-serif" font-size="13" fill="#222">${c.label}</text></svg>`;
    composite.push({ input: Buffer.from(svg), left: x, top: y });
  }
  if (cells.length)
    await sharp({ create: { width: columns * W, height: rows * (H + LABEL), channels: 3, background: "#ffffff" } })
      .composite(composite)
      .png({ compressionLevel: 9 })
      .toFile(join(dir, "contact-sheet.png"));
  for (const [id, lang, theme] of [
    ["flashcards", "en", "light"],
    ["whiteboards", "de", "dark"],
    ["workflows", "en", "dark"],
  ] as const) {
    const from = join(root, "public", featureVideo(id, lang, theme));
    if (existsSync(from)) copyFileSync(from, join(dir, `${id}-${lang}-${theme}.webm`));
  }
  console.log(`Review: ${dir} (${cells.length} stills, ${done.length} recorded now)`);
}

main().catch((error) => {
  console.error(String(error?.stack || error));
  process.exit(1);
});
