// The UI gallery: every page, dialog, menu and popover of the app as
// screenshots on one local HTML page, to spot quickly where something does
// not fit. Development only – nothing of it is served by the app.
//
//   npm run gallery                         all scenes, desktop and phone, light and dark
//   npm run gallery -- --only dialogs       scenes whose id, title or group contains "dialogs"
//   npm run gallery -- --scene home,inbox   exactly these scenes (ids)
//   npm run gallery -- --phone --dark       one variant
//   npm run gallery -- --url http://127.0.0.1:3000   a running (dev) server instead
//   npm run gallery -- --set states         the interface's states with an untidy workspace (scripts/gallery/states)
//   npm run gallery -- --axe axe.json --no-shots   axe-core over the scenes (scripts/gallery/axe-check.ts)
//   npm run gallery -- --webp --compare https://gallery.flowplan.org --cname gallery.flowplan.org
//                                           the nightly site (.github/workflows/gallery.yml)
//
// See CONTRIBUTING.md ("UI gallery") for all flags.
import { request, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
// @ts-ignore – plain JavaScript modules
import { hasBuild, startProductionServer } from "../production-server.mjs";
// @ts-ignore
import { launchChromium } from "../chromium.mjs";
import { FIXED_TIME } from "../../tests/visual/shared";
import { SCENES } from "./scenes";
import { commandFor, seedGallery } from "./seed";
import { galleryMailEnv, startGalleryMail } from "./mail-seed";
import { writeReport, type Shot } from "./report";
import { compareWithPrevious, processShots, writeSiteFiles } from "./site";
import type { Manifest } from "./compare";
import { runAxe, type AxeFinding } from "./axe";
import { GROUPS, type Device, type Ids, type Scene, type SceneContext, type SceneSet, type Theme, type Variant } from "./types";

const root = process.cwd();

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
  // Another set of scenes with a seed of its own (SETS).
  set?: string;
  // Every n-th scene, on several machines: "2/6".
  shard?: { index: number; count: number };
  // axe-core over every scene: the findings into this file.
  axe?: string;
  noShots: boolean;
};

// Sets only run on request: they are not part of the nightly site, the
// visual baselines or a pull request's screenshots.
const SETS: Record<string, () => Promise<SceneSet>> = {
  states: async () => (await import("./states")).STATES,
  ways: async () => (await import("./states")).WAYS,
};

function parseArgs(argv: string[]): Options {
  const o: Options = { only: [], scenes: [], dist: ".next", devices: [], themes: [], concurrency: 4, out: "gallery-out", build: false, open: false, list: false, serve: false, webp: false, noShots: false };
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
    else if (a === "--desktop" || a === "--phone") o.devices.push(a.slice(2) as Device);
    else if (a === "--light" || a === "--dark") o.themes.push(a.slice(2) as Theme);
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
    else if (a === "--set") {
      o.set = value();
      if (!SETS[o.set]) throw new Error(`--set: ${Object.keys(SETS).join(" or ")}`);
    } else if (a === "--shard") {
      const m = /^(\d+)\/(\d+)$/.exec(value());
      if (!m || !+m[1] || +m[1] > +m[2]) throw new Error("--shard needs i/n, e.g. 2/6");
      o.shard = { index: +m[1], count: +m[2] };
    } else if (a === "--axe") o.axe = value();
    else if (a === "--no-shots") o.noShots = true;
    else if (a === "--help" || a === "-h") {
      console.log(HELP);
      process.exit(0);
    } else throw new Error(`Unknown option ${a} (see --help)`);
  }
  if (!o.devices.length) o.devices = ["desktop", "phone"];
  if (!o.themes.length) o.themes = ["light", "dark"];
  return o;
}

const HELP = `npm run gallery -- [options]

  --only <text>       only scenes whose id, title or group contains <text> (repeatable, comma-separated)
  --scene <id>        only the scenes with exactly these ids (repeatable, comma-separated; the PR screenshots)
  --dist <dir>        the build to start: .next (npm run build, default) or .next-e2e (npm run build:e2e, as the
                      browser specs' CI build); a build other than .next is never built here
  --desktop, --phone  only these devices (default both)
  --light, --dark     only these themes (default both)
  --concurrency <n>   scenes in parallel (default 4)
  --out <dir>         output directory (default gallery-out/)
  --url <origin>      use a running server (e.g. npm run dev) instead of the production build;
                      signs up a new account there (sign-up must be open; admin scenes need an admin)
  --dev <origin>      same as --url
  --build             run \`npm run build\` first even if a build exists
  --open              open the gallery in the browser when done
  --list              list the scenes and exit
  --serve             only start the server and seed it, write <out>/session.json and wait (Ctrl-C ends it)
  --session <file>    reuse such a session: no server start, no seeding – quick runs while writing a scene
  --webp              full screenshots as WebP instead of PNG (the published site; thumbnails are always WebP)
  --compare <src>     compare with a previous run: its site (https://gallery.flowplan.org) or output directory;
                      the "Changed" view lists what differs
  --cname <domain>    write CNAME and a robots.txt that keeps search engines out (GitHub Pages)
  --set <name>        another set of scenes with its own example content: "states" (the interface's states with an
                      untidy workspace) or "ways" (five ways step by step); see scripts/gallery/states
  --shard <i/n>       only every n-th scene, starting at the i-th (several machines)
  --axe <file>        run axe-core over every scene and write what it finds; check it with
                      node --import tsx scripts/gallery/axe-check.ts <file>
  --no-shots          no pictures (with --axe)`;

