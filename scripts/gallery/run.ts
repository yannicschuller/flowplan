// The UI gallery: every page, dialog, menu and popover of the app as
// screenshots on one local HTML page, to spot quickly where something does
// not fit. Development only – nothing of it is served by the app.
//
//   pnpm run gallery                        all scenes, desktop and phone, light and dark
//   pnpm run gallery --only dialogs       scenes whose id, title or group contains "dialogs"
//   pnpm run gallery --scene home,inbox   exactly these scenes (ids)
//   pnpm run gallery --phone --dark       one variant
//   pnpm run gallery --url http://127.0.0.1:3000   a running (dev) server instead
//   pnpm run gallery --webp --compare https://gallery.flowplan.org --cname gallery.flowplan.org
//                                           the nightly site (.github/workflows/gallery.yml)
//
// See CONTRIBUTING.md ("UI gallery") for all flags.
import { errorMessage } from "../../modules/platform/error-message";
import { request, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
// @ts-ignore – plain JavaScript modules
import { hasBuild, startProductionServer } from "../production-server.mjs";
// @ts-ignore
import { launchChromium } from "../chromium.mjs";
import { FIXED_TIME } from "../../tests/visual/shared";
import { SCENES } from "./scenes";
import { commandFor, seedGallery } from "./seed";
import { galleryMailEnv, startGalleryMail } from "./mail-seed";
import { jsonMembers, parsedJson } from "../../modules/shared/json-value";
import { writeReport, type Shot } from "./report";
import { compareWithPrevious, processShots, writeSiteFiles } from "./site";
import type { Manifest } from "./compare";
import { GROUPS, type Device, type Ids, type Scene, type SceneContext, type Theme, type Variant } from "./types";

const root = process.cwd();
const adminSettings = z.object({ settings: z.record(z.string(), parsedJson).optional() });

type Options = {
  only: string[];
  scenes: string[];
  dist: string;
  devices: Device[];
  themes: Theme[];
  concurrency: number;
  out: string;
  url?: string;
  build: boolean;
  open: boolean;
  list: boolean;
  serve: boolean;
  session?: string;
  webp: boolean;
  compare?: string;
  cname?: string;
};

function parseArgs(argv: string[]): Options {
  const o: Options = { only: [], scenes: [], dist: "dist", devices: [], themes: [], concurrency: 4, out: "gallery-out", build: false, open: false, list: false, serve: false, webp: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--only") o.only.push(...value().split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
    else if (a === "--scene") o.scenes.push(...value().split(",").map((s) => s.trim()).filter(Boolean));
    else if (a === "--dist") o.dist = value();
    else if (a === "--desktop" || a === "--phone") o.devices.push(a === "--desktop" ? "desktop" : "phone");
    else if (a === "--light" || a === "--dark") o.themes.push(a === "--light" ? "light" : "dark");
    else if (a === "--concurrency" || a === "-j") o.concurrency = Math.max(1, Number(value()) || 1);
    else if (a === "--out") o.out = value();
    else if (a === "--url" || a === "--dev") o.url = value().replace(/\/$/, "");
    else if (a === "--build") o.build = true;
    else if (a === "--open") o.open = true;
    else if (a === "--list") o.list = true;
    else if (a === "--serve") o.serve = true;
    else if (a === "--session") o.session = value();
    else if (a === "--webp") o.webp = true;
    else if (a === "--compare") o.compare = value();
    else if (a === "--cname") o.cname = value();
    else if (a === "--help" || a === "-h") {
      console.log(HELP);
      process.exit(0);
    } else throw new Error(`Unknown option ${a} (see --help)`);
  }
  if (!o.devices.length) o.devices = ["desktop", "phone"];
  if (!o.themes.length) o.themes = ["light", "dark"];
  return o;
}

const HELP = `pnpm run gallery [options]

  --only <text>       only scenes whose id, title or group contains <text> (repeatable, comma-separated)
  --scene <id>        only the scenes with exactly these ids (repeatable, comma-separated; the PR screenshots)
  --dist <dir>        the build to start: dist (pnpm run build, default) or dist-e2e (pnpm run build:e2e, as the
                      browser specs' CI build); a build other than dist is never built here
  --desktop, --phone  only these devices (default both)
  --light, --dark     only these themes (default both)
  --concurrency <n>   scenes in parallel (default 4)
  --out <dir>         output directory (default gallery-out/)
  --url <origin>      use a running server (e.g. pnpm run dev) instead of the production build;
                      signs up a new account there (sign-up must be open; admin scenes need an admin)
  --dev <origin>      same as --url
  --build             run \`pnpm run build\` first even if a build exists
  --open              open the gallery in the browser when done
  --list              list the scenes and exit
  --serve             only start the server and seed it, write <out>/session.json and wait (Ctrl-C ends it)
  --session <file>    reuse such a session: no server start, no seeding – quick runs while writing a scene
  --webp              full screenshots as WebP instead of PNG (the published site; thumbnails are always WebP)
  --compare <src>     compare with a previous run: its site (https://gallery.flowplan.org) or output directory;
                      the "Changed" view lists what differs
  --cname <domain>    write CNAME and a robots.txt that keeps search engines out (GitHub Pages)`;

export const VARIANTS: Variant[] = [
  { id: "desktop-light", device: "desktop", theme: "light" },
  { id: "desktop-dark", device: "desktop", theme: "dark" },
  { id: "phone-light", device: "phone", theme: "light" },
  { id: "phone-dark", device: "phone", theme: "dark" },
];

const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
// iPhone 15-sized.
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

type Session = { origin: string; ids: Ids; storageState: Awaited<ReturnType<BrowserContext["storageState"]>> };

// A scene's steps; the whole job – its own browser context, the steps, the
// screenshot (15 s) – gets a little more. Past JOB_TIMEOUT the job is given
// up as failed, whatever hangs.
const SCENE_TIMEOUT = 45_000;
const JOB_TIMEOUT = SCENE_TIMEOUT + 45_000;
const MAX_RELAUNCHES = 3;

// `work`, or an error after `ms` – the timer does not outlive it.
function withDeadline<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

// The gallery is recorded in English only (#438) – the interface and the
// seeded example content (seed.ts): it is read by people who do not speak
// German (vote.flowplan.org). German is checked by hand where it matters
// (the design-review skill). The scenes click by the English texts of the
// t("Deutsch", "English") pairs.
const LANGUAGE = {
  locale: "en-US",
  acceptLanguage: "en-US,en;q=0.9",
  processEnv: { LANG: "en_US.UTF-8", LANGUAGE: "en", LC_ALL: "en_US.UTF-8" },
};

function matches(scene: Scene, only: string[]) {
  if (!only.length) return true;
  const hay = `${scene.id} ${scene.title} ${scene.group}`.toLowerCase();
  return only.some((o) => hay.includes(o));
}

function git(args: string[]) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

async function ensureBuild(force: boolean, distDir: string) {
  if (distDir !== "dist") {
    if (!hasBuild(distDir)) throw new Error(`No build in ${distDir} (pnpm run build:e2e for dist-e2e)`);
    return;
  }
  if (hasBuild() && !force) {
    // A hint when the build is older than the last commit.
    const built = statSync(join(root, "dist/server.js")).mtimeMs;
    const committed = Number(git(["log", "-1", "--format=%ct"])) * 1000;
    if (committed && built < committed)
      console.log("Note: the production build is older than the last commit – pass --build to rebuild it.");
    return;
  }
  console.log("Building the app (pnpm run build) – once; later runs reuse dist/ …");
  const code = await new Promise<number>((done) => {
    const child = spawn(process.platform === "win32" ? "pnpm.cmd" : "pnpm", ["run", "build"], { cwd: root, stdio: "inherit" });
    child.on("exit", (c) => done(c ?? 1));
  });
  if (code !== 0) throw new Error("pnpm run build failed");
}

function shortError(cause: unknown) {
  const text = String(errorMessage(cause) || cause)
    .replace(new RegExp(String.raw`\u001b\[[0-9;]*m`, "g"), "")
    .trim();
  const lines = text.split("\n").filter((l) => l.trim());
  // Playwright's first line plus the locator it waited for.
  const locator = lines.find((l) => /waiting for|locator\(|getBy/.test(l) && l !== lines[0]);
  return [lines[0], locator?.trim()].filter(Boolean).join(" — ").slice(0, 500);
}

// Until nothing loads any more (documents keep a live connection open, so
// "idle" may never come: at most a moment), the web fonts are there and
// layout has been painted.
async function settlePage(page: Page, idle = 2500) {
  if (idle) await Promise.allSettled([page.waitForLoadState("networkidle", { timeout: idle })]);
  await Promise.allSettled([page.evaluate(() => document.fonts.ready)]);
  await Promise.allSettled([
    page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))),
  ]);
}

