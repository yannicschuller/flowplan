// A display's own token (#1473, docs/specs/displays.md §2 "Token").
//
// - fpt_…, only its hash is stored. It reaches only /api/display/*:
//   modules/auth/api-tokens.ts reads fp_…, modules/mobile/mobile-devices.ts fpd_…,
//   modules/mobile/watch-tokens.ts fpw_… – everywhere else it is no token at all.
// - It names a display, never a person: this module answers with the
//   display's row and has no Identity to give away. Whose rights apply to
//   what it shows is decided per item (modules/displays/state.ts).
// - It ends when the display is removed or signs itself out, or after 90
//   days without contact.
// - The display in a browser (#1474) uses the same token from a cookie
//   (HttpOnly, only sent to /api/display); it never sees it. Requests with
//   the cookie that change something pass the origin check, those with the
//   header cannot be forged by another site.
import { createHash, randomBytes } from "node:crypto";
import { one, run } from "@/modules/platform/db";
import { checkOrigin } from "@/modules/auth/auth";
import { ct } from "@/modules/platform/content-locale";
import { httpsInstance } from "@/modules/platform/instance-https";
import { readOnlyState } from "@/modules/instance/instance-read-only";
import { DISPLAY_IDLE_MS, DisplayError, displaysOff, displaysOn, endDisplayToken, type DisplayRow, withOpenRoom } from "./store";

export const DISPLAY_COOKIE = "flowplan-display";
const TOKEN = /^fpt_[A-Za-z0-9_-]{43}$/;
export const newDisplayToken = () => `fpt_${randomBytes(32).toString("base64url")}`;
export const hashDisplayToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function displayTokenOf(headers: Headers): { token: string; via: "header" | "cookie" } | null {
  const authorization = headers.get("authorization");
  // A header decides alone, also a wrong one.
  if (authorization !== null) {
    const token = authorization.match(/^Bearer\s+(\S+)$/)?.[1] ?? "";
    return TOKEN.test(token) ? { token, via: "header" } : null;
  }
  for (const part of (headers.get("cookie") || "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === DISPLAY_COOKIE && TOKEN.test(value.join("="))) return { token: value.join("="), via: "cookie" };
  }
  return null;
}
// "" clears it. Browsers keep a cookie at most 400 days; every heartbeat of
// the web display may set it again.
export function displayCookie(token: string) {
  return `${DISPLAY_COOKIE}=${token}; Path=/api/display; HttpOnly; SameSite=Strict; Max-Age=${token ? 400 * 86_400 : 0}${httpsInstance() ? "; Secure" : ""}`;
}

const unauthorized = () => new DisplayError(401, "unauthorized", ct("Dieses Display ist nicht (mehr) angemeldet.", "This display is not signed in (any more)."));

// The display behind a request. 401: its token is no token (any more);
// 403 displays_off: the administrator switched displays off – the display
// keeps its token.
export async function displayFromRequest(req: Request, now = Date.now()): Promise<{ display: DisplayRow; tokenHash: string; via: "header" | "cookie" }> {
  const found = displayTokenOf(req.headers);
  if (!found) throw unauthorized();
  const tokenHash = hashDisplayToken(found.token);
  const display = await withOpenRoom(await one<DisplayRow>("SELECT * FROM displays WHERE token_hash=?", tokenHash));
  if (!display) throw unauthorized();
  const seen = Number(display.last_seen_at ?? display.paired_at);
  if (now - seen > DISPLAY_IDLE_MS) {
    await endDisplayToken(display.id);
    throw unauthorized();
  }
  if (!(await displaysOn())) throw displaysOff();
  if (found.via === "cookie" && req.method !== "GET" && req.method !== "HEAD") await checkOrigin(req);
  // Contact, once a minute; the first use ends the redelivery of the token
  // (modules/displays/pairing.ts). Not while the instance is moving.
  if ((!display.first_used_at || now - seen > 60_000 || display.last_seen_at === null) && !(await readOnlyState()).readOnly) {
    await run("UPDATE displays SET last_seen_at=?,first_used_at=COALESCE(first_used_at,?) WHERE id=?", now, now, display.id);
    if (!display.first_used_at) await run("DELETE FROM display_pairs WHERE display_id=?", display.id);
  }
  return { display, tokenHash, via: found.via };
}
// Still the same token (a running event stream asks every 20 seconds).
export async function displayAlive(id: string, tokenHash: string) {
  const display = await withOpenRoom(await one<DisplayRow>("SELECT * FROM displays WHERE id=? AND token_hash=?", id, tokenHash));
  return display && (await displaysOn()) ? display : null;
}
