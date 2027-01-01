// Newer versions of the Flowlets that came from the Marketplace (docs:
// Marketplace, "Aktualisieren"), under Settings → Block-Erweiterungen:
//
// - "Nach Updates suchen" asks right away, for whoever may create Flowlets
//   in the workspace; at most once a minute per instance.
// - "Täglich nachsehen" is off until an owner switches it on for their
//   workspace; then the server asks once a day and tells the owners about
//   each new version once, in their inbox.
//
// This is the only place where the server contacts the marketplace. It asks
// for the public list of all Flowlets, never for the installed ones, and
// sends nothing about the instance (as lib/update-check.ts). The answer is
// kept in instance_state, one for all workspaces and replicas. It is a hint
// only: nothing is fetched or installed here, the browser gets the package
// and installing checks its signature (lib/flowlet-marketplace.ts).
import { z } from "zod";
import { all, id, one, run } from "./db";
import { HttpError } from "./auth";
import { buildInfo } from "./build-info";
import { flowletOrigin } from "./flowlet-signature";
import { canCreateFlowlets, flowletsOn, requireCreator } from "./flowlets";
import { leaderDuty } from "./cluster/leader";
import { marketplaceConfig, requireMarketplace } from "./marketplace-config";
import { requireMember } from "./permissions";
import { compareVersions } from "./update-check";
import { requireModuleIn } from "./workspace-modules";
import type { Identity } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;
export const CHECK_AGAIN_MS = 60 * 1000;
const TIMEOUT_MS = 8000;
const MAX_BODY = 2_000_000;
const PAGE = 100;
const MAX_PAGES = 20;
const CATALOG_KEY = "flowletCatalog";
const DAILY_PREFIX = "flowletUpdates:";
export const FLOWLET_UPDATES_LINK = "#settings/extensions";

/* ---------- What the marketplace has ---------- */

const listed = z.object({ slug: z.string().regex(/^[a-z0-9-]{1,80}$/), version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), minVersion: z.string().max(40).catch("") });
type Listed = { version: number; minVersion: string };
// `asked`: the last question, answered or not; `checkedAt`: the last answer,
// which `flowlets` is from.
const catalogSchema = z.object({ origin: z.string(), asked: z.number(), checkedAt: z.number().nullable(), flowlets: z.record(z.string(), listed.omit({ slug: true })) });
type Catalog = z.infer<typeof catalogSchema>;

const rawCatalog = async () => (await one<{ value: string }>("SELECT value FROM instance_state WHERE key=?", CATALOG_KEY))?.value ?? null;
// An answer of another marketplace (FLOWPLAN_MARKETPLACE_URL changed) counts
// as none.
function catalogFrom(raw: string | null, origin: string): Catalog | null {
  try {
    const catalog = catalogSchema.parse(JSON.parse(raw || "null"));
    return catalog.origin === origin ? catalog : null;
  } catch {
    return null;
  }
}

async function askMarketplace(origin: string, fetcher: typeof fetch): Promise<Record<string, Listed> | null> {
  const found: Record<string, Listed> = {};
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await fetcher(`${origin}/api/templates?kind=flowlet&sort=title&limit=${PAGE}&offset=${page * PAGE}`, {
        headers: { Accept: "application/json", "User-Agent": "Flowplan" },
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok || Number(res.headers.get("content-length") || 0) > MAX_BODY) return null;
      const body = await res.text();
      if (body.length > MAX_BODY) return null;
      const { templates, total } = z.object({ templates: z.array(z.unknown()).max(PAGE), total: z.number() }).parse(JSON.parse(body));
      for (const entry of templates) {
        const one = listed.safeParse(entry);
        if (one.success) found[one.data.slug] = { version: one.data.version, minVersion: one.data.minVersion };
      }
      if (!templates.length || (page + 1) * PAGE >= total) break;
    }
    return found;
  } catch {
    return null;
  }
}