// A promise a scene left behind (it failed before awaiting it) must not end
// the run: the scene is a red card already, the others go on.
process.on("unhandledRejection", (error) => console.warn(`Gallery: a scene left a failed promise behind – ${shortError(error)}`));

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const unknown = options.scenes.filter((id) => !SCENES.some((s) => s.id === id));
  if (unknown.length) throw new Error(`--scene: no scene ${unknown.join(", ")} (see --list)`);
  // The mail scenes need the e2e build's fake mail server (mail-seed.ts).
  const e2e = options.dist === "dist-e2e" && !options.url && !options.session;
  const scenes = SCENES.filter((s) => matches(s, options.only) && (!options.scenes.length || options.scenes.includes(s.id)) && (!s.e2eBuild || e2e));
  const variants = VARIANTS.filter((v) => options.devices.includes(v.device) && options.themes.includes(v.theme));
  if (options.list) {
    for (const s of scenes) console.log(`${s.group.padEnd(20)} ${s.id.padEnd(36)} ${s.title}`);
    console.log(`${scenes.length} scenes`);
    return;
  }
  if (!scenes.length) throw new Error(`No scene matches ${[...options.only, ...options.scenes].join(", ")} (see --list)`);
  const started = Date.now();
  const out = resolve(root, options.out);
  const shotsDir = join(out, "shots");
  if (!options.serve) {
    for (const dir of ["shots", "thumbs", "before"]) rmSync(join(out, dir), { recursive: true, force: true });
    mkdirSync(shotsDir, { recursive: true });
  }
  const session: Session | null = options.session ? JSON.parse(readFileSync(options.session, "utf8")) : null;

  let server: { origin: string; data?: string; stop: () => Promise<void> } | null = null;
  let origin = session?.origin || options.url;
  if (!origin) {
    await ensureBuild(options.build, options.dist);
    console.log("Starting the production server with an empty data directory …");
    // The e2e build: a fake mail server for the mail scenes, which the
    // relay of that build reaches (scripts/gallery/mail-seed.ts).
    const mail = e2e && scenes.some((s) => s.e2eBuild) ? await startGalleryMail() : null;
    server = await startProductionServer({ distDir: options.dist, env: { SPACE_GIT_EXPORT: "true", ...(mail ? galleryMailEnv() : {}) } });
    if (mail) {
      const stop = server!.stop;
      server!.stop = async () => {
        await mail.close();
        await stop();
      };
    }
    origin = server!.origin;
  }
  let browser: Browser | null = null;
  const stopAll = async () => {
    await Promise.allSettled([browser?.close()]);
    await Promise.allSettled([server?.stop()]);
  };
  if (!options.serve) process.once("SIGINT", async () => {
    await stopAll();
    process.exit(130);
  });
  try {
    const api = await request.newContext({
      baseURL: origin,
      extraHTTPHeaders: { "Accept-Language": LANGUAGE.acceptLanguage },
      ...(!!session && { storageState: session.storageState }),
    });
    if (!session) console.log(`Seeding the gallery account on ${origin} …`);
    const ids: Ids = session ? session.ids : await seedGallery(api, origin!, { fresh: !options.url, dataDir: server?.data });
    const storageState = await api.storageState();
    if (options.serve) {
      mkdirSync(out, { recursive: true });
      const file = join(out, "session.json");
      writeFileSync(file, JSON.stringify({ origin, ids, storageState } satisfies Session));
      console.log(`Serving ${origin}. Run scenes against it with --session ${file}; Ctrl-C ends the server.`);
      await new Promise<void>((done) => {
        process.once("SIGTERM", done);
        process.once("SIGINT", done);
      });
      return;
    }
    const command = commandFor(api, origin!);
    let htmlState: ((html: string) => Uint8Array) | null = null;
    const fixture: SceneContext["fixture"] = async ({ title = "Draft", kind = "document", html } = {}) => {
      const { id } = await command({ action: "page.create", workspaceId: ids.workspaceId, spaceId: ids.spaceId, parentId: ids.sandboxId, kind, title });
      if (html) {
        htmlState ??= (await import("../../modules/document-model/document-server")).htmlState;
        const { generation } = await (await api.get(`/api/pages/${id}`)).json();
        await command({ action: "document.sync", pageId: id, generation, update: Buffer.from(htmlState!(html)).toString("base64") });
      }
      return id;
    };

    // An English browser, not only English pages: Playwright's `locale` sets
    // navigator.language and Accept-Language, but Chromium draws native
    // fields (the "mm/dd/yyyy" of <input type="date">) in the language of
    // the browser itself, which on Linux comes from the process locale.
    const launch = async () => {
      const launched = await launchChromium({ env: { ...process.env, ...LANGUAGE.processEnv } });
      if (!launched.browser) throw new Error(`No Chromium starts: ${launched.error}. Run \`pnpm exec playwright install chromium\`.`);
      return launched.browser;
    };
    browser = await launch();
    // A browser that crashed (out of memory, a killed process) is started
    // again for the scenes still to come – a few times at most – instead of
    // failing every scene after it or ending the run.
    let relaunches = 0;
    let relaunching: Promise<Browser> | null = null;
    const liveBrowser = async () => {
      if (browser!.isConnected()) return browser!;
      if (!relaunching) {
        if (relaunches >= MAX_RELAUNCHES) throw new Error(`Chromium stopped and was restarted ${MAX_RELAUNCHES} times already`);
        relaunches++;
        console.warn(`Chromium stopped – starting it again (${relaunches}/${MAX_RELAUNCHES}) …`);
        relaunching = launch().then((b) => (browser = b)).finally(() => (relaunching = null));
      }
      return await relaunching;
    };

    const jobs: { scene: Scene; variant: Variant }[] = [];
    for (const scene of scenes)
      for (const variant of variants) if (!scene.devices || scene.devices.includes(variant.device)) jobs.push({ scene, variant });
    console.log(`${scenes.length} scenes × variants = ${jobs.length} screenshots, ${options.concurrency} at a time`);

    const shots: Shot[] = [];
    let done = 0;
    // One screenshot: a context of its own, the scene's steps (at most
    // SCENE_TIMEOUT), the screenshot of whatever is on screen then.
    // `result` is filled as it goes, so a job cut off by JOB_TIMEOUT still
    // reports what it got to.
    type Result = { error?: string; pageErrors: string[]; path: string; context?: BrowserContext; givenUp?: boolean };
    const shoot = async ({ scene, variant }: (typeof jobs)[number], file: string, result: Result) => {
      const phone = variant.device === "phone";
      const context = await (await liveBrowser()).newContext({
        ...(phone ? PHONE : DESKTOP),
        ...(!!scene.viewport && { viewport: scene.viewport }),
        colorScheme: variant.theme,
        reducedMotion: "reduce",
        locale: LANGUAGE.locale,
        timezoneId: "Europe/Berlin",
        extraHTTPHeaders: { "Accept-Language": LANGUAGE.acceptLanguage },
        storageState: scene.signedOut ? { cookies: [], origins: [] } : storageState,
      });
      result.context = context;
      // Started only after the job was given up: nobody closes it otherwise.
      if (result.givenUp) {
        await Promise.allSettled([context.close()]);
        return;
      }
      context.setDefaultTimeout(10_000);
      const page = await context.newPage();
      page.on("pageerror", (e) => result.pageErrors.push(e.message.split("\n")[0]));
      const ctx: SceneContext = {
        origin: origin!,
        ids,
        variant,
        phone,
        command,
        api,
        fixture,
        settle: () => settlePage(page),
        open: async (path: string) => {
          if (!scene.realTime) await page.clock.setFixedTime(FIXED_TIME);
          await page.goto(path.startsWith("#") ? `${origin}/${path}` : `${origin}${path}`);
          if (path.startsWith("#")) await page.locator(".sidebar").first().waitFor({ state: "attached" });
          await settlePage(page);
        },
      };
      if (typeof scene.path === "function") result.path = scene.path(ctx);
      try {
        await withDeadline(
          (async () => {
            if (scene.path) await ctx.open(result.path);
            else if (!scene.realTime) await page.clock.setFixedTime(FIXED_TIME);
            await scene.steps?.(page, ctx);
            // Popovers place themselves a frame after they open.
            await settlePage(page, scene.steps ? 1000 : 0);
            await page.waitForTimeout(200);
          })(),
          SCENE_TIMEOUT,
          `Scene timed out after ${SCENE_TIMEOUT / 1000}s`,
        );
      } catch (e) {
        result.error = shortError(e);
      }
      try {
        await page.screenshot({ path: join(shotsDir, file), animations: "disabled", caret: "hide", fullPage: !!scene.fullPage, timeout: 15_000 });
      } catch (e) {
        result.error ??= `Screenshot failed: ${shortError(e)}`;
      }
    };
    const runJob = async (job: (typeof jobs)[number]) => {
      const { scene, variant } = job;
      const t0 = Date.now();
      const file = `${scene.id}--${variant.id}.png`;
      const result: Result = { pageErrors: [], path: scene.path instanceof Function ? "" : (scene.path ?? "") };
      // Every step of a job is bounded – starting the context, the steps, the
      // screenshot, closing – so one that never returns (a stuck browser, a
      // request without an answer) shows as a red card and the run goes on
      // instead of waiting until the CI job is killed.
      try {
        await withDeadline(shoot(job, file, result), JOB_TIMEOUT, `Scene did not finish within ${JOB_TIMEOUT / 1000}s`);
      } catch (e) {
        result.givenUp = true;
        result.error ??= shortError(e);
      }
      // Closing also stops what a timed-out scene still had running. Route
      // handlers still waiting on route.fetch() would otherwise throw
      // "Request context disposed" outside any await and end the whole run
      // (the scenes after it never rendered); unrouting first lets them go.
      if (result.context) {
        await Promise.allSettled([...result.context.pages(), result.context].map((routed) => routed.unrouteAll({ behavior: "ignoreErrors" })));
        await Promise.allSettled([withDeadline(result.context.close(), 10_000, "close")]);
      }
      const shot: Shot = {
        scene: scene.id,
        group: scene.group,
        title: scene.title,
        path: result.path,
        variant: variant.id,
        file: existsSync(join(shotsDir, file)) ? `shots/${file}` : "",
        error: result.error,
        pageErrors: [...new Set(result.pageErrors)].slice(0, 5),
        ms: Date.now() - t0,
      };
      shots.push(shot);
      done++;
      const mark = shot.error ? "✗" : "✓";
      console.log(`${mark} [${done}/${jobs.length}] ${scene.id} (${variant.id}) ${((Date.now() - t0) / 1000).toFixed(1)}s${shot.error ? ` – ${shot.error}` : ""}`);
    };
    const runAll = async (list: typeof jobs) => {
      const queue = [...list];
      await Promise.all(
        Array.from({ length: Math.min(options.concurrency, queue.length) }, async () => {
          for (let job = queue.shift(); job; job = queue.shift()) await runJob(job);
        }),
      );
    };
    // Scenes with instance settings of their own (Scene.instanceSettings,
    // e.g. the mail client) run after all others, one set at a time, with
    // those settings switched on only meanwhile – no other screenshot shows
    // what they switch on.
    await runAll(jobs.filter((j) => !j.scene.instanceSettings));
    const sets = [...new Set(jobs.filter((j) => j.scene.instanceSettings).map((j) => JSON.stringify(j.scene.instanceSettings)))];
    for (const set of sets) {
      const settings = jsonMembers(parsedJson.parse(JSON.parse(set)));
      const before = adminSettings.parse(await (await api.get("/api/admin")).json().catch(() => ({}))).settings ?? {};
      const restore = Object.fromEntries(Object.keys(settings).flatMap((k) => (k in before ? [[k, before[k]]] : [])));
      await command({ action: "admin.settings", settings }).catch((e) => console.warn(`Gallery: settings for ${set} not applied (${String(e.message).slice(0, 120)})`));
      try {
        await runAll(jobs.filter((j) => JSON.stringify(j.scene.instanceSettings) === set));
      } finally {
        await command({ action: "admin.settings", settings: restore }).catch((e) => console.warn(`Gallery: settings not restored (${String(e.message).slice(0, 120)})`));
      }
    }
    await api.dispose();

    const order = new Map(jobs.map((j, i) => [`${j.scene.id}--${j.variant.id}`, i]));
    shots.sort((a, b) => order.get(`${a.scene}--${a.variant}`)! - order.get(`${b.scene}--${b.variant}`)!);
    console.log(options.webp ? "Thumbnails and WebP images …" : "Thumbnails …");
    const entries = await processShots(out, shots, { webp: options.webp });
    const changes = await compareWithPrevious(out, entries, options.compare);
    if (changes.note) console.log(changes.note);
    const seconds = Math.round((Date.now() - started) / 1000);
    const commit = git(["rev-parse", "HEAD"]);
    const dirty = git(["status", "--porcelain", "--untracked-files=no"]) ? "+changes" : "";
    const manifest: Manifest = {
      format: 1,
      generated: new Date().toISOString(),
      commit: commit ? `${commit}${dirty}` : "unknown",
      commitShort: commit ? `${commit.slice(0, 8)}${dirty}` : "unknown",
      branch: git(["rev-parse", "--abbrev-ref", "HEAD"]),
      version: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version,
      seconds,
      server: options.url ? "running server" : session ? "session" : "production build",
      variants: variants.map((v) => v.id),
      groups: GROUPS,
      shots: entries,
      changes,
    };
    const index = writeReport(out, manifest);
    if (options.cname) writeSiteFiles(out, options.cname);
    rmSync(join(out, "results.json"), { force: true });
    const failed = shots.filter((s) => s.error);
    console.log(`\n${shots.length} screenshots of ${scenes.length} scenes in ${seconds}s, ${failed.length} failed.`);
    console.log(`Gallery: ${index}`);
    if (options.open) {
      const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
      spawn(opener, [index], { detached: true, stdio: "ignore" }).unref();
    }
  } finally {
    await stopAll();
  }
}

// Exit at once: modules the fixtures load (happy-dom for documents) may keep
// timers running.
main().then(() => process.exit(0), (error) => {
  console.error(String(error?.stack || error));
  process.exit(1);
});