export const VARIANTS: Variant[] = [
  { id: "desktop-light", device: "desktop", theme: "light" },
  { id: "desktop-dark", device: "desktop", theme: "dark" },
  { id: "phone-light", device: "phone", theme: "light" },
  { id: "phone-dark", device: "phone", theme: "dark" },
];

const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
// iPhone 15-sized.
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

type Session = { origin: string; ids: Ids; sessions?: Record<string, string>; storageState: Awaited<ReturnType<BrowserContext["storageState"]>> };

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
  if (distDir !== ".next") {
    if (!hasBuild(distDir)) throw new Error(`No build in ${distDir}/standalone (npm run build:e2e for .next-e2e)`);
    return;
  }
  if (hasBuild() && !force) {
    // A hint when the build is older than the last commit.
    const built = statSync(join(root, ".next/standalone/server.js")).mtimeMs;
    const committed = Number(git(["log", "-1", "--format=%ct"])) * 1000;
    if (committed && built < committed)
      console.log("Note: the production build is older than the last commit – pass --build to rebuild it.");
    return;
  }
  console.log("Building the app (npm run build) – once; later runs reuse .next/ …");
  const code = await new Promise<number>((done) => {
    const child = spawn(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"], { cwd: root, stdio: "inherit" });
    child.on("exit", (c) => done(c ?? 1));
  });
  if (code !== 0) throw new Error("npm run build failed");
}

function shortError(error: unknown) {
  const text = String((error as Error)?.message || error)
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*m/g, "")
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
  if (idle) await page.waitForLoadState("networkidle", { timeout: idle }).catch(() => {});
  await page.evaluate(() => document.fonts.ready).catch(() => {});
  await page
    .evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    .catch(() => {});
}