// Asks unless somebody did within `every`: the compare-and-set on the stored
// row lets exactly one caller through, also across replicas. A failed
// question keeps the last answer. `reached`: null when nobody asked.
async function refresh(origin: string, every: number, now: number, fetcher: typeof fetch): Promise<{ catalog: Catalog | null; reached: boolean | null }> {
  const raw = await rawCatalog();
  const before = catalogFrom(raw, origin);
  if (before && now >= before.asked && now - before.asked < every) return { catalog: before, reached: null };
  const claim: Catalog = { origin, asked: now, checkedAt: before?.checkedAt ?? null, flowlets: before?.flowlets ?? {} };
  const value = JSON.stringify(claim);
  const claimed =
    raw === null
      ? await run("INSERT INTO instance_state(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING", CATALOG_KEY, value)
      : await run("UPDATE instance_state SET value=? WHERE key=? AND value=?", value, CATALOG_KEY, raw);
  if (claimed.changes !== 1) return { catalog: catalogFrom(await rawCatalog(), origin), reached: null };
  const flowlets = await askMarketplace(origin, fetcher);
  if (!flowlets) return { catalog: claim, reached: false };
  const catalog: Catalog = { origin, asked: now, checkedAt: now, flowlets };
  await run("UPDATE instance_state SET value=? WHERE key=?", JSON.stringify(catalog), CATALOG_KEY);
  return { catalog, reached: true };
}

/* ---------- What is newer than installed ---------- */

type Newer = { pluginId: string; name: string; version: number; needs: string | null };
// The installed number is the highest the workspace ever had, activated or
// not: a version that is here already is no update to look for.
async function newerVersions(workspaceId: string, catalog: Catalog | null): Promise<Newer[]> {
  if (!catalog) return [];
  const rows = await all<{ id: string; manifest: string; marketplace: string }>("SELECT id,manifest,marketplace FROM plugins WHERE workspace_id=? AND kind='bundle' AND blocked=0 AND marketplace IS NOT NULL ORDER BY created_at", workspaceId);
  return rows.flatMap((row) => {
    const installed = flowletOrigin(row.marketplace);
    const there = installed && Object.hasOwn(catalog.flowlets, installed.slug) ? catalog.flowlets[installed.slug] : null;
    if (!installed || !there || there.version <= installed.version) return [];
    const { name } = z.object({ name: z.string() }).catch({ name: installed.slug }).parse(JSON.parse(row.manifest));
    return [{ pluginId: row.id, name, version: there.version, needs: compareVersions(there.minVersion, buildInfo().version) > 0 ? there.minVersion : null }];
  });
}

/* ---------- The settings ---------- */

const dailyKey = (workspaceId: string) => DAILY_PREFIX + workspaceId;
const dailySchema = z.object({ told: z.record(z.string(), z.number()) });
async function dailyOf(workspaceId: string) {
  const row = await one<{ value: string }>("SELECT value FROM instance_state WHERE key=?", dailyKey(workspaceId));
  if (!row) return null;
  try {
    return dailySchema.parse(JSON.parse(row.value));
  } catch {
    return { told: {} };
  }
}

// What the last question found, for the settings.
export type FlowletUpdates = { may: boolean; daily: boolean; checkedAt: number | null; updates: Record<string, { version: number; needs: string | null }>; reached?: boolean };
async function stateFor(user: Identity, workspaceId: string, catalog: Catalog | null): Promise<FlowletUpdates> {
  return {
    may: await canCreateFlowlets(user, workspaceId),
    daily: !!(await dailyOf(workspaceId)),
    checkedAt: catalog?.checkedAt ?? null,
    updates: Object.fromEntries((await newerVersions(workspaceId, catalog)).map(({ pluginId, version, needs }) => [pluginId, { version, needs }])),
  };
}

// What the last question found; asks nobody.
export async function flowletUpdates(user: Identity, workspaceId: string): Promise<FlowletUpdates | null> {
  await requireMember(user, workspaceId);
  const config = await marketplaceConfig();
  if (!config || !(await flowletsOn())) return null;
  return await stateFor(user, workspaceId, catalogFrom(await rawCatalog(), config.origin));
}

