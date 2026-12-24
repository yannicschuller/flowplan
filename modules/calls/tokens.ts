// Links of scheduled meetings for people without an account (#953): the
// answer links in an invitation ("Zusagen", "Absagen", the time poll) and
// the guest link into a meeting's call. Each is a signed token – the
// server's key over its scope, the meeting, the attendee, a nonce and the
// time it ends – so it cannot be guessed, changed to another meeting or
// scope, or used after it ends. The nonce lives in the database (the
// attendee's, the meeting's guest_nonce): a new invitation to someone
// removed, a deleted meeting or a new guest link make every earlier link
// worthless at once. Nothing about the person is in the token.
//
// A guest who knocked gets a key of their own (guestKey): an HMAC over the
// guest's random id, checked on every request of the waiting room and the
// call – no cookie.
import { z } from "zod";
import { createHash } from "node:crypto";
import { signValue, validSignature } from "@/modules/platform/secret-box";
import { clientAddress } from "@/modules/platform/client-address";

// "call": the guest link of a running call (#974) – `meeting` holds the
// link's id (call_guest_links), `nonce` its nonce.
// "booking": the visitor's link to a booked appointment (#1655) – `meeting`
// holds the booking's id (appt_bookings), `nonce` its nonce.
export const TOKEN_SCOPES = ["respond", "guest", "call", "booking"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];
export type MeetingToken = { scope: TokenScope; meeting: string; attendee: string | null; nonce: string; expires: number };

const purpose = (scope: TokenScope) => `meeting-${scope}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function signToken(t: MeetingToken): string {
  const payload = Buffer.from(JSON.stringify([t.scope, t.meeting, t.attendee, t.nonce, t.expires])).toString("base64url");
  return `${payload}.${signValue(purpose(t.scope), payload)}`;
}
// The token's content when it is genuine, of this scope and not ended –
// null otherwise. The caller still compares the nonce with the database.
const tokenText = z.string().max(600);
const tokenId = z.string().regex(UUID);
const tokenPayload = z.tuple([z.enum(TOKEN_SCOPES), tokenId, tokenId.nullable(), z.string().min(16).max(64), z.number()]).rest(z.unknown());
export function readToken(token: Parameters<typeof tokenText.safeParse>[0], scope: TokenScope, now = Date.now()): MeetingToken | null {
  const text = tokenText.safeParse(token);
  if (!text.success) return null;
  const [payload, signature, more] = text.data.split(".");
  if (!payload || !signature || more !== undefined) return null;
  if (!validSignature(purpose(scope), payload, signature)) return null;
  try {
    const [s, meeting, attendee, nonce, expires] = tokenPayload.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    if (s !== scope || !(expires > now)) return null;
    return { scope, meeting, attendee, nonce, expires };
  } catch {
    return null;
  }
}

export const guestKey = (guestId: string) => signValue("meeting-guest-key", guestId);
const guestKeyText = z.string();
export const validGuestKey = (guestId: string, key: Parameters<typeof guestKeyText.safeParse>[0]) => {
  const parsed = guestKeyText.safeParse(key);
  return parsed.success && validSignature("meeting-guest-key", guestId, parsed.data);
};

// The address behind a request for rate limits only: hashed with the
// server's key, kept in memory, never stored or logged; "" when unknown.
export function ipKey(headers: Headers) {
  const address = clientAddress(headers);
  return address ? createHash("sha256").update(signValue("meeting-ip", address)).digest("base64url").slice(0, 22) : "";
}