// A promise a scene left behind (it failed before awaiting it) must not end
// the run: the scene is a red card already, the others go on.
process.on("unhandledRejection", (error) => console.warn(`Gallery: a scene left a failed promise behind – ${shortError(error)}`));

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const set = options.set ? await SETS[options.set]() : null;
  const all = set?.scenes ?? SCENES;
  const unknown = options.scenes.filter((id) => !all.some((s) => s.id === id));
  if (unknown.length) throw new Error(`--scene: no scene ${unknown.join(", ")} (see --list)`);
  // The mail scenes need the e2e build's fake mail server (mail-seed.ts).
  const e2e = options.dist === ".next-e2e" && !options.url && !options.session;
  const { shard } = options;
  const scenes = all
    .filter((s) => matches(s, options.only) && (!options.scenes.length || options.scenes.includes(s.id)) && (!s.e2eBuild || e2e))
    .filter((_, i) => !shard || i % shard.count === shard.index - 1);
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
    await browser?.close().catch(() => {});
    await server?.stop().catch(() => {});
  };
  if (!options.serve) process.once("SIGINT", () => void stopAll().then(() => process.exit(130)));
  try {
    const api = await request.newContext({
      baseURL: origin,
      extraHTTPHeaders: { "Accept-Language": LANGUAGE.acceptLanguage },
      ...(session ? { storageState: session.storageState } : {}),
    });
    if (!session) console.log(`Seeding the gallery account on ${origin} …`);
    const seedOptions = { fresh: !options.url, dataDir: server?.data };
    const { ids, sessions = {} } = session ?? (set ? await set.seed(api, origin!, seedOptions) : { ids: await seedGallery(api, origin!, seedOptions) });
    const storageState = await api.storageState();
    if (options.serve) {
      mkdirSync(out, { recursive: true });
      const file = join(out, "session.json");
      writeFileSync(file, JSON.stringify({ origin, ids, sessions, storageState } satisfies Session));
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
        htmlState ??= (await import("../../lib/document-server")).htmlState;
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
      // Sandboxed frames (Flowlets) in the page's own process: in one of their
      // own they take the emulated pixel density twice, and a phone's picture
      // shows them at half their width.
      const launched = await launchChromium({ args: ["--disable-site-isolation-trials"], env: { ...process.env, ...LANGUAGE.processEnv } });
      if (!launched.browser) throw new Error(`No Chromium starts: ${launched.error}. Run \`npx playwright install chromium\`.`);
      return launched.browser as Browser;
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
      for (const variant of variants) if ((!scene.devices || scene.devices.includes(variant.device)) && (!scene.themes || scene.themes.includes(variant.theme))) jobs.push({ scene, variant });
    console.log(`${scenes.length} scenes × variants = ${jobs.length} screenshots, ${options.concurrency} at a time`);

    const shots: Shot[] = [];
    const axe: AxeFinding[] = [];
    // The browser state of a person: the seeded account, a session of the
    // seed by name, or nobody.
    const stateOf = (name?: string): typeof storageState => {
      if (!name) return { cookies: [], origins: [] };
      if (!sessions[name]) throw new Error(`The seed has no session "${name}"`);
      return { cookies: [{ name: "flowplan_session", value: sessions[name], domain: new URL(origin!).hostname, path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }], origins: [] };
    };
    let done = 0;
    // One screenshot: a context of its own, the scene's steps (at most
    // SCENE_TIMEOUT), the screenshot of whatever is on screen then.
    // `result` is filled as it goes, so a job cut off by JOB_TIMEOUT still
    // reports what it got to.
    type Result = { error?: string; pageErrors: string[]; path: string; context?: BrowserContext; people: BrowserContext[]; later: (() => Promise<unknown>)[]; givenUp?: boolean };
    const shoot = async ({ scene, variant }: (typeof jobs)[number], file: string, result: Result) => {
      const phone = variant.device === "phone";
      const contextOptions = {
        ...(phone ? PHONE : DESKTOP),
        ...(scene.viewport ? { viewport: scene.viewport } : {}),
        colorScheme: variant.theme,
        reducedMotion: "reduce" as const,
        locale: scene.language ?? LANGUAGE.locale,
        timezoneId: "Europe/Berlin",
        extraHTTPHeaders: { "Accept-Language": scene.language ?? LANGUAGE.acceptLanguage },
      };
      const context = await (await liveBrowser()).newContext({
        ...contextOptions,
        storageState: scene.signedOut ? stateOf() : scene.session ? stateOf(scene.session) : storageState,
      });
      result.context = context;
      // Started only after the job was given up: nobody closes it otherwise.
      if (result.givenUp) return void (await context.close().catch(() => {}));
      context.setDefaultTimeout(10_000);
      // Another scene's call, still going on, would put its bar ("You are in
      // a call on another device") over this one.
      await context.route("**/api/calls/mine*", (route) => route.fulfill({ json: { calls: [] } }));
      // A database opens in the view open last (components/last-view.ts), kept
      // in the account all scenes share: each starts in its first view.
      await context.route("**/api/command", (route) => (route.request().postData()?.includes('"database.lastView"') ? route.fulfill({ json: { ok: true } }) : route.fallback()));
      const page = await context.newPage();
      page.on("pageerror", (e) => result.pageErrors.push(e.message.split("\n")[0]));
      // What an error boundary caught is only in the console.
      const logged: string[] = [];
      page.on("console", (m) => void (m.type() === "error" && logged.push(m.text().split("\n")[0].slice(0, 200))));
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
          const url = path.startsWith("#") ? `${origin}/${path}` : `${origin}${path}`;
          // The address that is open already: going there again would load
          // nothing, and what the scene made meanwhile would be missing.
          const response = page.url() === url ? await page.reload() : await page.goto(url);
          // A wrong address would quietly show "page not found" instead.
          if (response?.status() === 404 && !scene.notFound) throw new Error(`${path} does not exist (404)`);
          if (path.startsWith("#")) await page.locator(".sidebar").first().waitFor({ state: "attached" });
          await settlePage(page);
        },
        shot: async (name, title, other = page) => {
          await settlePage(other, 1000);
          await other.waitForTimeout(200);
          const id = `${scene.id}-${name}`;
          const png = `${id}--${variant.id}.png`;
          await other.screenshot({ path: join(shotsDir, png), animations: "disabled", caret: "hide", timeout: 15_000 });
          shots.push({ scene: id, group: scene.group, title: `${scene.title} – ${title}`, path: result.path, variant: variant.id, file: `shots/${png}`, pageErrors: [], ms: 0 });
        },
        person: async (name) => {
          const other = await (await liveBrowser()).newContext({ ...contextOptions, storageState: stateOf(name) });
          result.people.push(other);
          other.setDefaultTimeout(10_000);
          return await other.newPage();
        },
        later: (work) => void result.later.push(work),
      };
      if (typeof scene.path === "function") result.path = scene.path(ctx);
      const timeout = scene.timeout ?? SCENE_TIMEOUT;
      try {
        await withDeadline(
          (async () => {
            if (scene.path) await ctx.open(result.path);
            else if (!scene.realTime) await page.clock.setFixedTime(FIXED_TIME);
            await scene.steps?.(page, ctx);
            // Popovers place themselves a frame after they open.
            await settlePage(page, scene.steps ? 1000 : 0);
            await page.waitForTimeout(200);
            // The app's last resort (app/error.tsx) in place of the scene.
            if (await page.locator(".app-error").count()) throw new Error(`The app crashed: ${[...result.pageErrors, ...logged].slice(-6).join(" · ")}`);
          })(),
          timeout,
          `Scene timed out after ${timeout / 1000}s`,
        );
      } catch (e) {
        result.error = shortError(e);
      }
      if (options.axe && !result.error) {
        try {
          axe.push(...(await withDeadline(runAxe(page), 30_000, "axe did not finish")).map((f) => ({ ...f, scene: scene.id, variant: variant.id })));
        } catch (e) {
          result.error = `axe: ${shortError(e)}`;
        }
      }
      if (options.noShots) return;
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
      const result: Result = { pageErrors: [], people: [], later: [], path: typeof scene.path === "string" ? scene.path : "" };
      // Every step of a job is bounded – starting the context, the steps, the
      // screenshot, closing – so one that never returns (a stuck browser, a
      // request without an answer) shows as a red card and the run goes on
      // instead of waiting until the CI job is killed.
      const jobTimeout = JOB_TIMEOUT + (scene.timeout ?? SCENE_TIMEOUT) - SCENE_TIMEOUT + (options.axe ? 30_000 : 0);
      try {
        await withDeadline(shoot(job, file, result), jobTimeout, `Scene did not finish within ${jobTimeout / 1000}s`);
      } catch (e) {
        result.givenUp = true;
        result.error ??= shortError(e);
      }
      for (const work of result.later) await withDeadline(work(), 30_000, "later").catch((e) => void (result.error ??= `Putting back failed: ${shortError(e)}`));
      // Closing also stops what a timed-out scene still had running. Route
      // handlers still waiting on route.fetch() would otherwise throw
      // "Request context disposed" outside any await and end the whole run
      // (the scenes after it never rendered); unrouting first lets them go.
      if (result.context) {
        for (const p of result.context.pages()) await p.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
        await result.context.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
        await withDeadline(result.context.close(), 10_000, "close").catch(() => {});
      }
      for (const other of result.people) await withDeadline(other.close(), 10_000, "close").catch(() => {});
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
      const settings = JSON.parse(set) as Record<string, unknown>;
      const before = ((await (await api.get("/api/admin")).json().catch(() => ({}))) as { settings?: Record<string, unknown> }).settings ?? {};
      const restore = Object.fromEntries(Object.keys(settings).flatMap((k) => (k in before ? [[k, before[k]]] : [])));
      await command({ action: "admin.settings", settings }).catch((e) => console.warn(`Gallery: settings for ${set} not applied (${String(e.message).slice(0, 120)})`));
      try {
        await runAll(jobs.filter((j) => JSON.stringify(j.scene.instanceSettings) === set));
      } finally {
        await command({ action: "admin.settings", settings: restore }).catch((e) => console.warn(`Gallery: settings not restored (${String(e.message).slice(0, 120)})`));
      }
    }
    await api.dispose();
    if (options.axe) {
      writeFileSync(options.axe, JSON.stringify({ scenes: scenes.map((s) => s.id), complete: !options.only.length && !options.scenes.length && variants.length === VARIANTS.length, failed: shots.filter((s) => s.error).map((s) => `${s.scene} (${s.variant}): ${s.error}`), findings: axe }));
      console.log(`axe: ${axe.length} findings in ${options.axe}`);
    }

    const order = new Map(jobs.map((j, i) => [`${j.scene.id}--${j.variant.id}`, i]));
    // The extra pictures of a way have no job of their own: after the others, by name.
    const place = (s: Shot) => order.get(`${s.scene}--${s.variant}`) ?? jobs.length;
    shots.sort((a, b) => place(a) - place(b) || a.scene.localeCompare(b.scene));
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
      groups: set ? GROUPS : GROUPS.filter((g) => g !== "States" && g !== "Ways"),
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
