// The Apple Watch's own token (#1471, docs/specs/watch.md). The iPhone app
// issues it for the signed-in profile (POST /api/watch/token, from its web
// view's session or with the installation's device token) and hands it to
// the watch, which talks to the instance with it when the phone is away.
//
// - Narrow: a watch token (fpw_…, only a hash is stored) reaches only
//   GET /api/watch/snapshot, POST /api/watch/actions, POST /api/watch/audio
//   and DELETE /api/watch/token. Everywhere else it is no token at all:
//   modules/auth/api-tokens.ts only reads fp_…, modules/mobile/mobile-devices.ts only fpd_….
// - Bound to the phone app's session it was issued from: signing out in the
//   app, ending that session under Settings → Account → Signed-in devices
//   or a disabled account ends it as well (ON DELETE CASCADE); signing in
//   again in the app moves it along (carryOverSession in modules/auth/auth.ts). Using
//   it keeps a remembered session alive, as the widgets do.
// - Listed and revocable under Settings → Account (modules/mobile/ui/watch-devices.tsx);
//   90 days without use end it.
// - Rights are the person's own; the identity reads only (apiScope "read"),
//   and the watch actions (modules/mobile/watch-actions.ts) get writing rights for
//   exactly what they do, as the widget actions do.
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { all, id, lockFor, one, run, transaction } from "@/modules/platform/db";
import { cookieName, sessionIdentityFromRequest, touchSession, hash } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { ct } from "@/modules/platform/content-locale";
import { securityEvent } from "@/modules/auth/security-events";
import type { MobileDevice } from "./mobile-devices";
import { deviceFromToken } from "@/modules/mobile/device-session";
import type { JsonValue } from "@/modules/shared/json-value";
import type { Identity, User } from "@/modules/shared/types";

export const WATCH_SCOPES = [
  "tasks.read",
  "tasks.write",
  "capture",
  "timer",
  "focus",
  "calendar.read",
  "chat.read",
  "chat.write",
  "approvals",
  "journal",
  "habits",
  "quick",
] as const;
export const MAX_WATCHES = 10;
// A watch unused this long signs out.
export const WATCH_IDLE_MS = 90 * 86_400_000;
const TOKEN = /^Bearer\s+(fpw_[A-Za-z0-9_-]{20,80})$/;
const DEVICE = /^Bearer\s+(fpd_[A-Za-z0-9_-]{20,80})$/;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export const watchTokenInput = z
  .object({
    watchId: z.uuid(),
    name: z.string().trim().max(80).default(""),
    model: z.string().trim().max(80).default(""),
    platform: z.enum(["watchos", "wearos"]).default("watchos"),
    appVersion: z.string().trim().max(40).default(""),
    // base64url of SHA-256 of the watch's confirmation secret (approvals).
    approvalKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/).nullable().optional(),
  })
  .strict();

// Who manages watches: the phone app's session (its web view, the cookie)
// or the phone installation's device token. Never a personal API token,
// never a watch token.
export type WatchIssuer = { user: Identity; sessionToken: string };
export async function watchIssuer(req: Request): Promise<WatchIssuer | null> {
  const authorization = req.headers.get("authorization");
  if (authorization?.startsWith("Bearer ")) {
    const match = authorization.match(DEVICE);
    if (!match) {
      if (/^Bearer\s+fp_/.test(authorization)) throw new HttpError(403, ct("Mit einem API-Token nicht erlaubt.", "Not allowed with an API token."));
      return null;
    }
    const found = await deviceFromToken(authorization);
    if (!found) return null;
    const session = await one<{ session_token: string }>("SELECT session_token FROM mobile_devices WHERE id=?", found.device.id);
    return session ? { user: found.user, sessionToken: session.session_token } : null;
  }
  const user = await sessionIdentityFromRequest(req);
  if (!user || user.twoFactorSetup || user.demo) return null;
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name !== cookieName) continue;
    let sessionToken: string;
    try {
      sessionToken = hash(decodeURIComponent(value.join("=")));
    } catch {
      return null;
    }
    // Only the app's own sign-in (its web view, modules/auth/app-devices.ts) issues
    // watch tokens; a browser session does not.
    if (!(await one("SELECT 1 FROM sessions WHERE token=? AND user_id=? AND app=1", sessionToken, user.id)))
      throw new HttpError(403, ct("Uhren lassen sich nur in der iPhone-App anmelden.", "Watches can only be signed in from the iPhone app."));
    return { user, sessionToken };
  }
  return null;
}

// A new token for this watch; the same watch again replaces its entry.
export async function issueWatchToken(issuer: WatchIssuer, input: JsonValue) {
  const { user, sessionToken } = issuer;
  if (user.demo) throw new HttpError(403, ct("In der Demo nicht verfügbar.", "Not available in the demo."));
  const b = watchTokenInput.parse(input);
  if (!allow(`watch-token:${user.id}`, 10, 3_600_000))
    throw new HttpError(429, ct("Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.", "Too many requests in a short time. Please try again later."));
  return await transaction(async () => {
    await lockFor(`watch-tokens:${user.id}`);
    if (!(await one("SELECT 1 FROM sessions WHERE token=? AND user_id=? AND expires>?", sessionToken, user.id, Date.now())))
      throw new HttpError(401, ct("Sitzung abgelaufen.", "Session expired."));
    const existing = await one<{ id: string }>("SELECT id FROM watch_tokens WHERE user_id=? AND watch_id=?", user.id, b.watchId);
    if (existing) await run("DELETE FROM watch_tokens WHERE id=?", existing.id);
    else if (Number((await one<{ n: number }>("SELECT COUNT(*) n FROM watch_tokens WHERE user_id=?", user.id))?.n || 0) >= MAX_WATCHES)
      throw new HttpError(409, ct(`Höchstens ${MAX_WATCHES} Uhren pro Konto.`, `At most ${MAX_WATCHES} watches per account.`));
    const token = `fpw_${randomBytes(30).toString("base64url")}`;
    const watchEntry = id();
    const now = Date.now();
    await run(
      "INSERT INTO watch_tokens(id,user_id,session_token,watch_id,platform,name,model,app_version,token_hash,approval_key,created_at,last_used_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      watchEntry,
      user.id,
      sessionToken,
      b.watchId,
      b.platform,
      b.name,
      b.model,
      b.appVersion,
      hashToken(token),
      b.approvalKey ?? null,
      now,
      now,
    );
    securityEvent("account.token_created", { actorId: user.id, detail: `watch ${token.slice(0, 8)} ${b.model || b.name}`.trim() });
    return { id: watchEntry, token, scopes: [...WATCH_SCOPES], approvals: !!b.approvalKey, createdAt: now };
  }, user);
}

