import { buildInfo } from "./build-info";
import { releaseChannel } from "./about";
import { all, one, run } from "./db";
import { instanceSettings } from "./instance-settings";

// Whether a newer Flowplan release than the running one exists, for the
// instance's administrators (Settings → Instanz auf einen Blick, Instanz →
// Name & Version, monitoring, the admin app). The server asks GitHub's
// Releases API for the latest release at most once a day – the time and the
// last good answer are kept in instance_state, so a restart does not ask
// again and the replicas of a cluster share one answer (the first to claim
// the day asks, the others read). The request carries nothing about the
// instance: no version, no address, no id, no cookie, a fixed User-Agent.
// GitHub unreachable, rate-limited or answering nonsense: silence, the last
// good answer stays, nothing fails. Off with FLOWPLAN_UPDATE_CHECK=off (wins)
// or the setting updateCheck (Administration → Name & Version);
// FLOWPLAN_UPDATE_URL asks a mirror instead (and the tests a local mock).
export type UpdateStatus = {
  current: string;
  latest: string;
  // The release's page (its notes) on GitHub; "" when the answer had none.
  url: string;
  name: string;
  publishedAt: string | null;
  // The lines of the release notes' "Security" section (plain text).
  security: string[];
  // A :beta build (FLOWPLAN_CHANNEL=beta): `current` is the release it was
  // built on, and `latest` a stable release that came out after it.
  beta: boolean;
};
type Release = { version: string; url: string; name: string; publishedAt: string | null; security: string[] };
type Stored = { checkedAt: number; release: Release | null };

export const RELEASES_URL = "https://api.github.com/repos/yannicschuller/flowplan/releases/latest";
export const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 5000;
const STATE_KEY = "updateCheck";
const LATER_PREFIX = "updateLater:";
const MAX_BODY = 1_000_000;

// 1.2.3 and 1.2.3-beta.1 (with or without "v"); null for anything else.
function parse(version: string) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(version.trim());
  return m ? { core: [+m[1], +m[2], +m[3]], pre: m[4] ? m[4].split(".") : [] } : null;
}
// Semantic versioning order: below 0 when a is older than b. A pre-release
// comes before its release (1.2.0-beta.1 < 1.2.0). Unreadable versions count
// as equal, so they never announce an update.
export function compareVersions(a: string, b: string) {
  const x = parse(a),
    y = parse(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i],
      q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p),
      qn = /^\d+$/.test(q);
    if (pn && qn) return +p - +q;
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

// What a release means for the running build: the hint, or null. A beta
// carries the version of the release it was built on (package.json on main),
// plus the commits after it – so it is ahead of an equal stable version and
// only a newer stable one is worth a word. Stable builds compare plainly;
// a pre-release is never "latest".
export function updateFor(current: string, channel: string, release: Pick<Release, "version"> | null) {
  if (!release || !parse(current) || !parse(release.version) || parse(release.version)!.pre.length) return null;
  if (compareVersions(release.version, current) <= 0) return null;
  return { beta: releaseChannel(channel) === "beta" };
}

// FLOWPLAN_UPDATE_CHECK=off (also false, 0, no) turns the check off for
// good; the setting can then not turn it on.
export const updateCheckForcedOff = () => /^(false|0|off|no)$/i.test((process.env.FLOWPLAN_UPDATE_CHECK || "").trim());
export const updateCheckEnabled = () => !updateCheckForcedOff();
async function checkOn() {
  if (updateCheckForcedOff()) return false;
  try {
    return (await instanceSettings()).updateCheck;
  } catch {
    return true;
  }
}

// Why a check stayed silent, at debug level only (at most once a day):
// never a warning – a missing update hint is no problem.
const debug = (message: string) => console.debug(`Flowplan update check: ${message}`);

