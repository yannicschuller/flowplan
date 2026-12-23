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
import { createHash } from "node:crypto";
import { signValue, validSignature } from "../secret-box";
import { clientAddress } from "../client-address";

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
export function readToken(token: unknown, scope: TokenScope, now = Date.now()): MeetingToken | null {
  if (typeof token !== "string" || token.length > 600) return null;
  const [payload, signature, more] = token.split(".");
  if (!payload || !signature || more !== undefined) return null;
  if (!validSignature(purpose(scope), payload, signature)) return null;
  try {
    const [s, meeting, attendee, nonce, expires] = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown[];
    if (s !== scope || typeof meeting !== "string" || !UUID.test(meeting)) return null;
    if (attendee !== null && (typeof attendee !== "string" || !UUID.test(attendee))) return null;
    if (typeof nonce !== "string" || nonce.length < 16 || nonce.length > 64) return null;
    if (typeof expires !== "number" || !(expires > now)) return null;
    return { scope, meeting, attendee: attendee as string | null, nonce, expires };
  } catch {
    return null;
  }
}

export const guestKey = (guestId: string) => signValue("meeting-guest-key", guestId);
export const validGuestKey = (guestId: string, key: unknown) => typeof key === "string" && validSignature("meeting-guest-key", guestId, key);

// The address behind a request for rate limits only: hashed with the
// server's key, kept in memory, never stored or logged; "" when unknown.
export function ipKey(headers: Headers) {
  const address = clientAddress(headers);
  return address ? createHash("sha256").update(signValue("meeting-ip", address)).digest("base64url").slice(0, 22) : "";
}