const target = z.object({ workspaceId: z.uuid() });
async function requireHere(user: Identity, workspaceId: string) {
  await requireMember(user, workspaceId, "editor");
  await requireModuleIn("marketplace", workspaceId);
  if (!(await flowletsOn())) throw new HttpError(403, "Flowlets sind auf dieser Instanz ausgeschaltet.");
  return await requireMarketplace();
}
export async function checkFlowletUpdates(user: Identity, input: unknown, fetcher: typeof fetch = fetch, now = Date.now()): Promise<FlowletUpdates> {
  const { workspaceId } = target.parse(input);
  const { origin } = await requireHere(user, workspaceId);
  await requireCreator(user, workspaceId);
  const { catalog, reached } = await refresh(origin, CHECK_AGAIN_MS, now, fetcher);
  // Asked a moment ago: that answer, or its failure, is this one's too.
  return { ...(await stateFor(user, workspaceId, catalog)), reached: reached ?? catalog?.asked === catalog?.checkedAt };
}
// POST /api/flowlets/updates: `daily` sets the switch, without it the
// marketplace is asked.
export async function flowletUpdatesAction(user: Identity, input: unknown) {
  const { workspaceId, daily } = target.extend({ daily: z.boolean().optional() }).parse(input);
  if (daily !== undefined) await setFlowletUpdatesDaily(user, { workspaceId, daily });
  return daily === undefined ? await checkFlowletUpdates(user, { workspaceId }) : await flowletUpdates(user, workspaceId);
}
export async function setFlowletUpdatesDaily(user: Identity, input: unknown): Promise<{ daily: boolean }> {
  const { workspaceId, daily } = target.extend({ daily: z.boolean() }).parse(input);
  await requireHere(user, workspaceId);
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  await requireMember(user, workspaceId, "owner");
  if (daily) await run("INSERT INTO instance_state(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING", dailyKey(workspaceId), JSON.stringify({ told: {} }));
  else await run("DELETE FROM instance_state WHERE key=?", dailyKey(workspaceId));
  return { daily };
}

/* ---------- Once a day ---------- */

// Stored in German like every notification; lib/i18n-errors.ts has the
// other languages.
const noticeText = (names: string[]) => (names.length === 1 ? `Neue Version im Marketplace: ${names[0]}` : `Neue Versionen im Marketplace: ${names.join(", ")}`);

export async function runDailyFlowletUpdates(fetcher: typeof fetch = fetch, now = Date.now()) {
  const rows = await all<{ key: string }>("SELECT key FROM instance_state WHERE key LIKE ?", `${DAILY_PREFIX}%`);
  const workspaces: string[] = [];
  for (const { key } of rows) {
    const workspaceId = key.slice(DAILY_PREFIX.length);
    // A deleted workspace keeps no entry.
    if (await one("SELECT 1 FROM workspaces WHERE id=?", workspaceId)) workspaces.push(workspaceId);
    else await run("DELETE FROM instance_state WHERE key=?", key);
  }
  const config = await marketplaceConfig();
  if (!workspaces.length || !config || !(await flowletsOn())) return { told: 0 };
  const { catalog } = await refresh(config.origin, DAY_MS, now, fetcher);
  let told = 0;
  for (const workspaceId of workspaces) {
    if (
      !(await requireModuleIn("marketplace", workspaceId).then(
        () => true,
        () => false,
      ))
    )
      continue;
    const daily = await dailyOf(workspaceId);
    if (!daily) continue;
    const news = (await newerVersions(workspaceId, catalog)).filter((n) => !n.needs && (daily.told[n.pluginId] ?? 0) < n.version);
    if (!news.length) continue;
    const next = JSON.stringify({ told: { ...daily.told, ...Object.fromEntries(news.map((n) => [n.pluginId, n.version])) } });
    // Switched off meanwhile: no row, nothing to say.
    if ((await run("UPDATE instance_state SET value=? WHERE key=? AND value=?", next, dailyKey(workspaceId), JSON.stringify(daily))).changes !== 1) continue;
    const owners = await all<{ user_id: string }>("SELECT m.user_id FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND m.role='owner' AND u.disabled=0", workspaceId);
    for (const { user_id } of owners) {
      await run("INSERT INTO notifications(id,user_id,body,kind,link) VALUES(?,?,?,'flowlet_update',?)", id(), user_id, noticeText(news.map((n) => n.name)), FLOWLET_UPDATES_LINK);
      told++;
    }
  }
  return { told };
}

const runtime = globalThis as unknown as { flowplanFlowletUpdatesTimer?: ReturnType<typeof setInterval> };
// Every hour, the leader's duty; the stored answer makes it once a day.
export function startFlowletUpdatesWorker() {
  if (runtime.flowplanFlowletUpdatesTimer) return;
  const tick = () => void leaderDuty("flowlet-updates", () => runDailyFlowletUpdates().catch((error) => console.error("Looking for Flowlet updates failed", error)));
  setTimeout(tick, 240_000).unref?.();
  runtime.flowplanFlowletUpdatesTimer = setInterval(tick, 60 * 60_000);
  runtime.flowplanFlowletUpdatesTimer.unref?.();
}