// "### Security" of the release body (scripts/release-notes.mjs writes the
// curated sections as "### <Heading>" with "- " lines): its lines as plain
// text – links reduced to their text, emphasis and code marks dropped. At
// most 8 lines of 300 characters.
export function securityLines(body: unknown): string[] {
  if (typeof body !== "string" || !body) return [];
  const lines = body.slice(0, MAX_BODY).split(/\r?\n/);
  const start = lines.findIndex((l) => /^\s{0,3}#{1,6}\s*(security|sicherheit)\b/i.test(l));
  if (start < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s{0,3}#{1,6}\s/.test(line) || /^\s*<(details|summary)\b/i.test(line) || /^\s*\*\*full changelog/i.test(line)) break;
    const item = /^\s*[-*+]\s+(.+)$/.exec(line);
    if (!item) continue;
    const text = item[1]
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]*>/g, "")
      .replace(/[*_`~]+/g, "")
      .replace(/\\([\\[\]])/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    if (text) out.push(text.length > 300 ? `${text.slice(0, 299)}…` : text);
    if (out.length >= 8) break;
  }
  return out;
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

// The latest release from an answer of the Releases API; null when it is
// none (a draft, a pre-release, no version tag).
export function releaseFrom(data: unknown): Release | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  const version = text(d.tag_name, 64).replace(/^v/, "");
  const p = parse(version);
  if (!p || p.pre.length || d.draft || d.prerelease) return null;
  const url = text(d.html_url, 500);
  const published = text(d.published_at, 40);
  return {
    version: `${p.core.join(".")}`,
    url: /^https:\/\/[^\s"'<>]+$/.test(url) ? url : "",
    name: text(d.name, 120),
    publishedAt: published && !Number.isNaN(Date.parse(published)) ? new Date(published).toISOString() : null,
    security: securityLines(d.body),
  };
}

const rawStored = async () => (await one<{ value: string }>("SELECT value FROM instance_state WHERE key=?", STATE_KEY))?.value ?? null;
function storedFrom(raw: string | null): Stored | null {
  try {
    const v = raw ? (JSON.parse(raw) as Stored) : null;
    return typeof v?.checkedAt === "number" ? { checkedAt: v.checkedAt, release: v.release && typeof v.release.version === "string" ? v.release : null } : null;
  } catch {
    return null;
  }
}
async function readStored() {
  try {
    return storedFrom(await rawStored());
  } catch {
    return null;
  }
}

// Claims this day's check: true for exactly one caller across processes
// and replicas (a compare-and-set on the stored row).
async function claim(previous: { raw: string | null }, next: Stored) {
  const value = JSON.stringify(next);
  if (previous.raw === null) return (await run("INSERT INTO instance_state(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING", STATE_KEY, value)).changes === 1;
  return (await run("UPDATE instance_state SET value=? WHERE key=? AND value=?", value, STATE_KEY, previous.raw)).changes === 1;
}

async function ask(fetcher: typeof fetch, url: string): Promise<Release | null> {
  try {
    // Nothing about the instance: a fixed User-Agent (GitHub requires one),
    // no cookies, no referrer, no credentials.
    const res = await fetcher(url, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "Flowplan" },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      debug(`answer ${res.status}`);
      return null;
    }
    const body = await res.text();
    if (body.length > MAX_BODY) return null;
    const release = releaseFrom(JSON.parse(body));
    if (!release) debug("no stable release in the answer");
    return release;
  } catch (e) {
    debug(e instanceof Error ? e.name : "failed");
    return null;
  }
}

let inFlight: Promise<Release | null> | null = null;

// The latest release: the stored one while it is younger than a day,
// otherwise asked once (per instance and day), the last good one on failure.
async function latestRelease(fetcher: typeof fetch, now: number): Promise<Release | null> {
  const url = process.env.FLOWPLAN_UPDATE_URL || RELEASES_URL;
  let raw: string | null = null;
  try {
    raw = await rawStored();
  } catch {
    return null;
  }
  const stored = storedFrom(raw);
  if (stored && now - stored.checkedAt < DAY_MS && now >= stored.checkedAt) return stored.release;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    if (!(await claim({ raw }, { checkedAt: now, release: stored?.release ?? null }))) return (await readStored())?.release ?? null;
    const asked = await ask(fetcher, url);
    // Only a stable release replaces the stored one.
    if (!asked) return stored?.release ?? null;
    await run("UPDATE instance_state SET value=? WHERE key=?", JSON.stringify({ checkedAt: now, release: asked } satisfies Stored), STATE_KEY);
    return asked;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

function statusOf(release: Release | null): UpdateStatus | null {
  const current = buildInfo().version;
  const verdict = updateFor(current, process.env.FLOWPLAN_CHANNEL || "", release);
  if (!verdict || !release) return null;
  return { current, latest: release.version, url: release.url, name: release.name, publishedAt: release.publishedAt, security: release.security, beta: verdict.beta };
}

// The newer release, or null: none, off, offline, or a build without a
// release version (development). Asks GitHub when the stored answer is
// older than a day.
export async function updateStatus(fetcher: typeof fetch = fetch, now = Date.now()): Promise<UpdateStatus | null> {
  if (!parse(buildInfo().version) || !(await checkOn())) return null;
  try {
    return statusOf(await latestRelease(fetcher, now));
  } catch {
    return null;
  }
}

// What the last check found, without asking GitHub (Settings → Über
// Flowplan, the recommendations; the administration runs the check).
export async function knownUpdate(): Promise<UpdateStatus | null> {
  if (!parse(buildInfo().version) || !(await checkOn())) return null;
  return statusOf((await readStored())?.release ?? null);
}

// "Später" of one administrator: the version they put off. A newer one
// shows again.
export async function laterVersion(userId: string) {
  try {
    return (await one<{ value: string }>("SELECT value FROM instance_state WHERE key=?", LATER_PREFIX + userId))?.value || null;
  } catch {
    return null;
  }
}
export async function putOffUpdate(userId: string, version: unknown) {
  if (typeof version !== "string" || !parse(version)) return { ok: false };
  await run("INSERT INTO instance_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", LATER_PREFIX + userId, version.replace(/^v/, ""));
  // Accounts that no longer exist keep no entry.
  const keys = await all<{ key: string }>("SELECT key FROM instance_state WHERE key LIKE ?", `${LATER_PREFIX}%`);
  for (const { key } of keys)
    if (!(await one("SELECT 1 FROM users WHERE id=?", key.slice(LATER_PREFIX.length)))) await run("DELETE FROM instance_state WHERE key=?", key);
  return { ok: true };
}
// The hint for one administrator: the update, and whether they put it off.
export async function updateHintFor(userId: string, update: UpdateStatus | null) {
  if (!update) return null;
  const later = await laterVersion(userId);
  return { ...update, later: !!later && compareVersions(update.latest, later) <= 0 };
}
export type UpdateHint = UpdateStatus & { later: boolean };

// Tests: forget the stored answer and the one in flight.
export async function resetUpdateCheck() {
  inFlight = null;
  await run("DELETE FROM instance_state WHERE key=? OR key LIKE ?", STATE_KEY, `${LATER_PREFIX}%`);
}
