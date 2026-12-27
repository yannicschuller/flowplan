// Temporary: every gallery scene at three phone sizes (not kept).
import { chromium, request, test, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { phoneProblems, setSafeAreas, SAFE_AREAS } from "./phone-checks";

const SIZES = [
  { width: 390, height: 844, kind: "portrait" },
  { width: 320, height: 640, kind: "portrait" },
  { width: 844, height: 390, kind: "landscape" },
] as const;

export function runSweep(shard: number, shards: number) {
  test.use({ trace: "off" });
  test(`sweep ${shard}`, async ({}, info) => {
    test.skip(info.project.name !== "mobile" || info.retry > 0);
    const BUDGET = 40 * 60_000;
    test.setTimeout(BUDGET + 5 * 60_000);
    const started = Date.now();
    const origin = process.env.TEST_BASE_URL!;
    const dataDir = process.env.FLOWPLAN_DATA_DIR!;
    const { SCENES } = await import("../../scripts/gallery/scenes");
    const { seedGallery, commandFor } = await import("../../scripts/gallery/seed");
    const { FIXED_TIME } = await import("../visual/shared");
    const api = await request.newContext({ baseURL: origin, extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" } });
    const ids = await seedGallery(api, origin, { fresh: false, dataDir: dataDir.startsWith("/") ? dataDir : undefined });
    try {
      const file = readdirSync(dataDir).find((f) => /\.(db|sqlite)$/.test(f));
      const db = new DatabaseSync(join(dataDir, file!));
      const r = db.prepare("UPDATE local_accounts SET is_admin=1 WHERE email LIKE 'gallery-%'").run();
      console.log(`SWEEP admin: ${r.changes} in ${file}`);
      db.close();
    } catch (e) {
      console.log(`SWEEP admin: ${e}`);
    }
    const storageState = await api.storageState();
    const command = commandFor(api, origin);
    const { htmlState } = await import("../../lib/document-server");
    const fixture = async ({ title = "Draft", kind = "document", html }: any = {}) => {
      const { id } = await command({ action: "page.create", workspaceId: ids.workspaceId, spaceId: ids.spaceId, parentId: ids.sandboxId, kind, title });
      if (html) {
        const { generation } = await (await api.get(`/api/pages/${id}`)).json();
        await command({ action: "document.sync", pageId: id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
      }
      return id as string;
    };
    const settle = async (page: Page, idle = 1500) => {
      if (idle) await page.waitForLoadState("networkidle", { timeout: idle }).catch(() => {});
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {});
    };
    const only = new Set("linked-database-editing linked-database-borderless database-table-minimal linked-database-personal-filter page-reminder-calendar whiteboard-draw admin-ai-instructions domain-wizard import-wizard-running meetings-plan meetings-plan-invitees calendar-connect-caldav call-people-displays document-reading welcome-page public-document share-link public-site center-page theme-clear-tree database-grouped".split(" "));
    const list = SCENES.filter((s) => only.has(s.id)).filter((s) => (!s.devices || s.devices.includes("phone")) && !s.e2eBuild && !s.instanceSettings && !s.fullPage).filter((_, i) => i % shards === shard);
    const found = new Map<string, { n: number; scenes: string[]; detail: string }>();
    let next = 0,
      done = 0,
      failed = 0;
    const browser = await chromium.launch();
    const worker = async () => {
      while (next < list.length && Date.now() - started < BUDGET) {
        const scene = list[next++];
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
          reducedMotion: "reduce",
          locale: "en-US",
          timezoneId: "Europe/Berlin",
          extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" },
          storageState: scene.signedOut ? { cookies: [], origins: [] } : storageState,
        });
        context.setDefaultTimeout(8_000);
        const page = await context.newPage();
        const variant = { id: "phone-light", device: "phone", theme: "light" } as const;
        const ctx: any = {
          origin, ids, variant, phone: true, command, api, fixture,
          settle: () => settle(page),
          open: async (path: string) => {
            if (!scene.realTime) await page.clock.setFixedTime(FIXED_TIME);
            await page.goto(path.startsWith("#") ? `${origin}/${path}` : `${origin}${path}`);
            if (path.startsWith("#")) await page.locator(".sidebar").first().waitFor({ state: "attached" });
            await settle(page);
          },
        };
        const work = async () => {
          if (scene.path) await ctx.open(typeof scene.path === "function" ? scene.path(ctx) : scene.path);
          else if (!scene.realTime) await page.clock.setFixedTime(FIXED_TIME);
          await scene.steps?.(page, ctx);
          await settle(page, 300);
          await page.waitForTimeout(150);
          for (const size of SIZES) {
            await page.setViewportSize({ width: size.width, height: size.height });
            await setSafeAreas(page, size.kind);
            await page.waitForTimeout(250);
            await info.attach(`${scene.id}-${size.width}.jpg`, { body: await page.screenshot({ type: "jpeg", quality: 60 }), contentType: "image/jpeg" });
            for (const p of await phoneProblems(page, { safe: SAFE_AREAS[size.kind] })) {
              const key = `${size.width}|${p.kind}|${p.what}`;
              const at = found.get(key) ?? { n: 0, scenes: [], detail: p.detail };
              at.n++;
              if (at.scenes.length < 4) at.scenes.push(scene.id);
              found.set(key, at);
            }
          }
        };
        let timer: any;
        try {
          await Promise.race([work(), new Promise((_, no) => (timer = setTimeout(() => no(new Error("too long")), 60_000)))]);
          done++;
        } catch (e) {
          failed++;
          console.log(`SWEEPFAIL ${scene.id}: ${String((e as Error).message).split("\n")[0].slice(0, 140)}`);
        }
        clearTimeout(timer);
        await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
        await Promise.race([context.close().catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    await browser.close().catch(() => {});
    console.log(`SWEEP ${shard}: ${done} done, ${failed} failed, ${list.length} scenes, ${Math.round((Date.now() - started) / 1000)} s`);
    for (const [key, v] of [...found].sort()) console.log(`SWEEPROW ${key}|${v.n}|${v.scenes.join(",")}|${v.detail}`);
  });
}