export async function listWatches(user: Identity) {
  const rows = await all<{ id: string; name: string; model: string; platform: string; app_version: string; created_at: number; last_used_at: number; approval_key: string | null }>(
    "SELECT w.id,w.name,w.model,w.platform,w.app_version,w.created_at,w.last_used_at,w.approval_key FROM watch_tokens w JOIN sessions s ON s.token=w.session_token WHERE w.user_id=? AND s.expires>? AND w.last_used_at>? ORDER BY w.last_used_at DESC",
    user.id,
    Date.now(),
    Date.now() - WATCH_IDLE_MS,
  );
  return rows.map((w) => ({
    id: w.id,
    name: w.name,
    model: w.model,
    platform: w.platform,
    appVersion: w.app_version,
    createdAt: Number(w.created_at),
    lastUsedAt: Number(w.last_used_at),
    approvals: !!w.approval_key,
  }));
}

export async function revokeWatch(user: Identity, watchEntry: JsonValue | undefined) {
  const removed = Number((await run("DELETE FROM watch_tokens WHERE id=? AND user_id=?", z.string().min(1).max(100).parse(watchEntry), user.id)).changes) > 0;
  if (removed) securityEvent("account.token_revoked", { actorId: user.id, detail: "watch" });
  return { ok: true, removed };
}

// The watch signs itself out with its own token.
export async function revokeOwnWatch(authorization: string | null) {
  const match = authorization?.match(TOKEN);
  if (!match) return false;
  return Number((await run("DELETE FROM watch_tokens WHERE token_hash=?", hashToken(match[1]))).changes) > 0;
}

// Who calls the watch endpoints: the watch with its token, or the phone
// bridge with the installation's device token (the same shapes). `device`
// is what decides approvals (modules/workflows/actions.ts decideApprovalOnDevice):
// the watch's entry and confirmation key, or the phone's.
export type WatchCaller = { user: Identity; device: MobileDevice; via: "watch" | "phone"; watchId: string | null };
export async function watchCaller(authorization: string | null, now = Date.now()): Promise<WatchCaller | null> {
  if (authorization?.match(DEVICE)) {
    const found = await deviceFromToken(authorization);
    return found ? { user: found.user, device: found.device, via: "phone", watchId: null } : null;
  }
  const match = authorization?.match(TOKEN);
  if (!match) return null;
  const row = await one<User & { watch_entry: string; watch_created: number; watch_used: number; approval_key: string | null; platform: string; groups_json: string; session_token: string; expires: number; session_created: number | null; remember: number; sso: number; app: number; last_seen: number | null }>(
    `SELECT u.*,w.id watch_entry,w.created_at watch_created,w.last_used_at watch_used,w.approval_key,w.platform,w.session_token,s.groups_json,s.expires,s.created_at session_created,s.remember,s.sso,s.app,s.last_seen
       FROM watch_tokens w JOIN users u ON u.id=w.user_id JOIN sessions s ON s.token=w.session_token
     WHERE w.token_hash=? AND s.expires>? AND u.disabled=0 AND u.demo_until IS NULL`,
    hashToken(match[1]),
    now,
  );
  if (!row) return null;
  const lastUsed = Number(row.watch_used);
  if (now - lastUsed > WATCH_IDLE_MS) {
    await run("DELETE FROM watch_tokens WHERE id=?", row.watch_entry);
    return null;
  }
  if (now - lastUsed > 60_000) await run("UPDATE watch_tokens SET last_used_at=? WHERE id=?", now, row.watch_entry);
  // The watch is the app away from the phone: it keeps its session alive –
  // only while the phone's installation still stands at that session (an
  // app that forgot the server does not live on through its watch).
  if (await one("SELECT 1 FROM mobile_devices WHERE user_id=? AND session_token=?", row.id, row.session_token))
    await touchSession(
    { token: row.session_token, expires: row.expires, created_at: row.session_created, remember: row.remember, sso: row.sso, app: row.app, last_seen: row.last_seen, demo_until: null },
    now,
  );
  let groups: string[] = [];
  try {
    groups = JSON.parse(row.groups_json);
  } catch {}
  return {
    user: {
      id: row.id,
      name: row.name,
      email: row.email,
      disabled: row.disabled,
      created_at: row.created_at,
      avatar: row.avatar,
      demo_until: null,
      demo: false,
      groups,
      // Rights stay those of the person; administration never comes along.
      isAdmin: false,
      apiScope: "read",
    },
    device: { id: row.watch_entry, platform: row.platform, lastSeenAt: lastUsed, createdAt: Number(row.watch_created), approvalKey: row.approval_key },
    via: "watch",
    watchId: row.watch_entry,
  };
}
