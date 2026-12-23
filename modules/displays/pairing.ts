// Pairing a display (#1473, docs/specs/displays.md §2).
//
// 1. The display asks for a code (no credential) and polls with the secret
//    only it knows.
// 2. An administrator, or a member for a display of their own (#1516), enters the code (or scans it), sees which device asks
//    and pairs or declines it (modules/displays/admin.ts, member.ts).
// 3. The next poll carries the token – the same answer again until the
//    token was used once or ten minutes are over.
//
// Stored are only the SHA-256 of the secret and a keyed hash of the code;
// the token waits for its display sealed (modules/platform/secret-box.ts, bound to this
// pairing) for at most ten minutes and is gone with its first use. Neither
// is ever logged. Limits count addresses by a keyed hash (limitKey).
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { id, lockFor, one, run, transaction } from "@/modules/platform/db";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { clientAddress } from "@/modules/platform/client-address";
import { ct } from "@/modules/platform/content-locale";
import { limitKey, securityEvent } from "@/modules/auth/security-events";
import { openSecret, sealSecret, signValue } from "@/modules/platform/secret-box";
import { DISPLAY_PLATFORMS, DisplayError, PAIR_MS, displaysOff, displaysOn, tooMany, type DisplayPlatform, type DisplayRow } from "./store";
import { hashDisplayToken, newDisplayToken } from "./tokens";

export const POLL_MS = 3000;
// Without 0, O, 1, I and L: 31 characters, 8 of them.
export const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CODE = new RegExp(`^[${ALPHABET}]{8}$`);
// Codes waiting at once, for the whole instance: what an address limit
// cannot hold back (many addresses, or none known behind the proxy).
const MAX_WAITING = 10_000;
const HOUR = 3_600_000;

export const newCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const hashCode = (code: string) => signValue("display-code", code);
const hashSecret = (secret: string) => createHash("sha256").update(secret).digest("hex");
const sealedFor = (pairId: string) => `display-pair:${pairId}`;
const text = (max: number) => z.string().trim().transform((v) => v.slice(0, max)).default("");

export const pairInput = z.object({
  deviceId: z.uuid(),
  platform: z.enum(DISPLAY_PLATFORMS),
  model: text(80),
  appVersion: text(40),
  osVersion: text(40),
  lang: text(35),
});
type PairRow = {
  id: string;
  secret_hash: string;
  device_id: string;
  platform: DisplayPlatform;
  model: string;
  app_version: string;
  os_version: string;
  lang: string;
  state: "waiting" | "paired" | "declined";
  display_id: string | null;
  token_sealed: string | null;
  created_at: number;
  expires_at: number;
};

export async function startPairing(headers: Headers, input: Parameters<typeof pairInput.parse>[0], now = Date.now()) {
  if (!(await displaysOn())) throw displaysOff();
  const b = pairInput.parse(input);
  const address = clientAddress(headers);
  if (address && !allow(`display-pair:${await limitKey("display-pair", address)}`, 10, HOUR, now)) throw tooMany(HOUR / 1000);
  const secret = randomBytes(32).toString("base64url");
  const pairId = id();
  const expiresAt = now + PAIR_MS;
  const code = await transaction(async () => {
    await lockFor("display-pairs");
    await run("DELETE FROM display_pairs WHERE expires_at<=?", now);
    // A display that starts over gives up its earlier code.
    await run("DELETE FROM display_pairs WHERE device_id=? AND state<>'paired'", b.deviceId);
    if (Number((await one<{ n: number }>("SELECT COUNT(*) n FROM display_pairs"))?.n || 0) >= MAX_WAITING) throw tooMany(PAIR_MS / 1000);
    let fresh = newCode();
    while (await one("SELECT 1 FROM display_pairs WHERE code_hash=?", hashCode(fresh))) fresh = newCode();
    await run(
      "INSERT INTO display_pairs(id,secret_hash,code_hash,device_id,platform,model,app_version,os_version,lang,state,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,'waiting',?,?)",
      pairId,
      hashSecret(secret),
      hashCode(fresh),
      b.deviceId,
      b.platform,
      b.model,
      b.appVersion,
      b.osVersion,
      b.lang,
      now,
      expiresAt,
    );
    return fresh;
  });
  return { pairId, secret, code, url: `${new URL(appUrl()).origin}/#settings/displays/pair/${code}`, at: now, expiresAt, pollMs: POLL_MS };
}

const pollInput = z.object({ pairId: z.uuid(), secret: z.string().min(1).max(200) });
export type PollAnswer = { state: "waiting"; pollMs: number } | { state: "paired"; token: string; display: { id: string; name: string }; platform: DisplayPlatform };
export async function pollPairing(input: Parameters<typeof pollInput.parse>[0], now = Date.now()): Promise<PollAnswer> {
  if (!(await displaysOn())) throw displaysOff();
  const b = pollInput.parse(input);
  const pair = await one<PairRow>("SELECT * FROM display_pairs WHERE id=?", b.pairId);
  // A wrong secret answers like a code that is gone: nothing to learn.
  const given = Buffer.from(hashSecret(b.secret), "hex");
  const stored = Buffer.from(pair?.secret_hash ?? hashSecret(""), "hex");
  if (!timingSafeEqual(given, stored) || !pair || pair.expires_at <= now) throw new DisplayError(410, "expired", ct("Dieser Code ist abgelaufen.", "This code has expired."));
  if (pair.state === "declined") throw new DisplayError(403, "declined", ct("Das Koppeln dieses Displays wurde abgelehnt.", "Pairing this display was declined."));
  if (pair.state === "waiting") return { state: "waiting", pollMs: POLL_MS };
  const display = pair.display_id ? await one<DisplayRow>("SELECT * FROM displays WHERE id=?", pair.display_id) : undefined;
  if (!display || !pair.token_sealed || display.first_used_at) throw new DisplayError(410, "expired", ct("Dieser Code ist abgelaufen.", "This code has expired."));
  return { state: "paired", token: openSecret(pair.token_sealed, sealedFor(pair.id)), display: { id: display.id, name: display.name }, platform: pair.platform };
}

/* ---------- The person's side (rights checked by the caller) ---------- */

// knownAs: the entry this device had before (its deviceId, which is no
// secret: a suggestion for whoever pairs it, never taken over by itself).
export type PendingDisplay = { knownAs: string | null; platform: DisplayPlatform; model: string; appVersion: string; osVersion: string; lang: string; expiresAt: number };

const deviceOf = (pair: PairRow) => ({ platform: pair.platform, model: pair.model, appVersion: pair.app_version, osVersion: pair.os_version, lang: pair.lang, expiresAt: Number(pair.expires_at) });

// "k7qm 2wpd" → the waiting pairing. Every attempt counts: per
// person and per address, so nobody finds a code by trying.
async function waitingPair(actorId: string, headers: Headers | null, typed: string, now: number): Promise<PairRow> {
  const address = headers ? clientAddress(headers) : "";
  if (!allow(`display-code:${actorId}`, 60, PAIR_MS, now) || (address && !allow(`display-code-at:${await limitKey("display-code", address)}`, 120, PAIR_MS, now))) {
    securityEvent("display.pair_refused", { actorId, detail: "too many codes" });
    throw tooMany(PAIR_MS / 1000);
  }
  const code = typed.toUpperCase().replace(/[^0-9A-Z]/g, "");
  const pair = CODE.test(code) ? await one<PairRow>("SELECT * FROM display_pairs WHERE code_hash=? AND state='waiting' AND expires_at>?", hashCode(code), now) : undefined;
  if (!pair) throw new HttpError(404, ct("Diesen Code gibt es nicht oder er ist abgelaufen. Das Display zeigt dann einen neuen.", "This code doesn't exist or has expired. The display then shows a new one."));
  return pair;
}

export async function pendingDisplay(actorId: string, headers: Headers | null, code: string, now = Date.now()): Promise<PendingDisplay> {
  const pair = await waitingPair(actorId, headers, code, now);
  const before = await one<{ id: string }>("SELECT id FROM displays WHERE device_id=? ORDER BY COALESCE(last_seen_at,paired_at) DESC,id LIMIT 1", pair.device_id);
  return { knownAs: before?.id ?? null, ...deviceOf(pair) };
}

// Uses the code up: `attach` stores the display with the hash of its new
// token in the same transaction and answers with its id.
export async function acceptPairing<T extends { id: string }>(
  actorId: string,
  headers: Headers | null,
  code: string,
  attach: (device: ReturnType<typeof deviceOf> & { deviceId: string }, tokenHash: string) => Promise<T>,
  now = Date.now(),
): Promise<T> {
  const pair = await waitingPair(actorId, headers, code, now);
  const token = newDisplayToken();
  return await transaction(async () => {
    const claimed = Number(
      (await run("UPDATE display_pairs SET state='paired',token_sealed=?,expires_at=? WHERE id=? AND state='waiting' AND expires_at>?", sealSecret(token, sealedFor(pair.id)), now + PAIR_MS, pair.id, now)).changes,
    );
    if (!claimed) throw new HttpError(409, ct("Dieser Code wurde gerade schon benutzt.", "This code was just used."));
    const display = await attach(
      { ...deviceOf(pair), deviceId: pair.device_id },
      hashDisplayToken(token),
    );
    await run("UPDATE display_pairs SET display_id=? WHERE id=?", display.id, pair.id);
    return display;
  });
}

export async function declinePairing(actorId: string, headers: Headers | null, code: string, now = Date.now()) {
  const pair = await waitingPair(actorId, headers, code, now);
  await run("UPDATE display_pairs SET state='declined' WHERE id=? AND state='waiting'", pair.id);
}
