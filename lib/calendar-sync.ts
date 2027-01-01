// Two-way sync between a database view and a Google, Microsoft 365 or CalDAV
// calendar. Each person connects their own account (OAuth 2.0 authorization
// code with PKCE, refresh token sealed at rest; for CalDAV server address,
// username and app password, sealed the same way) and maps a view with a date
// property to one of their calendars. Every ten minutes – or on "Jetzt
// synchronisieren" – the engine pulls what changed in the calendar
// (Google syncToken, Microsoft Graph deltaLink, CalDAV sync-collection or
// ctag/etag comparison; CalDAV series expanded into occurrences by
// lib/ical-recurrence.ts) and pushes what changed in
// the database: title ↔ title, date range ↔ start/end (all-day or timed,
// with time zones), record document (plain text) → description with a link
// back to the record (one way: a description changed in the calendar never
// reaches the document; only a new event brings its description, #979).
// When both sides changed, the later change wins and an
// audit line records it. Only records the connecting person may read and
// edit leave Flowplan or are changed by the calendar.
//
// Push notifications (Google watch channels, Graph subscriptions) are not
// used: both need a public HTTPS endpoint the provider can reach and
// validate, which many self-hosted instances do not have. The ten-minute
// poll is cheap because both APIs return only changes.
//
// Every request goes through safeSend (lib/safe-fetch.ts); tests swap the
// transport with calendarSyncTesting().
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { all, audit, id, one, run, transaction, nowText } from "./db";
import { HttpError, appUrl, hash } from "./auth";
import { moduleOff } from "./instance-modules";
import { pageRole, requirePage } from "./permissions";
import { visibleRows } from "./row-access";
import { journalLocked, requireUnlocked } from "./journal-extras";
import { assertFieldsWritable } from "./field-access";
import { computedCells, queryRows } from "./database";
import { calendarSchema } from "./database-calendar";
import { scheduleFields } from "./database-timeline";
import { cellText } from "./cell-text";
import { rowChanged, rowCreated } from "./automations";
import { trashRow } from "./row-trash";
import { maintainRowOrders } from "./row-order-server";
import { cellsFromFilters } from "./filter-cells";
import { resolveMe } from "./me-filter";
import { validFilterCells } from "./database-operations";
import { escaped } from "./document-server";
import { replaceRowDocument } from "./row-documents";
import { openSecret, sealSecret } from "./secret-box";
import { privateAddress, safeSend } from "./safe-fetch";
import { CalDavClient, DavAuthError, DavChanged, DavFailed, DavTokenInvalid, canonicalUrl, excludeIcsOccurrence, icsOccurrences, newIcsEvent, patchIcsEvent, ridStart, type DavRequest, type EventShow, type IcsOrganizer } from "./caldav-client";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { ct } from "./content-locale";
import { instantOf, isTimed, validDateValue, validZone } from "./date-values";
import { MAX_ATTENDEES, documentText, eventExtrasActive, eventTextSchema, htmlToText, normalizeText, validEmail } from "./calendar-event-text";
import { createCalendarDatabase, newCalendarDatabase } from "./calendar-database";
import { eventDecor, type EventDecor } from "./calendar-event-context";
import { eventExtras, placeText, type EventExtras } from "./calendar-event-extras";
import type { Field, Identity, Page, Row, View } from "./types";
import { flatMapAsync, forEachLimited } from "./each-async";
import { dutiesStopped, leaderDuty } from "./cluster/leader";
import { jobProgress, launchJob } from "./background-jobs";
import { captureJobError } from "./error-details";
import { workersPaused } from "./instance-read-only";
import { allow } from "./action-limits";
import { hostAllowed } from "./messengers";

// Google and Microsoft sign in with OAuth; CalDAV with an app password.
export const oauthProviders = ["google", "microsoft"] as const;
export const calendarProviders = [...oauthProviders, "caldav"] as const;
export type CalendarProvider = (typeof calendarProviders)[number];
type OAuthProvider = (typeof oauthProviders)[number];
export const SYNC_INTERVAL_MS = 10 * 60_000;
const DAY_MS = 86_400_000;
// Events further back or ahead are not imported; records outside are not
// pushed unless they are already linked.
const WINDOW_PAST_DAYS = 90;
const WINDOW_FUTURE_DAYS = 365;
// A full listing again after this long (Graph delta links keep the window
// they were started with).
const FULL_SYNC_MS = 30 * DAY_MS;
const MAX_EVENTS = 5000;
// Changes one round sends to the calendar.
const MAX_PUSHES = 500;
const MAX_RETRIES = 4;

/* ---------- Transport ---------- */

export type CalendarRequest = {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE" | "PROPFIND" | "REPORT";
  url: string;
  headers: Record<string, string>;
  body?: string;
  // CalDAV servers in the own network, when the instance allows it (FLOWPLAN_CALDAV_ALLOW_PRIVATE).
  allowPrivate?: boolean;
  // Somebody is waiting for the answer (booking pages, #1666): at most this long.
  timeout?: number;
};
export type CalendarResponse = { status: number; body: string; headers?: Record<string, string> };
export type CalendarTransport = (request: CalendarRequest) => Promise<CalendarResponse>;
// Answers are read up to 8 MB; a longer one is refused, not cut off.
const MAX_ANSWER = 8_000_000;
const defaultTransport: CalendarTransport = (r) =>
  safeSend(r.url, r.body || "", r.headers, {
    method: r.method,
    allowPrivate: !!r.allowPrivate,
    timeout: Math.min(20_000, r.timeout ?? 20_000),
    totalTimeout: r.timeout ?? 120_000,
    maxBytes: MAX_ANSWER + 1,
  });
let transport: CalendarTransport = defaultTransport;
let sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
let maxPushes = MAX_PUSHES;
// Tests replace the network, the waiting between retries and how much one round sends.
export function calendarSyncTesting(options: { transport?: CalendarTransport | null; sleep?: ((ms: number) => Promise<void>) | null; pushes?: number | null }) {
  if (options.pushes !== undefined) maxPushes = options.pushes ?? MAX_PUSHES;
  if (options.transport !== undefined) transport = options.transport || defaultTransport;
  if (options.sleep !== undefined) sleep = options.sleep || ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
}

/* ---------- Providers ---------- */

type ProviderConfig = {
  clientId: string;
  clientSecret: string;
  authorize: string;
  token: string;
  // Signing in; what may be done with the calendars is in GRANTS.
  scope: string;
  extra: Record<string, string>;
  issuer: (iss: string) => boolean;
};
function tenant() {
  const value = process.env.MS_CALENDAR_TENANT || "common";
  return /^[A-Za-z0-9.-]{1,100}$/.test(value) ? value : "common";
}
function providerConfig(provider: CalendarProvider): ProviderConfig | null {
  if (provider === "caldav") return null;
  if (provider === "google") {
    const clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID || "",
      clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET || "";
    if (!clientId || !clientSecret) return null;
    return {
      clientId,
      clientSecret,
      authorize: "https://accounts.google.com/o/oauth2/v2/auth",
      token: "https://oauth2.googleapis.com/token",
      scope: "openid email",
      // A refresh token on every consent, also when the account was connected before.
      extra: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" },
      issuer: (iss) => iss === "https://accounts.google.com" || iss === "accounts.google.com",
    };
  }
  const clientId = process.env.MS_CALENDAR_CLIENT_ID || "",
    clientSecret = process.env.MS_CALENDAR_CLIENT_SECRET || "";
  if (!clientId || !clientSecret) return null;
  const base = `https://login.microsoftonline.com/${tenant()}/oauth2/v2.0`;
  return {
    clientId,
    clientSecret,
    authorize: `${base}/authorize`,
    token: `${base}/token`,
    scope: "openid email offline_access",
    extra: { response_mode: "query", prompt: "select_account" },
    issuer: (iss) => /^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]{36}\/v2\.0$/i.test(iss),
  };
}
// What a connection is for, and the least the provider must allow for it:
// syncing a database view, asking when a calendar is busy (booking pages,
// #1666) and entering bookings into one. A connection starts with what it is
// for and asks for more when it is used for more.
//   Google     busy: the list of calendars and their free/busy times, no
//              event is readable. enter: events, on the person's own
//              calendars only.
//   Microsoft  busy: Calendars.ReadBasic (no body, no attachments); it has
//              nothing less for more than the main calendar. enter:
//              Calendars.ReadWrite is the only permission that writes.
export type CalendarUse = "sync" | "busy" | "enter";
const G = "https://www.googleapis.com/auth/";
const M = "https://graph.microsoft.com/";
const GRANTS: Record<OAuthProvider, Record<CalendarUse, string[]>> = {
  google: {
    sync: [`${G}calendar`],
    busy: [`${G}calendar.calendarlist.readonly`, `${G}calendar.events.freebusy`],
    enter: [`${G}calendar.calendarlist.readonly`, `${G}calendar.events.freebusy`, `${G}calendar.events.owned`],
  },
  microsoft: { sync: [`${M}Calendars.ReadWrite`], busy: [`${M}Calendars.ReadBasic`], enter: [`${M}Calendars.ReadWrite`] },
};
// calendar_connections.scope: NULL for connections from before #1666, which
// were all made for syncing.
const scopesOf = (conn: Pick<ConnectionRow, "provider" | "scope">) =>
  conn.provider === "caldav" ? [] : conn.scope == null ? GRANTS[conn.provider].sync : conn.scope.split(" ").filter(Boolean);
export function allows(conn: Pick<ConnectionRow, "provider" | "scope">, use: CalendarUse) {
  if (conn.provider === "caldav") return true;
  const have = scopesOf(conn);
  // The right to sync includes the others.
  return [GRANTS[conn.provider].sync, GRANTS[conn.provider][use]].some((wanted) => wanted.every((s) => have.includes(s)));
}
// The calendar permissions in a token answer, spelled in full ("Calendars.Read" → Graph's address).
const grantedIn = (provider: OAuthProvider, scope: string) =>
  scope
    .split(/\s+/)
    .map((s) => (provider === "microsoft" && /^Calendars\./i.test(s) ? `${M}${s}` : s))
    .filter((s) => (provider === "google" ? s === `${G}calendar` || s.startsWith(`${G}calendar.`) : s.startsWith(`${M}Calendars.`)));
// The providers that connect through an OAuth redirect (the route's /connect/:provider).
export const providerSchema = z.enum(oauthProviders);
function requireProvider(provider: CalendarProvider) {
  const config = providerConfig(provider);
  if (!config) throw new HttpError(503, "Diese Kalenderverbindung ist auf dieser Instanz nicht eingerichtet.");
  return config;
}
// CalDAV needs no app registration: on unless FLOWPLAN_CALDAV_SYNC=off.
export const caldavEnabled = () => (process.env.FLOWPLAN_CALDAV_SYNC || "").trim().toLowerCase() !== "off";
export const providerConfigured = (provider: CalendarProvider) => (provider === "caldav" ? caldavEnabled() : !!providerConfig(provider));
const redirectUri = (provider: CalendarProvider) => `${appUrl()}/api/calendar-sync/callback/${provider}`;

/* ---------- OAuth connection ---------- */

export type ConnectionRow = {
  id: string;
  user_id: string;
  provider: CalendarProvider;
  account: string;
  refresh_token: string;
  access_token: string | null;
  access_expires: number;
  last_error: string | null;
  created_at: number;
  scope?: string | null;
  // Not stored: somebody waits – no retries, each request at most this many ms.
  quick?: number;
};
const refreshAad = (connectionId: string) => `calendar-sync:${connectionId}`;
const accessAad = (connectionId: string) => `calendar-sync-access:${connectionId}`;
const FLOW_MS = 10 * 60_000;

// The provider's sign-in page for this person, and the value of the cookie
// that ties the answer to this browser. `intent`: what the connection is for
// (default: syncing); `connection`: the account that should allow more;
// `calendar`: where bookings go once it does (lib/appointments/calendars.ts).
export type ConnectIntent = { use: CalendarUse; connection?: string; calendar?: string };
export async function startCalendarConnection(user: Identity, provider: OAuthProvider, intent: ConnectIntent = { use: "sync" }) {
  if (user.demo || user.apiScope) throw new HttpError(403, "Kalender lassen sich nur im Browser verbinden.");
  const config = requireProvider(provider);
  const known = intent.connection ? await ownConnection(user, intent.connection) : null;
  if (known && known.provider !== provider) throw new HttpError(404, "Kalenderverbindung nicht gefunden.");
  // What it may do already is asked for again: an account keeps it.
  const wanted = [...new Set([...(known ? scopesOf(known) : []), ...GRANTS[provider][intent.use]])];
  const verifier = randomBytes(32).toString("base64url"),
    state = randomBytes(24).toString("base64url"),
    nonce = randomBytes(24).toString("base64url"),
    flow = randomBytes(32).toString("base64url");
  await run("DELETE FROM calendar_oauth_flows WHERE expires<? OR user_id=?", Date.now(), user.id);
  await run(
    "INSERT INTO calendar_oauth_flows(id,user_id,provider,state,verifier,nonce,expires,intent) VALUES(?,?,?,?,?,?,?,?)",
    hash(flow),
    user.id,
    provider,
    state,
    verifier,
    nonce,
    Date.now() + FLOW_MS,
    JSON.stringify(intent),
  );
  const url = new URL(config.authorize);
  const params: Record<string, string> = {
    client_id: config.clientId,
    redirect_uri: redirectUri(provider),
    response_type: "code",
    scope: [config.scope, ...wanted].join(" "),
    state,
    nonce,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    ...config.extra,
    ...(known?.account ? { login_hint: known.account } : {}),
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return { url: url.toString(), flow };
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
function claimsOf(idToken: unknown) {
  if (typeof idToken !== "string") return null;
  try {
    return JSON.parse(Buffer.from(idToken.split(".")[1] || "", "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}
async function tokenRequest(config: ProviderConfig, form: Record<string, string>, timeout?: number) {
  const response = await transport({
    timeout,
    method: "POST",
    url: config.token,
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...form }).toString(),
  });
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(response.body || "{}");
  } catch {}
  return { status: response.status, data };
}

// The answer of the provider: the flow of this browser and person, the
// state and (in the ID token) the nonce must match; the code is exchanged
// with the PKCE verifier. Returns the connection's id; `then` gets it with
// what the connection was made for.
export async function finishCalendarConnection(user: Identity, provider: OAuthProvider, flow: string | undefined, params: URLSearchParams, then?: (connectionId: string, intent: ConnectIntent) => Promise<void>) {
  const config = requireProvider(provider);
  if (!flow) throw new HttpError(400, "Die Kalenderverbindung ist abgelaufen. Bitte erneut verbinden.");
  const stored = await one<{ user_id: string; provider: string; state: string; verifier: string; nonce: string; expires: number; intent: string | null }>(
    "SELECT * FROM calendar_oauth_flows WHERE id=?",
    hash(flow),
  );
  await run("DELETE FROM calendar_oauth_flows WHERE id=?", hash(flow));
  if (!stored || stored.expires < Date.now() || stored.user_id !== user.id || stored.provider !== provider)
    throw new HttpError(400, "Die Kalenderverbindung ist abgelaufen. Bitte erneut verbinden.");
  if (!same(params.get("state") || "", stored.state)) throw new HttpError(400, "Ungültige Antwort des Kalenderanbieters.");
  if (params.get("error")) throw new HttpError(403, "Der Zugriff auf den Kalender wurde nicht erlaubt.");
  const code = params.get("code");
  if (!code) throw new HttpError(400, "Ungültige Antwort des Kalenderanbieters.");
  const token = await tokenRequest(config, {
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri(provider),
    code_verifier: stored.verifier,
  });
  if (token.status !== 200 || typeof token.data.access_token !== "string")
    throw new HttpError(502, "Der Kalenderanbieter hat die Anmeldung abgelehnt.", { service: "calendar" });
  const claims = claimsOf(token.data.id_token);
  const audience = claims?.aud;
  if (
    !claims ||
    typeof claims.nonce !== "string" ||
    !same(claims.nonce, stored.nonce) ||
    !(audience === config.clientId || (Array.isArray(audience) && audience.includes(config.clientId))) ||
    !config.issuer(String(claims.iss || "")) ||
    !(typeof claims.exp === "number" && claims.exp * 1000 > Date.now())
  )
    throw new HttpError(400, "Ungültige Antwort des Kalenderanbieters.");
  const refresh = token.data.refresh_token;
  if (typeof refresh !== "string" || !refresh)
    throw new HttpError(502, "Kein Aktualisierungstoken erhalten. Bitte den Zugriff erneut erlauben.", { service: "calendar" });
  const account = String(claims.email || claims.preferred_username || claims.upn || "").slice(0, 300);
  const existing = await one<ConnectionRow>("SELECT * FROM calendar_connections WHERE user_id=? AND provider=? AND account=?", user.id, provider, account);
  const intent = JSON.parse(stored.intent || '{"use":"sync"}') as ConnectIntent;
  // Google names everything the account allows by now, also when the person
  // unticked something on its page. Microsoft may name only what was asked
  // for; what was allowed before still holds unless access was ended.
  const answered = typeof token.data.scope === "string" ? grantedIn(provider, token.data.scope) : null;
  const granted = answered ?? GRANTS[provider][intent.use];
  const kept = existing && existing.last_error !== REVOKED && !(provider === "google" && answered) ? scopesOf(existing) : [];
  const scope = [...new Set([...granted, ...kept])].join(" ");
  if (!allows({ provider, scope }, intent.use)) throw new HttpError(403, "Der Zugriff auf den Kalender wurde nicht erlaubt.");
  const cid = existing?.id || id();
  const expires = Date.now() + Math.max(60, Number(token.data.expires_in) || 3600) * 1000;
  if (existing)
    await run(
      "UPDATE calendar_connections SET refresh_token=?,access_token=?,access_expires=?,scope=?,last_error=NULL WHERE id=?",
      sealSecret(refresh, refreshAad(cid)),
      sealSecret(token.data.access_token as string, accessAad(cid)),
      expires,
      scope,
      cid,
    );
  else
    await run(
      "INSERT INTO calendar_connections(id,user_id,provider,account,refresh_token,access_token,access_expires,scope,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
      cid,
      user.id,
      provider,
      account,
      sealSecret(refresh, refreshAad(cid)),
      sealSecret(token.data.access_token as string, accessAad(cid)),
      expires,
      scope,
      Date.now(),
    );
  await audit(user.id, "calendar.connect", cid, provider);
  await then?.(cid, intent);
  return cid;
}

export const REVOKED = "Die Verbindung wurde beim Kalenderanbieter beendet. Bitte neu verbinden.";
export async function accessToken(conn: ConnectionRow) {
  if (conn.access_token && conn.access_expires > Date.now() + 60_000) {
    try {
      return openSecret(conn.access_token, accessAad(conn.id));
    } catch {
      /* refresh below */
    }
  }
  const config = requireProvider(conn.provider);
  let refresh: string;
  try {
    refresh = openSecret(conn.refresh_token, refreshAad(conn.id));
  } catch {
    throw new HttpError(409, REVOKED);
  }
  const answer = await tokenRequest(
    config,
    {
      grant_type: "refresh_token",
      refresh_token: refresh,
      ...(conn.provider === "microsoft" ? { scope: [config.scope, ...scopesOf(conn)].join(" ") } : {}),
    },
    conn.quick,
  );
  if (answer.status !== 200 || typeof answer.data.access_token !== "string") {
    if (answer.status === 400 || answer.status === 401) {
      await run("UPDATE calendar_connections SET last_error=? WHERE id=?", REVOKED, conn.id);
      throw new HttpError(409, REVOKED);
    }
    throw new HttpError(502, "Der Kalenderanbieter ist gerade nicht erreichbar.", { service: "calendar" });
  }
  const access = answer.data.access_token as string;
  conn.access_token = sealSecret(access, accessAad(conn.id));
  conn.access_expires = Date.now() + Math.max(60, Number(answer.data.expires_in) || 3600) * 1000;
  // Microsoft rotates refresh tokens.
  if (typeof answer.data.refresh_token === "string" && answer.data.refresh_token)
    conn.refresh_token = sealSecret(answer.data.refresh_token, refreshAad(conn.id));
  await run(
    "UPDATE calendar_connections SET access_token=?,access_expires=?,refresh_token=?,last_error=NULL WHERE id=?",
    conn.access_token,
    conn.access_expires,
    conn.refresh_token,
    conn.id,
  );
  return access;
}

// One API call with the person's access token: a 401 refreshes the token
// once; 429, 5xx and Google's rate-limit 403 wait and try again (1, 2, 4 …
// seconds, at most four times).
// `limited`: refused for the number of requests, whatever they ask for.
type Answer = { status: number; data: Record<string, unknown> | null; limited?: boolean };
export async function call(conn: ConnectionRow, method: CalendarRequest["method"], url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  let refreshed = false;
  for (let attempt = 0; ; attempt++) {
    const token = await accessToken(conn);
    const response = await transport({
      method,
      url,
      timeout: conn.quick,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? "" : JSON.stringify(body),
    });
    if (response.status === 401 && !refreshed) {
      refreshed = true;
      conn.access_expires = 0;
      continue;
    }
    const limited =
      response.status === 429 ||
      response.status >= 500 ||
      (response.status === 403 && /rateLimitExceeded|userRateLimitExceeded/.test(response.body));
    if (limited && !conn.quick && attempt < MAX_RETRIES) {
      await sleep(Math.min(30_000, 1000 * 2 ** attempt));
      continue;
    }
    let data: Record<string, unknown> | null = null;
    try {
      data = response.body ? JSON.parse(response.body) : null;
    } catch {}
    return { status: response.status, data, limited: response.status === 429 || (response.status === 403 && /rateLimitExceeded|quotaExceeded|dailyLimitExceeded/i.test(response.body)) };
  }
}
const LIMITED = "Der Kalenderanbieter begrenzt gerade die Anfragen. Die Synchronisierung versucht es später erneut.";
// The calendar does not take this one change (an event it finds invalid or
// too large, one the account may not write): asked again, it would say the
// same. The sync leaves the record out and goes on with the others.
class EventRefused extends HttpError {}
// Answers about the request itself, not about the sign-in, the number of
// requests or the state of the service.
const refusal = (status: number) => status >= 400 && status < 500 && ![401, 408, 429].includes(status);
export function failed(answer: Answer, what: string): never {
  console.error(`Calendar sync: ${what} failed with HTTP ${answer.status}`);
  if (answer.status === 429 || answer.limited) throw new HttpError(429, LIMITED);
  throw new (refusal(answer.status) ? EventRefused : HttpError)(502, "Der Kalenderanbieter meldet einen Fehler.", { service: "calendar" });
}

/* ---------- Events ---------- */

// What both sides share: all-day events as dates with an inclusive end,
// timed ones as UTC instants to the minute ("2026-10-06T08:00Z").
// `location`, `guests` (CalDAV, #1035): only when the view maps them – they
// count for the content hash only then, so other events keep their hash.
// `organizer`, `retired`: how attendees are written (lib/caldav-client.ts
// IcsContent), not part of the content.
export type EventContent = {
  title: string;
  allDay: boolean;
  start: string;
  end: string;
  description: string;
  location?: string;
  guests?: Attendee[];
  organizer?: IcsOrganizer | null;
  retired?: string[];
};
// `own` (stored with a synced item only): an address Flowplan's record had
// when both sides last agreed – the only ones the sync ever removes (#1035).
export type Attendee = { email: string; name: string; own?: boolean };
// `plain`: the description read as plain text, when it was read as HTML. Our
// own text can look like HTML ("<b>"), so its echo is matched against both.
// `etag`: the version of a CalDAV event, for If-Match on the next change.
// `place`, `organizedBy`: LOCATION and the ORGANIZER's address as read (CalDAV).
// `show`: how the event counts in free/busy – busy, free (transparent) or
// out of office – kept with the synced item (calendar_sync_items.free_busy) for
// finding a time and the chat's status (lib/scheduling/freebusy.ts). Not
// part of the content: it never goes back to the calendar.
// `row`: the record Flowplan made the event from, as the event says itself.
export type RemoteEvent = EventContent & { id: string; deleted: boolean; updated: string; attendees: Attendee[]; plain?: string; etag?: string; place?: string; organizedBy?: string; show?: EventShow; row?: string };
type CalendarInfo = { id: string; name: string; primary: boolean; color?: string };

// Also the device calendars (lib/device-calendars.ts): an all-day event's
// exclusive end as its last day, a time as the UTC minute Flowplan stores.
export const addDays = (date: string, days: number) => Temporal.PlainDate.from(date.slice(0, 10)).add({ days }).toString();
// Moved to lib/calendar-event-text.ts (#844); still exported from here.
export { htmlToText, normalizeText };
export const minute = (instant: Temporal.Instant) => `${instant.round({ smallestUnit: "minute", roundingMode: "floor" }).toString().slice(0, 16)}Z`;
// The link back to the record at the end of a description.
const FOOTER = /\s*— Flowplan: \S+\s*$/;
export const stripFooter = (text: string) => normalizeText(text.replace(FOOTER, ""));
// The record in that link.
const rowInFooter = (text: string) => /[&?]row=([\w-]+)$/.exec(FOOTER.exec(text)?.[0].trim() ?? "")?.[1];
const textToHtml = (text: string) =>
  normalizeText(text)
    .split("\n")
    .map((line) => `<p>${escaped(line)}</p>`)
    .join("");
export function contentHash(c: EventContent) {
  const parts: unknown[] = [c.title.trim(), c.allDay, c.start, c.end, normalizeText(c.description)];
  if (c.location !== undefined) parts.push({ location: c.location });
  if (c.guests !== undefined) parts.push({ guests: c.guests.map((g) => g.email).sort() });
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
}
// What of an event's location and attendees the view maps (#1035): the
// remote event is read the same way, so both sides hash alike. `self`: the
// calendar account's addresses, never an attendee on either side.
export type EventShape = { location: boolean; guests: boolean; self: string[] };
export const shapeOf = (event: EventContent): EventShape | null =>
  event.location !== undefined || event.guests !== undefined
    ? { location: event.location !== undefined, guests: event.guests !== undefined, self: event.organizer?.self || [] }
    : null;
// A remote event with the mapped location and attendees as Flowplan
// compares them: the location as one line, the attendees as valid addresses
// without the organizer and the account itself (servers list the organizer
// as an attendee too), each once, at most 100. Answers (PARTSTAT) do not count.
export function shapeRemote(event: RemoteEvent, shape: EventShape | null): RemoteEvent {
  if (!shape || event.deleted) return event;
  const out: RemoteEvent = { ...event };
  if (shape.location) out.location = placeText(event.place || "");
  if (shape.guests) {
    const skip = new Set([...shape.self, event.organizedBy || ""].filter(Boolean));
    const seen = new Set<string>();
    out.guests = event.attendees
      .filter((a) => validEmail(a.email) && !skip.has(a.email) && !seen.has(a.email) && !!seen.add(a.email))
      .slice(0, MAX_ATTENDEES)
      .map((a) => ({ email: a.email, name: a.name }));
  }
  return out;
}

// `known`: the linked events of the mapping with their etag (CalDAV compares
// them; the APIs with change tokens do not need them). `etag` on update and
// remove: the version last seen (CalDAV's If-Match).
type Adapter = {
  calendars(conn: ConnectionRow): Promise<CalendarInfo[]>;
  changes(conn: ConnectionRow, calendarId: string, token: string | null, known: Map<string, string | null>, zone: string): Promise<{ events: RemoteEvent[]; token: string }>;
  create(conn: ConnectionRow, calendarId: string, event: EventContent, zone: string, rowId: string, link: string): Promise<RemoteEvent>;
  // `synced`: content hashes of versions of the event nobody changed in the
  // calendar since – as last synced, and as this run's pull read it when the
  // conflict rule kept the record's side (CalDAV: an event whose etag differs
  // but whose content is one of these was not changed there).
  update(conn: ConnectionRow, calendarId: string, eventId: string, event: EventContent, zone: string, rowId: string, link: string, etag: string | null, synced?: string[]): Promise<RemoteEvent | null>;
  // `shape`: how the synced versions were hashed (#1035).
  remove(conn: ConnectionRow, calendarId: string, eventId: string, etag: string | null, zone: string, synced?: string[], shape?: EventShape | null): Promise<void>;
};
// The event changed in the calendar while it was being written (CalDAV 412):
// left as it is; the next run reads the change and applies the conflict rule.
class ChangedMeanwhile extends Error {}
// The token was refused (410 Gone): start again with a full listing.
class TokenExpired extends Error {}
const windowStart = (now: number) => new Date(now - WINDOW_PAST_DAYS * DAY_MS).toISOString();
const windowEnd = (now: number) => new Date(now + WINDOW_FUTURE_DAYS * DAY_MS).toISOString();

/* Google Calendar API v3 */

type GoogleTime = { date?: string; dateTime?: string; timeZone?: string };
type GoogleEvent = {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  updated?: string;
  start?: GoogleTime;
  end?: GoogleTime;
  attendees?: { email?: string; displayName?: string; resource?: boolean }[];
  transparency?: string;
  eventType?: string;
  extendedProperties?: { private?: { flowplanRow?: unknown } };
};
// Google: an out-of-office event, or one marked "free" (transparent).
export const googleShow = (item: Pick<GoogleEvent, "transparency" | "eventType">): EventShow =>
  item.eventType === "outOfOffice" ? "oof" : item.transparency === "transparent" ? "free" : "busy";
// Google descriptions are HTML when edited in its web UI; our pushes are plain
// text that may contain "<u8>" or "<anna@example.org>". Only the tags Google
// writes mark a description as HTML.
const HTML_TAG = /<\/?(?:br|p|div|a|b|i|u|strong|em|ul|ol|li|span|h[1-6])(?:\s[^<>]*)?\/?>/i;
export function fromGoogle(item: GoogleEvent): RemoteEvent {
  const base = { id: String(item.id), updated: item.updated || new Date(0).toISOString() };
  if (item.status === "cancelled" || !item.start)
    return { ...base, deleted: true, title: "", allDay: false, start: "", end: "", description: "", attendees: [] };
  const allDay = !!item.start.date;
  let start: string, end: string;
  if (allDay) {
    start = item.start.date!;
    end = item.end?.date ? addDays(item.end.date, -1) : start;
    if (end < start) end = start;
  } else {
    const first = Temporal.Instant.from(item.start.dateTime!);
    start = minute(first);
    end = minute(item.end?.dateTime ? Temporal.Instant.from(item.end.dateTime) : first.add({ hours: 1 }));
  }
  const description = item.description || "";
  const html = HTML_TAG.test(description);
  const row = item.extendedProperties?.private?.flowplanRow;
  return {
    ...base,
    ...(typeof row === "string" ? { row } : {}),
    deleted: false,
    title: (item.summary || "").slice(0, 500),
    allDay,
    start,
    end,
    description: stripFooter(html ? htmlToText(description) : description),
    ...(html ? { plain: stripFooter(description) } : {}),
    show: googleShow(item),
    attendees: (item.attendees || [])
      .filter((a) => a.email && !a.resource)
      .map((a) => ({ email: String(a.email).toLowerCase(), name: a.displayName || "" }))
      .slice(0, 200),
  };
}
function toGoogle(event: EventContent, zone: string, rowId: string, link: string) {
  const time = (value: string, allDay: boolean): Record<string, string | null> =>
    allDay ? { date: value, dateTime: null, timeZone: null } : { date: null, dateTime: `${value.slice(0, 16)}:00Z`, timeZone: zone };
  return {
    summary: event.title,
    description: describe(event.description, link),
    start: time(event.start, event.allDay),
    end: time(event.allDay ? addDays(event.end, 1) : event.end, event.allDay),
    extendedProperties: { private: { flowplanRow: rowId } },
  };
}
export const describe = (text: string, link: string) => `${normalizeText(text)}${text.trim() ? "\n\n" : ""}— Flowplan: ${link}`;
export const GOOGLE = "https://www.googleapis.com/calendar/v3";
export const googleEvents = (calendarId: string) => `${GOOGLE}/calendars/${encodeURIComponent(calendarId)}/events`;
const google: Adapter = {
  async calendars(conn) {
    const answer = await call(conn, "GET", `${GOOGLE}/users/me/calendarList?minAccessRole=writer&maxResults=250`);
    if (answer.status !== 200) failed(answer, "calendar list");
    return ((answer.data?.items as { id: string; summary?: string; summaryOverride?: string; primary?: boolean }[]) || []).map((c) => ({
      id: c.id,
      name: c.summaryOverride || c.summary || c.id,
      primary: !!c.primary,
    }));
  },
  async changes(conn, calendarId, token) {
    const events: RemoteEvent[] = [];
    let page = "";
    for (let n = 0; n < 40; n++) {
      const params = new URLSearchParams({ singleEvents: "true", showDeleted: "true", maxResults: "250" });
      if (token) params.set("syncToken", token);
      else params.set("timeMin", windowStart(Date.now()));
      if (page) params.set("pageToken", page);
      const answer = await call(conn, "GET", `${googleEvents(calendarId)}?${params}`);
      if (answer.status === 410 && token) throw new TokenExpired();
      if (answer.status !== 200) failed(answer, "event list");
      for (const item of (answer.data?.items as GoogleEvent[]) || []) {
        try {
          events.push(fromGoogle(item));
        } catch {
          /* an event with a date this engine cannot read */
        }
      }
      if (typeof answer.data?.nextPageToken === "string" && events.length < MAX_EVENTS) {
        page = answer.data.nextPageToken;
        continue;
      }
      return { events, token: String(answer.data?.nextSyncToken || token || "") };
    }
    throw new HttpError(502, "Der Kalenderanbieter meldet einen Fehler.", { service: "calendar" });
  },
  async create(conn, calendarId, event, zone, rowId, link) {
    // Named by Flowplan: sent again (call() does after an error), it is still one event.
    const eventId = randomUUID().replaceAll("-", "");
    const answer = await call(conn, "POST", googleEvents(calendarId), { id: eventId, ...toGoogle(event, zone, rowId, link) });
    if (answer.status === 409) {
      const there = await call(conn, "GET", `${googleEvents(calendarId)}/${eventId}`);
      if (there.status === 200) return fromGoogle(there.data as GoogleEvent);
    }
    if (answer.status !== 200 && answer.status !== 201) failed(answer, "create");
    return fromGoogle(answer.data as GoogleEvent);
  },
  async update(conn, calendarId, eventId, event, zone, rowId, link) {
    const answer = await call(conn, "PATCH", `${googleEvents(calendarId)}/${encodeURIComponent(eventId)}`, toGoogle(event, zone, rowId, link));
    if (answer.status === 404 || answer.status === 410) return null;
    if (answer.status !== 200) failed(answer, "update");
    return fromGoogle(answer.data as GoogleEvent);
  },
  async remove(conn, calendarId, eventId) {
    const answer = await call(conn, "DELETE", `${googleEvents(calendarId)}/${encodeURIComponent(eventId)}`);
    if (![200, 204, 404, 410].includes(answer.status)) failed(answer, "delete");
  },
};

/* Microsoft Graph v1.0 */

export type GraphTime = { dateTime: string; timeZone?: string };
type GraphEvent = {
  id: string;
  "@removed"?: unknown;
  subject?: string;
  body?: { contentType?: string; content?: string };
  isAllDay?: boolean;
  isCancelled?: boolean;
  start?: GraphTime;
  end?: GraphTime;
  lastModifiedDateTime?: string;
  attendees?: { emailAddress?: { address?: string; name?: string }; type?: string }[];
  showAs?: string;
};
// Microsoft: showAs "oof" is out of office; "free" and "workingElsewhere"
// leave the time free; "busy", "tentative" and anything else are busy.
export const graphShow = (showAs: string | undefined): EventShow => (showAs === "oof" ? "oof" : showAs === "free" || showAs === "workingElsewhere" ? "free" : "busy");
export function graphInstant(time: GraphTime) {
  const local = time.dateTime.slice(0, 19);
  const zone = time.timeZone || "UTC";
  if (!/^utc$/i.test(zone) && validZone(zone)) return Temporal.PlainDateTime.from(local).toZonedDateTime(zone).toInstant();
  return Temporal.Instant.from(`${local}Z`);
}
export function fromGraph(item: GraphEvent): RemoteEvent {
  const base = { id: String(item.id), updated: item.lastModifiedDateTime || new Date(0).toISOString() };
  if (item["@removed"] || item.isCancelled || !item.start)
    return { ...base, deleted: true, title: "", allDay: false, start: "", end: "", description: "", attendees: [] };
  const allDay = !!item.isAllDay;
  let start: string, end: string;
  if (allDay) {
    start = item.start.dateTime.slice(0, 10);
    end = item.end ? addDays(item.end.dateTime.slice(0, 10), -1) : start;
    if (end < start) end = start;
  } else {
    const first = graphInstant(item.start);
    start = minute(first);
    end = minute(item.end ? graphInstant(item.end) : first.add({ hours: 1 }));
  }
  const body = item.body?.content || "";
  const text = item.body?.contentType === "html" ? htmlToText(body) : body;
  const row = rowInFooter(text);
  return {
    ...base,
    ...(row ? { row } : {}),
    deleted: false,
    title: (item.subject || "").slice(0, 500),
    allDay,
    start,
    end,
    description: stripFooter(text),
    show: graphShow(item.showAs),
    attendees: (item.attendees || [])
      .filter((a) => a.emailAddress?.address && a.type !== "resource")
      .map((a) => ({ email: String(a.emailAddress!.address).toLowerCase(), name: a.emailAddress!.name || "" }))
      .slice(0, 200),
  };
}
function toGraph(event: EventContent, link: string) {
  const time = (value: string) => ({ dateTime: event.allDay ? `${value}T00:00:00` : `${value.slice(0, 16)}:00`, timeZone: "UTC" });
  return {
    subject: event.title,
    body: { contentType: "text", content: describe(event.description, link) },
    isAllDay: event.allDay,
    start: time(event.start),
    end: time(event.allDay ? addDays(event.end, 1) : event.end),
  };
}
export const GRAPH = "https://graph.microsoft.com/v1.0";
// Times in UTC and descriptions as text, whatever the mailbox prefers.
const GRAPH_PREFER = { prefer: 'outlook.timezone="UTC", outlook.body-content-type="text", odata.maxpagesize=100' };
export const graphLink = (url: unknown) => typeof url === "string" && url.startsWith(`${GRAPH}/`);
const microsoft: Adapter = {
  async calendars(conn) {
    const answer = await call(conn, "GET", `${GRAPH}/me/calendars?$select=id,name,canEdit,isDefaultCalendar&$top=100`);
    if (answer.status !== 200) failed(answer, "calendar list");
    return ((answer.data?.value as { id: string; name?: string; canEdit?: boolean; isDefaultCalendar?: boolean }[]) || [])
      .filter((c) => c.canEdit !== false)
      .map((c) => ({ id: c.id, name: c.name || c.id, primary: !!c.isDefaultCalendar }));
  },
  async changes(conn, calendarId, token) {
    const events: RemoteEvent[] = [];
    const now = Date.now();
    let url =
      token && graphLink(token)
        ? token
        : `${GRAPH}/me/calendars/${encodeURIComponent(calendarId)}/calendarView/delta?startDateTime=${encodeURIComponent(windowStart(now))}&endDateTime=${encodeURIComponent(windowEnd(now))}`;
    for (let n = 0; n < 100; n++) {
      const answer = await call(conn, "GET", url, undefined, GRAPH_PREFER);
      if (answer.status === 410 && token) throw new TokenExpired();
      if (answer.status !== 200) failed(answer, "delta");
      for (const item of (answer.data?.value as GraphEvent[]) || []) {
        try {
          events.push(fromGraph(item));
        } catch {
          /* an event with a date this engine cannot read */
        }
      }
      const next = answer.data?.["@odata.nextLink"];
      if (graphLink(next) && events.length < MAX_EVENTS) {
        url = next as string;
        continue;
      }
      const delta = answer.data?.["@odata.deltaLink"];
      return { events, token: graphLink(delta) ? (delta as string) : token || "" };
    }
    throw new HttpError(502, "Der Kalenderanbieter meldet einen Fehler.", { service: "calendar" });
  },
  async create(conn, calendarId, event, _zone, _rowId, link) {
    const answer = await call(conn, "POST", `${GRAPH}/me/calendars/${encodeURIComponent(calendarId)}/events`, { transactionId: randomUUID(), ...toGraph(event, link) }, GRAPH_PREFER);
    // Sent again by call() and there already, without telling its id: the
    // next run reads it and finds the record it was made from.
    if (answer.status === 409) throw new ChangedMeanwhile();
    if (answer.status !== 200 && answer.status !== 201) failed(answer, "create");
    return fromGraph(answer.data as GraphEvent);
  },
  async update(conn, _calendarId, eventId, event, _zone, _rowId, link) {
    const answer = await call(conn, "PATCH", `${GRAPH}/me/events/${encodeURIComponent(eventId)}`, toGraph(event, link), GRAPH_PREFER);
    if (answer.status === 404 || answer.status === 410) return null;
    if (answer.status !== 200) failed(answer, "update");
    return fromGraph(answer.data as GraphEvent);
  },
  async remove(conn, _calendarId, eventId) {
    const answer = await call(conn, "DELETE", `${GRAPH}/me/events/${encodeURIComponent(eventId)}`);
    if (![200, 204, 404, 410].includes(answer.status)) failed(answer, "delete");
  },
};
/* CalDAV (Nextcloud, iCloud, Fastmail, mailbox.org, Radicale …) */

// What a CalDAV connection keeps, sealed as one value in refresh_token: the
// address the person typed, the calendar home found from it, and the
// credentials. Requests go only to the home's origin.
// `principal`, `addresses`: the account's principal and the mailto:
// addresses the server knows it by (RFC 6638 calendar-user-address-set,
// #1035), looked up again a day after an empty answer.
type CalDavSecret = { server: string; home: string; username: string; password: string; principal?: string; addresses?: string[]; addressesAt?: number };
const caldavAad = (connectionId: string) => `calendar-sync-caldav:${connectionId}`;
const CALDAV_REJECTED = "Der CalDAV-Server hat Benutzername oder App-Passwort abgelehnt. Bitte neu verbinden.";
// Plain http and addresses in the own network only when the instance allows
// it, as for chat apps and webhooks.
export function caldavAllowPrivate() {
  const own = process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE?.trim();
  return (own || process.env.FLOWPLAN_WEBHOOK_ALLOW_PRIVATE) === "true";
}
// https everywhere; http (and with it Basic auth in the clear) only to a
// server in the own network and only when allowed. safeSend checks the
// addresses of https requests itself.
// FLOWPLAN_CALDAV_ALLOWED_HOSTS: the servers people may connect ("cloud.example.org,
// *.icloud.com"; "*." for its subdomains); empty for every public server.
export const caldavAllowedHosts = () =>
  (process.env.FLOWPLAN_CALDAV_ALLOWED_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
export async function checkDavUrl(url: URL) {
  if (url.username || url.password || url.hash) throw new HttpError(400, "Zugangsdaten gehören nicht in die Server-Adresse.");
  // Checked for every request, also the targets of discovery's redirects.
  const allowed = caldavAllowedHosts();
  if (allowed.length && !hostAllowed(url.hostname.replace(/^\[|\]$/g, ""), allowed) && !allowed.includes(url.host.toLowerCase()))
    throw new HttpError(400, ct(`Der CalDAV-Server „${url.hostname}“ ist auf dieser Instanz nicht freigegeben.`, `The CalDAV server “${url.hostname}” is not allowed on this instance.`));
  if (url.protocol === "https:") return;
  if (url.protocol !== "http:" || !caldavAllowPrivate()) throw new HttpError(400, "Die Server-Adresse muss mit https:// beginnen.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addresses.length || !addresses.every(privateAddress))
    throw new HttpError(400, "Unverschlüsselt (http://) nur zu einem Server im eigenen Netz – sonst bitte https:// verwenden.");
}
// The requests of one connection: Basic auth, only to `origins` (null while
// discovering), 429 and 5xx retried like the APIs, answers at most 8 MB.
export function davSend(credentials: { username: string; password: string }, origins: string[] | null, quick?: number) {
  const authorization = `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`, "utf8").toString("base64")}`;
  return async (r: DavRequest) => {
    const url = new URL(r.url);
    if (origins && !origins.includes(url.origin)) throw new HttpError(400, "Unbekannter Kalender.");
    await checkDavUrl(url);
    for (let attempt = 0; ; attempt++) {
      let response: CalendarResponse;
      try {
        response = await transport({
          method: r.method,
          url: url.toString(),
          headers: { ...r.headers, authorization, "user-agent": "Flowplan-CalendarSync/1.0" },
          body: r.body || "",
          allowPrivate: caldavAllowPrivate(),
          timeout: quick,
        });
      } catch (error) {
        if (error instanceof HttpError) throw error;
        // The message names no credentials; it is not logged all the same.
        if (/Interne Adressen/.test((error as Error).message)) throw new HttpError(400, "Interne Adressen sind nicht erlaubt.");
        throw new HttpError(502, "Der Kalenderserver ist nicht erreichbar.", { service: "calendar" });
      }
      if ((response.status === 429 || response.status >= 500) && !quick && attempt < MAX_RETRIES) {
        await sleep(Math.min(30_000, 1000 * 2 ** attempt));
        continue;
      }
      if (Buffer.byteLength(response.body || "") >= MAX_ANSWER) throw new HttpError(502, "Die Antwort des Kalenderservers ist zu groß.", { service: "calendar" });
      const headers = Object.fromEntries(Object.entries(response.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
      return { status: response.status, body: response.body || "", headers };
    }
  };
}
export function caldavSecret(conn: ConnectionRow): CalDavSecret {
  try {
    const secret = JSON.parse(openSecret(conn.refresh_token, caldavAad(conn.id))) as CalDavSecret;
    if (secret.home && secret.username && typeof secret.password === "string") return secret;
  } catch {}
  throw new HttpError(409, CALDAV_REJECTED);
}
// Errors of the CalDAV client as the engine knows them.
export async function withDav<T>(conn: ConnectionRow, fn: (client: CalDavClient, secret: CalDavSecret) => Promise<T>): Promise<T> {
  const secret = caldavSecret(conn);
  const client = new CalDavClient(davSend(secret, [new URL(secret.home).origin], conn.quick));
  try {
    const result = await fn(client, secret);
    if (conn.last_error) {
      await run("UPDATE calendar_connections SET last_error=NULL WHERE id=?", conn.id);
      conn.last_error = null;
    }
    return result;
  } catch (error) {
    throw await davError(error, conn.id);
  }
}
const NOT_ALLOWED = "Der Kalenderserver erlaubt diese Änderung nicht.";
export async function davError(error: unknown, connectionId: string | null) {
  if (error instanceof DavAuthError) {
    if (connectionId) await run("UPDATE calendar_connections SET last_error=? WHERE id=?", CALDAV_REJECTED, connectionId);
    return new HttpError(409, CALDAV_REJECTED);
  }
  if (error instanceof DavChanged) return new ChangedMeanwhile();
  if (error instanceof DavTokenInvalid) return new TokenExpired();
  if (error instanceof DavFailed) {
    console.error(`Calendar sync: CalDAV ${error.what} failed with HTTP ${error.status}`);
    if (error.status === 429) return new HttpError(429, LIMITED);
    if (error.status === 403) return new EventRefused(403, NOT_ALLOWED);
    if (error.what === "discovery") return new HttpError(400, "Unter dieser Adresse wurde kein CalDAV-Kalender gefunden.");
    return new (refusal(error.status) ? EventRefused : HttpError)(502, "Der Kalenderanbieter meldet einen Fehler.", { service: "calendar" });
  }
  return error;
}
// The calendar of a mapping, on the connection's server.
export function davCalendar(secret: CalDavSecret, calendarId: string) {
  const url = canonicalUrl(calendarId, secret.home);
  if (!url) throw new HttpError(400, "Unbekannter Kalender.");
  return url.endsWith("/") ? url : `${url}/`;
}
const davTime = (iso: string) => `${iso.slice(0, 19).replace(/[-:]/g, "")}Z`;
const goneEvent = (id: string): RemoteEvent => ({ id, deleted: true, title: "", allDay: false, start: "", end: "", description: "", attendees: [], updated: new Date(0).toISOString() });
// Event ids: the resource's path, and for an occurrence of a series its
// original start after "#" ("/cal/team.ics#20261006T080000Z") – as Google
// and Microsoft give each occurrence an id of its own.
const resourceOf = (eventId: string) => eventId.split("#")[0];
const ridIn = (eventId: string) => eventId.split("#")[1] || "";
const MAX_OCCURRENCES = 500;
// Series this engine cannot expand: said once per resource and process.
const unsupportedSeries = new Set<string>();
// Our own writes to a resource: the etag before → after. The occurrences of
// a series share one resource; the etag stored with one of them is still
// "ours" after a write to another one in the same run.
const ownWrites = new Map<string, Map<string, string>>();
// An etag as a version: without the weak marker. Servers (Strato, #881) and
// proxies answer a GET with W/"…" where the WebDAV properties name "…".
const opaque = (etag: string) => etag.trim().replace(/^W\//i, "");
function wrote(url: string, before: string, after: string) {
  before = opaque(before);
  after = opaque(after);
  if (!before || !after) return;
  if (ownWrites.size > 2000) ownWrites.clear();
  const chain = ownWrites.get(url) || new Map<string, string>();
  chain.set(before, after);
  ownWrites.set(url, chain);
}
function sameVersion(url: string, stored: string, current: string) {
  current = opaque(current);
  let etag = opaque(stored);
  for (let n = 0; n < 50 && etag; n++) {
    if (etag === current) return true;
    etag = ownWrites.get(url)?.get(etag) || "";
  }
  return false;
}
// Whether a resource the server refused a conditional write for (or
// answered with another etag) is still the version last synced – so the
// refusal is the server's own If-Match trouble (#968), not a change made in
// the calendar. Either its WebDAV properties (or the GET) name the etag
// stored, or the event shows a content of `synced`. Content alone is not
// enough: servers that rewrite what they store (an all-day event as
// midnight to midnight, a description of their own) show other content than
// was written although nobody changed it (#977).
async function unchangedSince(
  client: CalDavClient,
  calendar: string,
  url: string,
  eventId: string,
  etag: string | null,
  current: { ics: string; etag: string },
  synced: string[] | undefined,
  zone: string,
  shape: EventShape | null = null,
) {
  if (etag && current.etag && sameVersion(url, etag, current.etag)) return true;
  const seen = davEvents(url, current.ics, current.etag, zone)?.find((e) => e.id === eventId);
  if (seen && !seen.deleted && synced?.includes(contentHash(shapeRemote(seen, shape)))) return true;
  if (!etag) return false;
  const listed = (await client.multiget(calendar, [url], false)).get(url)?.etag;
  return !!listed && sameVersion(url, etag, listed);
}
const davWindow = (now: number) => ({ from: Temporal.Instant.fromEpochMilliseconds(now - WINDOW_PAST_DAYS * DAY_MS), to: Temporal.Instant.fromEpochMilliseconds(now + WINDOW_FUTURE_DAYS * DAY_MS) });
// The events of one resource: a single event, or the occurrences of a series
// in the window. Null: a series this engine does not expand (left alone).
function davEvents(url: string, ics: string, etag: string, zone: string): RemoteEvent[] | null {
  const path = new URL(url).pathname;
  const parsed = icsOccurrences(ics, zone, davWindow(Date.now()), MAX_OCCURRENCES);
  if (!parsed) return [];
  if (parsed.unsupported) {
    if (!unsupportedSeries.has(path)) {
      unsupportedSeries.add(path);
      console.error(`Calendar sync: CalDAV series not expanded (${parsed.unsupported.slice(0, 40)})`);
    }
    return null;
  }
  const xRow = /^X-FLOWPLAN-ROW:([\w-]+)\s*$/m.exec(ics)?.[1];
  return parsed.occurrences.map((o) => {
    const id = o.rid ? `${path}#${o.rid}` : path;
    if (o.cancelled) return goneEvent(id);
    // An occurrence of a series is not the one event a record was sent as.
    const row = o.rid ? undefined : (rowInFooter(o.description) ?? xRow);
    return {
      id,
      ...(row ? { row } : {}),
      deleted: false,
      title: o.title,
      allDay: o.allDay,
      start: o.start,
      end: o.end,
      description: stripFooter(o.description),
      updated: o.updated,
      attendees: o.attendees,
      place: o.location,
      organizedBy: o.organizer,
      show: o.show,
      etag,
    };
  });
}
// Whether the original start of an occurrence id lies in the sync window:
// only then does its absence mean it was removed.
function ridInWindow(rid: string) {
  const o = ridStart(rid);
  if (!o) return false;
  const w = davWindow(Date.now());
  const ms = o.allDay ? Date.parse(`${o.date}T00:00:00Z`) : o.instant.epochMilliseconds;
  return ms >= w.from.epochMilliseconds - DAY_MS && ms <= w.to.epochMilliseconds;
}
const caldav: Adapter = {
  async calendars(conn) {
    return withDav(conn, async (client, secret) =>
      (await client.calendars(secret.home))
        .filter((c) => c.writable)
        .map((c, i) => ({ id: c.url, name: c.name, primary: i === 0, ...(c.color ? { color: c.color } : {}) })),
    );
  },
  async changes(conn, calendarId, token, known, zone) {
    return withDav(conn, async (client, secret) => {
      const calendar = davCalendar(secret, calendarId);
      // The linked events by resource, with the etags stored for them.
      const knownUrls = new Map<string, { ids: string[]; etags: Set<string | null> }>();
      for (const [eventId, etag] of known) {
        const url = canonicalUrl(resourceOf(eventId), calendar);
        if (!url) continue;
        const entry = knownUrls.get(url) || { ids: [], etags: new Set() };
        entry.ids.push(eventId);
        entry.etags.add(etag);
        knownUrls.set(url, entry);
      }
      const changedSince = (url: string, etag: string) => {
        const entry = knownUrls.get(url);
        return !entry || [...entry.etags].some((e) => !e || !sameVersion(url, e, etag));
      };
      const events: RemoteEvent[] = [];
      const read = (url: string, value: { etag: string; ics: string }) => {
        const linked = knownUrls.get(url)?.ids || [];
        if (!value.etag) {
          // Deleted: the resource, and with it every linked occurrence.
          for (const id of linked.length ? linked : [new URL(url).pathname]) events.push(goneEvent(id));
          return;
        }
        const found = davEvents(url, value.ics, value.etag, zone);
        if (!found) return;
        events.push(...found);
        // Linked occurrences no longer there (EXDATE, a shorter series) are
        // removed – those outside the window only moved out of sight.
        const seen = new Set(found.map((e) => e.id));
        for (const id of linked) if (!seen.has(id) && (!ridIn(id) || ridInWindow(ridIn(id)))) events.push(goneEvent(id));
      };
      // RFC 6578: only what changed since the token.
      if (token?.startsWith("s:")) {
        let changes: Awaited<ReturnType<CalDavClient["changes"]>> | null = null;
        try {
          changes = await client.changes(calendar, token.slice(2));
        } catch (error) {
          // Announced but not answered: compare etags instead.
          if (!(error instanceof DavFailed && [405, 501].includes(error.status))) throw error;
        }
        if (changes) {
          const wanted: string[] = [];
          for (const [url, etag] of changes.changed) {
            if (!etag) read(url, { etag: "", ics: "" });
            else if (etag === "?" || changedSince(url, etag)) wanted.push(url);
          }
          for (const [url, value] of await client.multiget(calendar, wanted.slice(0, MAX_EVENTS), true)) read(url, value);
          return { events, token: `s:${changes.token}` };
        }
        token = null;
      }
      // Otherwise the ctag says whether anything changed, the etags what.
      const state = await client.state(calendar);
      if (token?.startsWith("c:") && state.ctag && token.slice(2) === state.ctag) return { events, token };
      const full = !token;
      const now = Date.now();
      const listing = await client.query(calendar, davTime(windowStart(now)), davTime(windowEnd(now)), full);
      // Linked events outside the listing: deleted, or moved out of the window.
      const missing = [...knownUrls.keys()].filter((url) => !listing.has(url));
      const checked = missing.length ? await client.multiget(calendar, missing, false) : new Map<string, { etag: string; ics: string }>();
      const wanted: string[] = [];
      for (const [url, value] of [...listing, ...checked]) {
        if (!value.etag || value.ics) read(url, value);
        else if (changedSince(url, value.etag)) wanted.push(url);
        if (events.length + wanted.length >= MAX_EVENTS) break;
      }
      for (const [url, value] of await client.multiget(calendar, wanted, true)) read(url, value);
      return { events, token: state.syncToken ? `s:${state.syncToken}` : `c:${state.ctag}` };
    });
  },
  async create(conn, calendarId, event, _zone, rowId, link) {
    return withDav(conn, async (client, secret) => {
      const uid = randomUUID();
      const url = `${davCalendar(secret, calendarId)}${uid}.ics`;
      const ics = newIcsEvent({ ...event, description: describe(event.description, link) }, { uid, link, rowId });
      let saved: Awaited<ReturnType<CalDavClient["put"]>>;
      try {
        saved = await client.put(url, ics, { create: true });
      } catch (error) {
        if (!(error instanceof DavChanged)) throw error;
        // There already: davSend() sent it again after an error.
        const there = await client.get(url);
        if (!there) throw new EventRefused(403, NOT_ALLOWED);
        saved = { url, etag: there.etag };
      }
      if (!saved) throw new DavFailed("event write", 404);
      return { ...event, id: new URL(saved.url).pathname, deleted: false, updated: new Date().toISOString(), attendees: [], etag: saved.etag };
    });
  },
  // A single event, or one occurrence of a series (its override; the series
  // itself is not changed from Flowplan, as with Google and Microsoft).
  async update(conn, calendarId, eventId, event, zone, _rowId, link, etag, synced) {
    return withDav(conn, async (client, secret) => {
      const calendar = davCalendar(secret, calendarId);
      const url = canonicalUrl(resourceOf(eventId), calendar);
      if (!url) return null;
      const rid = ridIn(eventId);
      const current = await client.get(url);
      if (!current) return null;
      // Changed there since it was last read: the next run applies the
      // conflict rule. Only when it is really another version – some servers
      // answer a GET with another etag than their WebDAV properties name, or
      // a new one on every read (#881).
      const shape = shapeOf(event);
      if (etag && current.etag && !sameVersion(url, etag, current.etag) && !(await unchangedSince(client, calendar, url, eventId, etag, current, synced, zone, shape)))
        throw new DavChanged();
      if (rid) {
        // The occurrence must still be part of the series.
        const parsed = icsOccurrences(current.ics, zone, davWindow(Date.now()), MAX_OCCURRENCES);
        const exists = parsed?.occurrences.some((o) => o.rid === rid) || (parsed && !parsed.unsupported && !ridInWindow(rid));
        if (!exists) return null;
      }
      let ics: string;
      try {
        ics = patchIcsEvent(current.ics, { ...event, description: describe(event.description, link) }, rid, zone);
      } catch {
        return null;
      }
      // If-Match: the etag of the GET; refused (412), the one last seen in the
      // WebDAV properties – if the server still has that version, nothing
      // changed there meanwhile. Each also as the server spelled it: a
      // server with weak etags only (W/"…") matches only those (#968).
      const versions = [...new Set([current.etag, etag || ""].flatMap((e) => (e ? [opaque(e), e.trim()] : [])).filter(Boolean))];
      let saved: Awaited<ReturnType<CalDavClient["put"]>> = null;
      try {
        for (let i = 0; ; i++) {
          try {
            saved = await client.put(url, ics, { etag: versions[i] });
            break;
          } catch (error) {
            if (!(error instanceof DavChanged) || i + 1 >= versions.length) throw error;
          }
        }
      } catch (error) {
        if (!(error instanceof DavChanged)) throw error;
        // Refused for every version (#968): servers whose If-Match never
        // matches (etags new on every read, compared their own way). What
        // the event shows decides: already as wanted, nothing to write; as
        // last synced, nobody changed it there and it is written without
        // If-Match; anything else is a change in the calendar.
        const again = await client.get(url);
        if (!again) return null;
        const seen = davEvents(url, again.ics, again.etag, zone)?.find((e) => e.id === eventId);
        if (!seen || seen.deleted) throw error;
        if (contentHash(shapeRemote(seen, shape)) === contentHash(event)) return { ...event, id: eventId, deleted: false, updated: new Date().toISOString(), attendees: [], etag: again.etag };
        if (!(await unchangedSince(client, calendar, url, eventId, etag, again, synced, zone, shape))) throw error;
        try {
          saved = await client.put(url, patchIcsEvent(again.ics, { ...event, description: describe(event.description, link) }, rid, zone), {});
        } catch (retry) {
          throw retry instanceof DavChanged ? retry : error;
        }
        if (!saved) return null;
        wrote(url, again.etag, saved.etag);
      }
      if (!saved) return null;
      wrote(url, current.etag, saved.etag);
      if (etag) wrote(url, etag, saved.etag);
      return { ...event, id: rid ? eventId : new URL(saved.url).pathname, deleted: false, updated: new Date().toISOString(), attendees: [], etag: saved.etag };
    });
  },
  // A single event is deleted; an occurrence of a series gets an EXDATE.
  async remove(conn, calendarId, eventId, etag, zone, synced, shape) {
    await withDav(conn, async (client, secret) => {
      const calendar = davCalendar(secret, calendarId);
      const url = canonicalUrl(resourceOf(eventId), calendar);
      if (!url) return;
      const rid = ridIn(eventId);
      if (!rid) {
        const versions = [...new Set([opaque(etag || ""), (etag || "").trim()].filter(Boolean))];
        for (const version of versions)
          try {
            return void (await client.remove(url, version));
          } catch (error) {
            if (!(error instanceof DavChanged)) throw error;
          }
        if (!versions.length) return void (await client.remove(url));
        // Refused for every version (#968): unchanged since the last sync, it
        // goes without If-Match; changed there, it stays (the next run reads
        // it and applies the conflict rule). An event the server rewrote on
        // our last write (#977: an all-day event stored its own way) is
        // still unchanged – it stayed in the calendar for good otherwise.
        const current = await client.get(url);
        if (!current) return;
        if (!(await unchangedSince(client, calendar, url, eventId, etag, current, synced, zone, shape))) throw new DavChanged();
        return void (await client.remove(url));
      }
      const current = await client.get(url);
      if (!current) return;
      if (etag && current.etag && !sameVersion(url, etag, current.etag) && !(await unchangedSince(client, calendar, url, eventId, etag, current, synced, zone, shape)))
        throw new DavChanged();
      let saved: Awaited<ReturnType<CalDavClient["put"]>> = null;
      try {
        saved = await client.put(url, excludeIcsOccurrence(current.ics, rid, zone), { etag: opaque(current.etag || etag || "") || undefined });
      } catch (error) {
        // Refused although unchanged (#968): once more without If-Match.
        if (!(error instanceof DavChanged)) throw error;
        const again = await client.get(url);
        if (!again) return;
        if (!(await unchangedSince(client, calendar, url, eventId, etag, again, synced, zone, shape))) throw error;
        saved = await client.put(url, excludeIcsOccurrence(again.ics, rid, zone), {});
        if (saved) wrote(url, again.etag, saved.etag);
        return;
      }
      if (saved) wrote(url, current.etag, saved.etag);
    });
  },
};

const connectInput = z.object({
  url: z.string().trim().min(1).max(2000),
  username: z.string().trim().min(1).max(300),
  password: z.string().min(1).max(1000),
});
// Connects a CalDAV account: finds the calendar home from the address
// (/.well-known/caldav, principal, home), checks that it holds a calendar
// the account may write, and stores everything sealed. The same account
// again (username and server) replaces the stored password.
export async function connectCalDav(user: Identity, input: unknown) {
  if (user.demo || user.apiScope) throw new HttpError(403, "Kalender lassen sich nur im Browser verbinden.");
  if (!caldavEnabled()) throw new HttpError(503, "Diese Kalenderverbindung ist auf dieser Instanz nicht eingerichtet.");
  const b = connectInput.parse(input);
  // Each attempt asks a server of the person's choice: not a password guesser.
  if (!allow(`caldav-connect:${user.id}`, 20, 60 * 60_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
  let start: URL;
  try {
    start = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(b.url) ? b.url : `https://${b.url}`);
  } catch {
    throw new HttpError(400, "Ungültige Server-Adresse.");
  }
  if (start.search) throw new HttpError(400, "Ungültige Server-Adresse.");
  await checkDavUrl(start);
  const credentials = { username: b.username, password: b.password };
  // Discovery may be redirected (/.well-known/caldav, iCloud's partitions);
  // every target is checked like the address itself.
  const client = new CalDavClient(davSend(credentials, null), checkDavUrl);
  let home: string, principal: string, calendars;
  try {
    ({ home, principal } = await client.discover(start));
    calendars = (await client.calendars(home)).filter((c) => c.writable);
  } catch (error) {
    throw await davError(error, null);
  }
  // The account's addresses, for ORGANIZER (#1035): none when the server
  // names none or refuses to.
  const addresses = await client.addresses(principal).then(davAddresses, () => []);
  if (!calendars.length) throw new HttpError(400, "Dieses Konto hat keinen Kalender, in den Flowplan schreiben darf.");
  // "anna@cloud.example.org", or "anna@icloud.com (caldav.icloud.com)".
  const account = (b.username.includes("@") ? `${b.username} (${start.host})` : `${b.username}@${start.host}`).slice(0, 300);
  const existing = await one<{ id: string }>("SELECT id FROM calendar_connections WHERE user_id=? AND provider='caldav' AND account=?", user.id, account);
  const cid = existing?.id || id();
  const sealed = sealSecret(JSON.stringify({ server: start.toString(), home, ...credentials, principal, addresses, addressesAt: Date.now() } satisfies CalDavSecret), caldavAad(cid));
  if (existing) await run("UPDATE calendar_connections SET refresh_token=?,access_token=NULL,access_expires=0,last_error=NULL WHERE id=?", sealed, cid);
  else
    await run(
      "INSERT INTO calendar_connections(id,user_id,provider,account,refresh_token,access_token,access_expires,created_at) VALUES(?,?,?,?,?,NULL,0,?)",
      cid,
      user.id,
      "caldav",
      account,
      sealed,
      Date.now(),
    );
  await audit(user.id, "calendar.connect", cid, "caldav");
  return { id: cid, account, calendars: calendars.map((c, i) => ({ id: c.url, name: c.name, primary: i === 0 })) };
}

const davAddresses = (list: string[]) => list.filter(validEmail).slice(0, 20);
// The addresses a CalDAV account is known by (#1035): stored with the
// connection; connections from before are asked once (again a day after
// an empty answer). Never logged.
export async function caldavAddresses(conn: ConnectionRow): Promise<string[]> {
  const secret = caldavSecret(conn);
  if (secret.addresses && (secret.addresses.length || Date.now() - (secret.addressesAt || 0) < DAY_MS)) return secret.addresses;
  let addresses: string[] = [];
  let principal = secret.principal || "";
  try {
    addresses = await withDav(conn, async (client) => {
      if (!principal) principal = (await client.discover(new URL(secret.home))).principal;
      return davAddresses(await client.addresses(principal));
    });
  } catch {
    addresses = [];
  }
  const next: CalDavSecret = { ...secret, ...(principal ? { principal } : {}), addresses, addressesAt: Date.now() };
  await run("UPDATE calendar_connections SET refresh_token=? WHERE id=?", sealSecret(JSON.stringify(next), caldavAad(conn.id)), conn.id);
  return addresses;
}
// The ORGANIZER of the account's events: the address that is the username,
// else the first one the server names.
function organizerOf(secret: Pick<CalDavSecret, "username">, addresses: string[], name: string): IcsOrganizer | null {
  if (!addresses.length) return null;
  const email = addresses.find((a) => a === secret.username.trim().toLowerCase()) || addresses[0];
  return { email, name: (name || "").replace(/\s+/g, " ").trim().slice(0, 100), self: addresses };
}

const adapters: Record<CalendarProvider, Adapter> = { google, microsoft, caldav };

/* ---------- Connections and mappings ---------- */

export async function ownConnection(user: Identity, connectionId: unknown) {
  const conn = await one<ConnectionRow>("SELECT * FROM calendar_connections WHERE id=? AND user_id=?", z.uuid().parse(connectionId), user.id);
  if (!conn) throw new HttpError(404, "Kalenderverbindung nicht gefunden.");
  return conn;
}
// Connected for booking pages only (#1666): its rights do not reach a sync.
const NOT_FOR_SYNC = "Dieses Konto ist bisher nur für die Terminbuchung freigegeben. Melde dich unter „Kalender verbinden“ noch einmal bei Google oder Microsoft an, um es zu synchronisieren.";
export async function listExternalCalendars(user: Identity, connectionId: unknown) {
  const conn = await ownConnection(user, connectionId);
  if (!allows(conn, "sync")) throw new HttpError(409, NOT_FOR_SYNC);
  return adapters[conn.provider].calendars(conn);
}
async function viewsOf(pageId: string) {
  const d = await one<{ fields: string; views: string }>("SELECT fields,views FROM databases WHERE page_id=?", pageId);
  if (!d) throw new HttpError(400, "Keine Datenbank.");
  return { fields: JSON.parse(d.fields) as Field[], views: JSON.parse(d.views) as View[] };
}
const mappingInput = z.object({
  connectionId: z.uuid(),
  calendarId: z.string().min(1).max(1000),
  calendarName: z.string().max(300).optional(),
  // The calendar is already synced with another view of the caller (#964):
  // move that sync here instead of refusing.
  move: z.boolean().optional(),
});
// The view it syncs with, or a database made with the sync (#1752).
const mappingPlace = z.union([z.object({ newDatabase: newCalendarDatabase }), z.object({ newDatabase: z.undefined().optional(), pageId: z.uuid(), viewId: z.string().min(1).max(100) })]);
// One external calendar per view and person; a calendar belongs to one view.
export async function saveCalendarMapping(user: Identity, input: unknown) {
  const b = mappingInput.parse(input);
  const place = mappingPlace.parse(input);
  const conn = await ownConnection(user, b.connectionId);
  if (!allows(conn, "sync")) throw new HttpError(409, NOT_FOR_SYNC);
  // A CalDAV calendar is an address on the connection's server.
  if (conn.provider === "caldav") b.calendarId = davCalendar(caldavSecret(conn), b.calendarId);
  const { pageId, viewId } = place.newDatabase ? await createCalendarDatabase(user, place.newDatabase) : place;
  const page = await requirePage(user, pageId, true);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  await requireUnlocked(user, page);
  const { fields, views } = await viewsOf(page.id);
  const view = views.find((v) => v.id === viewId);
  if (!view) throw new HttpError(404, "Ansicht nicht gefunden.");
  if (!scheduleFields(fields, view).start) throw new HttpError(400, "Diese Ansicht hat kein Datum.");
  const taken = await one<{ id: string; page_id: string; view_id: string }>(
    "SELECT id,page_id,view_id FROM calendar_sync_mappings WHERE connection_id=? AND calendar_id=?",
    conn.id,
    b.calendarId,
  );
  const elsewhere = taken && (taken.page_id !== page.id || taken.view_id !== view.id) ? taken : null;
  if (elsewhere && !b.move) throw new HttpError(409, "Dieser Kalender ist schon mit einer anderen Ansicht verbunden.");
  const current = await one<{ id: string; connection_id: string; calendar_id: string }>(
    "SELECT id,connection_id,calendar_id FROM calendar_sync_mappings WHERE user_id=? AND page_id=? AND view_id=?",
    user.id,
    page.id,
    view.id,
  );
  if (elsewhere) {
    // The connection is the caller's, so the sync it is taken by is theirs too.
    if (current) await run("DELETE FROM calendar_sync_mappings WHERE id=?", current.id);
    if (elsewhere.page_id === page.id) {
      // Another view of the same database (a deleted or duplicated one): the
      // records are the same, so the links and the sync state stay. A run
      // under way ends with the view it began with; then this one is due.
      await run(
        "UPDATE calendar_sync_mappings SET view_id=?,calendar_name=?,last_error=NULL,failures=0,next_at=0 WHERE id=?",
        view.id,
        b.calendarName || "",
        elsewhere.id,
      );
      return { id: elsewhere.id };
    }
    // Another database: its records are not these, so the sync starts anew.
    await run("DELETE FROM calendar_sync_mappings WHERE id=?", elsewhere.id);
  }
  if (current && current.connection_id === conn.id && current.calendar_id === b.calendarId) {
    await run("UPDATE calendar_sync_mappings SET calendar_name=? WHERE id=?", b.calendarName || "", current.id);
    return { id: current.id };
  }
  if (current) await run("DELETE FROM calendar_sync_mappings WHERE id=?", current.id);
  const mid = id();
  await run(
    "INSERT INTO calendar_sync_mappings(id,connection_id,user_id,page_id,view_id,calendar_id,calendar_name,created_at) VALUES(?,?,?,?,?,?,?,?)",
    mid,
    conn.id,
    user.id,
    page.id,
    view.id,
    b.calendarId,
    b.calendarName || "",
    Date.now(),
  );
  return { id: mid };
}
export async function deleteCalendarMapping(user: Identity, input: unknown) {
  const mid = z.object({ id: z.uuid() }).parse(input).id;
  if (!(await run("DELETE FROM calendar_sync_mappings WHERE id=? AND user_id=?", mid, user.id)).changes)
    throw new HttpError(404, "Kalenderzuordnung nicht gefunden.");
}
export async function disconnectCalendar(user: Identity, input: unknown) {
  const cid = z.object({ connectionId: z.uuid() }).parse(input).connectionId;
  if (!(await run("DELETE FROM calendar_connections WHERE id=? AND user_id=?", cid, user.id)).changes)
    throw new HttpError(404, "Kalenderverbindung nicht gefunden.");
  await audit(user.id, "calendar.disconnect", cid);
}
// The view a mapping syncs, as the dialog and the settings name it: gone
// when the view was deleted or has no date any more (#964).
async function mappedViews(pageIds: string[]) {
  const databases = new Map<string, { fields: Field[]; views: View[] }>();
  for (const pid of new Set(pageIds)) {
    const d = await one<{ fields: string; views: string }>("SELECT fields,views FROM databases WHERE page_id=?", pid);
    if (d) databases.set(pid, { fields: JSON.parse(d.fields) as Field[], views: JSON.parse(d.views) as View[] });
  }
  return (pageId: string, viewId: string) => {
    const d = databases.get(pageId);
    const view = d?.views.find((v) => v.id === viewId);
    return { viewName: view?.name || "", viewMissing: !d || !view || !scheduleFields(d.fields, view).start };
  };
}
function unsyncedIn(raw: string | null): SyncResult["unsynced"] {
  try {
    const counts = (JSON.parse(raw || "{}") as Partial<StoredToken>).unsynced || {};
    return Object.fromEntries(Object.entries(counts).filter(([k, v]) => (k === "no-start" || k === "invalid-date") && Number.isInteger(v) && v > 0));
  } catch {
    return {};
  }
}
// What the settings and the mapping dialog show: all the person's mappings,
// also those of a page in the trash or of a view that is gone, so they can
// still be ended (#964).
export async function calendarSyncStatus(user: Identity, pageId?: string | null) {
  const rows = await all<{
    id: string;
    connection_id: string;
    page_id: string;
    title: string;
    deleted_at: string | null;
    view_id: string;
    calendar_id: string;
    calendar_name: string;
    last_sync_at: number | null;
    last_error: string | null;
    failures: number;
    next_at: number;
    sync_token: string | null;
    lease: number;
    progress: string | null;
    items: number;
  }>(
    `SELECT m.id,m.connection_id,m.page_id,p.title,p.deleted_at,m.view_id,m.calendar_id,m.calendar_name,m.last_sync_at,m.last_error,m.failures,m.next_at,m.sync_token,m.lease,m.progress,
       (SELECT COUNT(*) FROM calendar_sync_items i WHERE i.mapping_id=m.id) AS items
     FROM calendar_sync_mappings m JOIN pages p ON p.id=m.page_id
     WHERE m.user_id=? ${pageId ? "AND m.page_id=?" : ""} ORDER BY m.created_at`,
    ...(pageId ? [user.id, pageId] : [user.id]),
  );
  const viewOf = await mappedViews(rows.map((m) => m.page_id));
  return {
    providers: calendarProviders.map((p) => ({ id: p, configured: providerConfigured(p) })),
    connections: (await all<{ id: string; provider: CalendarProvider; account: string; last_error: string | null; created_at: number; scope: string | null }>(
      "SELECT id,provider,account,last_error,created_at,scope FROM calendar_connections WHERE user_id=? ORDER BY created_at",
      user.id,
    )).map((c) => ({ id: c.id, provider: c.provider, account: c.account, lastError: c.last_error, createdAt: c.created_at, sync: allows(c, "sync") })),
    mappings: rows.map((m) => ({
      id: m.id,
      connectionId: m.connection_id,
      pageId: m.page_id,
      pageTitle: m.title,
      pageDeleted: !!m.deleted_at,
      viewId: m.view_id,
      ...viewOf(m.page_id, m.view_id),
      calendarId: m.calendar_id,
      calendarName: m.calendar_name,
      lastSyncAt: m.last_sync_at,
      lastError: m.last_error,
      // Failed runs back off (20 minutes, 40 … a day): when the next one is.
      failures: m.failures,
      nextAt: m.next_at,
      events: m.items,
      // Records of the view the last run left out, by reason (#965).
      unsynced: unsyncedIn(m.sync_token),
      // A run is under way, on whichever process, and how far it is.
      syncing: m.lease > Date.now() ? { done: null, total: null, ...(JSON.parse(m.progress || "{}") as { done?: number; total?: number }) } : null,
    })),
  };
}
// Attendees of the calendar events behind a record (meeting notes).
export async function syncedAttendees(rowId: string): Promise<Attendee[]> {
  const seen = new Map<string, Attendee>();
  for (const item of await all<{ attendees: string }>("SELECT attendees FROM calendar_sync_items WHERE row_id=?", rowId))
    try {
      for (const a of JSON.parse(item.attendees) as Attendee[]) if (a.email && !seen.has(a.email)) seen.set(a.email, { email: a.email, name: a.name || "" });
    } catch {}
  return [...seen.values()];
}

/* ---------- Sync engine ---------- */

type MappingRow = {
  id: string;
  connection_id: string;
  user_id: string;
  page_id: string;
  view_id: string;
  calendar_id: string;
  sync_token: string | null;
  failures: number;
};
// `seen` (this run only): the content hash of the event as the pull read
// it, when the conflict rule kept the record's side – a later write or
// removal of the event is not refused for that version (#977).
// `attendees`: as stored (the event's attendees, Flowplan's own flagged, #1035).
type Item = { row_id: string; event_id: string; hash: string; etag: string | null; seen?: string; attendees?: string | null; free_busy?: string | null };
type Context = {
  mapping: MappingRow;
  conn: ConnectionRow;
  adapter: Adapter;
  user: Identity;
  page: Page;
  view: View;
  fields: Field[];
  zone: string;
  canWrite: boolean;
  // The view's properties in title and description (#844); null: none.
  decor: EventDecor | null;
  // Location and attendees (CalDAV, #1035); null: neither is mapped.
  extras: EventExtras | null;
  // The account as ORGANIZER; null: unknown (attendees get no RSVP).
  organizer: IcsOrganizer | null;
};
export type SyncResult = {
  pulled: number;
  created: number;
  updated: number;
  deleted: number;
  pushed: number;
  removed: number;
  conflicts: number;
  skipped: number;
  // Records of the view left out, by reason (#965).
  unsynced: Partial<Record<UnsyncedReason, number>>;
  // Nothing done: another run has the mapping just now.
  running?: true;
  // Some of the records are still to go out, and the run got ahead.
  more?: true;
};

/* One run at a time */

// Two runs of a mapping at once would both create what is new: the events,
// and from the other one's events new records. So a run takes the mapping's
// turn first, in the database: the worker runs on one process or instance,
// "Jetzt synchronisieren" wherever its request lands. The turn is renewed
// while the run lives; one that was cut off leaves it to run out.
const TURN_MS = 3 * 60_000;
const RENEW_MS = 30_000;
// `done` of `total` changes, both ways (null: not known yet). `started`: by
// a person who may be watching.
type Turn = { id: string; mappingId: string; until: number; seen: number; lost: boolean; done: number; total: number | null; started?: true };
// Somebody else has the mapping, or it was ended.
class TurnLost extends Error {}
async function takeTurn(mappingId: string): Promise<Turn | null> {
  const now = Date.now(),
    turn: Turn = { id: randomUUID(), mappingId, until: now + TURN_MS, seen: now, lost: false, done: 0, total: null };
  return (await run("UPDATE calendar_sync_mappings SET lease=?,run_id=?,progress=NULL WHERE id=? AND lease<?", turn.until, turn.id, mappingId, now)).changes ? turn : null;
}
async function renewTurn(turn: Turn) {
  const now = Date.now();
  const progress = turn.total === null ? null : JSON.stringify({ done: turn.done, total: turn.total });
  if ((await run("UPDATE calendar_sync_mappings SET lease=?,progress=? WHERE id=? AND run_id=?", now + TURN_MS, progress, turn.mappingId, turn.id)).changes) turn.until = now + TURN_MS;
  else turn.lost = true;
  turn.seen = now;
}
// Asked before every write, at most every two seconds in the database; how
// far the run is goes with it.
async function stillMine(turn: Turn) {
  if (!turn.lost && Date.now() - turn.seen >= 2000) await renewTurn(turn);
  if (turn.lost || Date.now() >= turn.until) throw new TurnLost();
  if (turn.total) await jobProgress(turn.done / turn.total);
}
const giveBack = async (turn: Turn) =>
  void (await run("UPDATE calendar_sync_mappings SET lease=0,run_id=NULL,progress=NULL WHERE id=? AND run_id=?", turn.mappingId, turn.id).catch(() => {}));
async function withTurn<T>(turn: Turn, work: () => Promise<T>): Promise<T> {
  const timer = setInterval(() => void renewTurn(turn).catch(() => {}), RENEW_MS);
  timer.unref?.();
  try {
    return await work();
  } finally {
    clearInterval(timer);
    await giveBack(turn);
  }
}

async function identityOf(userId: string): Promise<Identity | null> {
  const account = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0 AND demo_until IS NULL", userId);
  if (!account) return null;
  const groups = (await all<{ group_id: string }>("SELECT group_id FROM group_members WHERE user_id=?", userId)).map((g) => g.group_id);
  return { ...account, groups, isAdmin: false } as Identity;
}
async function contextOf(mapping: MappingRow): Promise<Context> {
  const conn = await one<ConnectionRow>("SELECT * FROM calendar_connections WHERE id=?", mapping.connection_id);
  if (!conn) throw new HttpError(404, "Kalenderverbindung nicht gefunden.");
  const user = await identityOf(mapping.user_id);
  if (!user) throw new HttpError(403, "Keine Berechtigung für diese Seite.");
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", mapping.page_id);
  const role = page ? (await pageRole(user, page)) : null;
  if (!page || !role) throw new HttpError(403, "Keine Berechtigung für diese Seite.");
  // Behind a journal PIN the calendar stays closed, as its feed and CalDAV do.
  if (await journalLocked(user, page)) throw new HttpError(423, "Dieses Journal ist gesperrt.");
  const { fields, views } = await viewsOf(page.id);
  const view = views.find((v) => v.id === mapping.view_id);
  if (!view || !scheduleFields(fields, view).start) throw new HttpError(404, "Ansicht nicht gefunden.");
  const calendar = calendarSchema.safeParse(view.calendar);
  const zone = calendar.success ? calendar.data.timeZone : "UTC";
  // Location and attendees only towards CalDAV servers (#1035).
  const config = eventTextSchema.safeParse(view.eventText);
  let extras: EventExtras | null = null,
    organizer: IcsOrganizer | null = null;
  if (conn.provider === "caldav" && config.success && eventExtrasActive(config.data)) {
    const self = config.data.attendees?.length ? await caldavAddresses(conn) : [];
    extras = await eventExtras(user, page, fields, view, self);
    if (extras?.attendees) organizer = organizerOf(caldavSecret(conn), self, user.name);
  }
  return {
    mapping,
    conn,
    adapter: adapters[conn.provider],
    user,
    page,
    view,
    fields,
    zone,
    // A view placed by a formula (#1385) only sends: its dates are computed.
    canWrite: (role === "owner" || role === "editor") && !page.locked && !scheduleFields(fields, view).computed,
    decor: await eventDecor(user, page, fields, view, zone),
    extras,
    organizer,
  };
}
type LiveRow = Row & { role?: string };
async function rowsOf(ctx: Context, ids?: string[]): Promise<LiveRow[]> {
  const raw = ids
    ? (await flatMapAsync(ids, async (rid) => {
        const r = await one<Row & { cells: string }>("SELECT * FROM rows WHERE id=? AND page_id=?", rid, ctx.page.id);
        return r ? [r] : [];
      }))
    : (await all<Row & { cells: string }>("SELECT * FROM rows WHERE page_id=?", ctx.page.id));
  const parsed = raw.map((r) => ({ ...r, cells: JSON.parse(r.cells as unknown as string) }) as Row);
  const rows = (await visibleRows(ctx.user, ctx.page, parsed)) as LiveRow[];
  // Placed by a formula (#1385): the events go out with its computed value.
  return scheduleFields(ctx.fields, ctx.view).computed ? rows.map((r) => ({ ...r, cells: computedCells(r, ctx.fields) })) : rows;
}
const viewed = (ctx: Context, rows: LiveRow[]) => queryRows(rows, ctx.fields, ctx.view, "", {}, {}, new Date(), { me: ctx.user.id });
const editable = (ctx: Context, row: LiveRow) => ctx.canWrite && (row.role === "owner" || row.role === "editor");
// What the calendar shows of a record. With the view's event text (#844)
// title and description carry the chosen properties, so a changed property
// changes the hash and the event goes out again.
// Why a record of the view stays out of the calendar (#965): shown in the
// sync status, never skipped silently. A record without any date is simply
// not an event.
export type UnsyncedReason = "no-start" | "invalid-date";
// The dates a record goes to the calendar with (#965), more forgiving than
// the calendar view's range: start and end of which only one has a time are
// an all-day event over their days, an end before the start is left out (a
// timed event then lasts an hour, an all-day one its first day), and an
// end property the view cannot use is ignored.
export function syncRange(
  row: Pick<Row, "cells">,
  fields: Field[],
  view: View,
  zone: string,
): { timed: boolean; start: string; end: string } | { unsynced: UnsyncedReason } | null {
  const { start, end, invalidEnd } = scheduleFields(fields, view);
  if (!start) return null;
  const a = row.cells[start.id],
    b = invalidEnd || !end ? undefined : row.cells[end.id];
  if (!a) return b ? { unsynced: "no-start" } : null;
  if (!validDateValue(a) || (b && !validDateValue(b))) return { unsynced: "invalid-date" };
  try {
    const day = (value: unknown) => (isTimed(value) ? instantOf(value as string, zone).toZonedDateTimeISO(zone).toPlainDate().toString() : String(value).slice(0, 10));
    if (isTimed(a) && (!b || isTimed(b))) {
      const first = instantOf(a as string, zone);
      const last = b ? instantOf(b as string, zone) : null;
      const until = last && Temporal.Instant.compare(first, last) < 0 ? last : first.add({ hours: 1 });
      return { timed: true, start: minute(first), end: minute(until) };
    }
    // Both without a time, or only one of them with one: all-day.
    const from = day(a),
      to = b ? day(b) : from;
    return { timed: false, start: from, end: to < from ? from : to };
  } catch {
    return { unsynced: "invalid-date" };
  }
}
export function localContent(row: Row, fields: Field[], view: View, zone: string, decor: EventDecor | null = null, extras: EventExtras | null = null): EventContent | null {
  const range = syncRange(row, fields, view, zone);
  if (!range || "unsynced" in range) return null;
  const title = cellText(row.cells[fields[0]?.id || ""]).slice(0, 500),
    text = documentText(row.content);
  return {
    title: decor ? decor.title(row, title) : title,
    allDay: !range.timed,
    start: range.start,
    end: range.end,
    description: decor ? decor.syncDescription(row, text) : text,
    ...(extras?.location ? { location: extras.place(row) } : {}),
    ...(extras?.attendees ? { guests: extras.guests(row) } : {}),
  };
}
const contentOf = (ctx: Context, row: Row): EventContent | null => {
  const local = localContent(row, ctx.fields, ctx.view, ctx.zone, ctx.decor, ctx.extras);
  return local && ctx.extras?.attendees ? { ...local, organizer: ctx.organizer } : local;
};
const shapeIn = (ctx: Context): EventShape | null =>
  ctx.extras ? { location: ctx.extras.location, guests: ctx.extras.attendees, self: ctx.extras.self } : null;
// The attendees stored with an item: the event's, those of Flowplan's
// record flagged `own` (also when the event lacks them).
function storedAttendees(raw: string | null | undefined): Attendee[] {
  try {
    const list = JSON.parse(raw || "[]");
    return Array.isArray(list) ? (list as Attendee[]).filter((a) => a && typeof a.email === "string") : [];
  } catch {
    return [];
  }
}
const ownIn = (raw: string | null | undefined) => new Set(storedAttendees(raw).filter((a) => a.own).map((a) => a.email));
function withOwn(remote: Attendee[], own: Iterable<Attendee | string>): Attendee[] {
  const mine = new Map([...own].map((a) => (typeof a === "string" ? [a, { email: a, name: "" }] : [a.email, a])));
  const out: Attendee[] = remote.map((a) => ({ email: a.email, name: a.name, ...(mine.has(a.email) ? { own: true } : {}) }));
  const listed = new Set(out.map((a) => a.email));
  for (const a of mine.values()) if (!listed.has(a.email)) out.push({ email: a.email, name: a.name, own: true });
  return out.slice(0, 400);
}
// The record's title from an event's: without the prefix or suffix the view
// adds (a title changed in the calendar is taken as it is).
const titleOf = (ctx: Context, event: EventContent, row?: Row) => (row && ctx.decor ? ctx.decor.stripTitle(row, event.title) : event.title);
function patchOf(ctx: Context, event: EventContent, row?: Row) {
  const { start, end } = scheduleFields(ctx.fields, ctx.view);
  const patch: Record<string, unknown> = { [ctx.fields[0].id]: titleOf(ctx, event, row) || ct("Termin", "Event||calendar") };
  // A record of which only start or end has a time went out all-day (#965):
  // moved in the calendar, that one keeps its time of day on the new date.
  const mixed = !!(row && end && event.allDay && row.cells[start!.id] && row.cells[end.id] && isTimed(row.cells[start!.id]) !== isTimed(row.cells[end.id]));
  const onDay = (value: unknown, date: string) => {
    if (!mixed || !isTimed(value)) return date;
    try {
      const day = Temporal.PlainDate.from(date);
      return minute(instantOf(value as string, ctx.zone).toZonedDateTimeISO(ctx.zone).with({ year: day.year, month: day.month, day: day.day }).toInstant());
    } catch {
      return date;
    }
  };
  patch[start!.id] = onDay(row?.cells[start!.id], event.start);
  // A one-day event: the end is the start (Start = Deadline, #881). Only a
  // record that had no end keeps it empty – the same one day.
  if (end) patch[end.id] = event.allDay && event.end === event.start && row && !row.cells[end.id] ? "" : onDay(row?.cells[end.id], event.end);
  // Location and attendees changed there (#1035): into the properties the
  // person may write.
  if (ctx.extras) Object.assign(patch, ctx.extras.writeBack(row, { location: event.location, guests: event.guests }));
  return patch;
}
// Why a record of the view is not in the calendar, if it has a date at all.
const unsyncedOf = (ctx: Context, row: Row) => {
  const range = syncRange(row, ctx.fields, ctx.view, ctx.zone);
  return range && "unsynced" in range ? range.unsynced : null;
};
const stamp = (sqlTime: string) => Date.parse(`${sqlTime.replace(" ", "T")}${/Z|[+-]\d\d:\d\d$/.test(sqlTime) ? "" : "Z"}`) || 0;
async function saveItem(ctx: Context, rowId: string, eventId: string, hashValue: string, attendees?: Attendee[], etag?: string) {
  await run(
    `INSERT INTO calendar_sync_items(mapping_id,row_id,event_id,hash,attendees,synced_at,etag) VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(mapping_id,row_id) DO UPDATE SET event_id=excluded.event_id,hash=excluded.hash,synced_at=excluded.synced_at,etag=excluded.etag${attendees ? ",attendees=excluded.attendees" : ""}`,
    ctx.mapping.id,
    rowId,
    eventId,
    hashValue,
    JSON.stringify(attendees || []),
    Date.now(),
    etag || null,
  );
}
const dropItem = async (ctx: Context, rowId: string) => await run("DELETE FROM calendar_sync_items WHERE mapping_id=? AND row_id=?", ctx.mapping.id, rowId);
async function conflict(ctx: Context, rowId: string, detail: Record<string, unknown>) {
  await audit(ctx.user.id, "calendar.sync.conflict", rowId, JSON.stringify({ mapping: ctx.mapping.id, event: detail.event, ...detail }));
}

// How the event counts in free/busy, kept with its item when it changed
// (NULL: busy, as for every item synced before).
async function keepShow(mappingId: string, event: RemoteEvent, items: Map<string, Item>) {
  const item = !event.deleted && event.show !== undefined ? items.get(event.id) : undefined;
  if (!item) return;
  const show = event.show === "busy" ? null : event.show!;
  if ((item.free_busy ?? null) === show) return;
  await run("UPDATE calendar_sync_items SET free_busy=? WHERE mapping_id=? AND row_id=?", show, mappingId, item.row_id);
  item.free_busy = show;
}
// The record an event without a link was made from: the run that created it
// was cut off before it noted the event, its answer got lost, or the
// calendar is connected anew. Linked again, instead of a second record that
// would go out as a second event. Not meant is a record that has its event
// here (this one is a copy), or that has one in another calendar and is not in
// this view, so it never went out here (this one was moved over).
// `named`: the events without a link by the record they name. Several are
// copies or the occurrences of a series made of the event: the one that still
// reads like the record is it, else the one on its dates; the others are
// events of their own.
type Named = Map<string, RemoteEvent[]>;
async function madeFrom(ctx: Context, event: RemoteEvent, named: Named): Promise<Row | null> {
  if (!event.row || !ctx.canWrite) return null;
  const links = await all<{ mapping_id: string }>("SELECT mapping_id FROM calendar_sync_items WHERE row_id=?", event.row);
  if (links.some((l) => l.mapping_id === ctx.mapping.id)) return null;
  const [row] = await rowsOf(ctx, [event.row]);
  const local = row && editable(ctx, row) ? contentOf(ctx, row) : null;
  if (!local || (links.length && !viewed(ctx, [row]).length)) return null;
  const same = named.get(event.row) ?? [];
  if (same.length < 2) return row;
  const hash = contentHash(local);
  const it = same.find((e) => contentHash(shapeRemote(e, shapeIn(ctx))) === hash) ?? same.find((e) => e.start === local.start && e.end === local.end);
  return it === event ? row : null;
}
// A calendar change applied to the database.
async function applyRemote(ctx: Context, event: RemoteEvent, items: Map<string, Item>, result: SyncResult, named: Named) {
  let item = items.get(event.id);
  if (!item && !event.deleted) {
    const row = await madeFrom(ctx, event, named);
    if (row) {
      // Without a common state: what differs below counts as changed on both sides.
      item = { row_id: row.id, event_id: event.id, hash: "", etag: event.etag || null, attendees: "[]" };
      await saveItem(ctx, row.id, event.id, "", [], event.etag);
      items.set(event.id, item);
    }
  }
  if (event.deleted) {
    if (!item) return;
    items.delete(event.id);
    const [row] = await rowsOf(ctx, [item.row_id]);
    const local = row && contentOf(ctx, row);
    if (!row) return await dropItem(ctx, item.row_id);
    if (local && contentHash(local) !== item.hash) {
      // Changed here since the last sync: the record stays and goes out again.
      await conflict(ctx, row.id, { event: event.id, winner: "local", reason: "deleted-in-calendar" });
      result.conflicts++;
      return await dropItem(ctx, row.id);
    }
    if (!editable(ctx, row)) return await dropItem(ctx, row.id);
    await transaction(async () => {
      await trashRow(ctx.user, ctx.page, row.id);
      await maintainRowOrders(ctx.page.id);
      await dropItem(ctx, row.id);
    }, ctx.user);
    result.deleted++;
    return;
  }
  // Location and attendees as Flowplan compares them (#1035).
  event = shapeRemote(event, shapeIn(ctx));
  const tracked = !!ctx.extras?.attendees;
  // Our own plain text that looked like HTML: read it as the text it is.
  if (event.plain !== undefined && item) {
    const [known] = await rowsOf(ctx, [item.row_id]);
    const local = known && contentOf(ctx, known);
    if (local && normalizeText(event.plain) === normalizeText(local.description)) event = { ...event, description: event.plain };
  }
  const remoteHash = contentHash(event);
  if (!item) {
    // New in the calendar: a new record, within the sync window.
    const now = Date.now();
    const startMs = Date.parse(event.allDay ? `${event.start}T00:00:00Z` : event.start);
    const endMs = Date.parse(event.allDay ? `${event.end}T23:59:59Z` : event.end);
    if (!ctx.canWrite || endMs < now - WINDOW_PAST_DAYS * DAY_MS || startMs > now + WINDOW_FUTURE_DAYS * DAY_MS) {
      result.skipped++;
      return;
    }
    const patch = patchOf(ctx, event);
    await assertFieldsWritable(ctx.user, ctx.page, ctx.fields, Object.keys(patch));
    // The values the view's filters ask for (#828), so the record shows in
    // the view; the event's title and dates win.
    const cells = { ...(await validFilterCells(ctx.user, ctx.page, ctx.fields, cellsFromFilters(ctx.fields, resolveMe(ctx.view, ctx.fields, ctx.user.id), Object.keys(patch)))), ...patch };
    const rid = id();
    const attendees = tracked ? withOwn(event.attendees, ctx.extras!.guests({ cells })) : event.attendees;
    await transaction(async () => {
      await run(
        "INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)",
        rid,
        ctx.page.id,
        JSON.stringify(cells),
        Date.now(),
        ctx.user.id,
        ctx.user.id,
      );
      await rowCreated(ctx.user, ctx.page, rid);
      if (event.description) await replaceRowDocument(rid, textToHtml(event.description), ctx.user.id);
      await saveItem(ctx, rid, event.id, remoteHash, attendees, event.etag);
    }, ctx.user);
    items.set(event.id, { row_id: rid, event_id: event.id, hash: remoteHash, etag: event.etag || null, attendees: JSON.stringify(attendees) });
    result.created++;
    return;
  }
  // The version seen now (CalDAV): what a push of the record names in If-Match.
  // Flowplan's own attendees stay flagged until both sides agree again (#1035).
  const seenAttendees = tracked ? withOwn(event.attendees, ownIn(item.attendees)) : event.attendees;
  item.attendees = JSON.stringify(seenAttendees);
  if (event.etag) {
    await run("UPDATE calendar_sync_items SET attendees=?,etag=? WHERE mapping_id=? AND row_id=?", item.attendees, event.etag, ctx.mapping.id, item.row_id);
    item.etag = event.etag;
  } else await run("UPDATE calendar_sync_items SET attendees=? WHERE mapping_id=? AND row_id=?", item.attendees, ctx.mapping.id, item.row_id);
  // Unchanged in the calendar (also our own change coming back).
  if (remoteHash === item.hash) return;
  const [row] = await rowsOf(ctx, [item.row_id]);
  if (!row) return; // deleted here: the push removes the event
  const local = contentOf(ctx, row);
  const localHash = local ? contentHash(local) : null;
  // Both sides agree on the attendees: the record's are Flowplan's own now.
  const agreed = () => {
    const list = tracked ? withOwn(event.attendees, local?.guests || []) : event.attendees;
    item.attendees = JSON.stringify(list);
    return list;
  };
  if (localHash === remoteHash) {
    await saveItem(ctx, row.id, event.id, remoteHash, agreed(), event.etag || item.etag || undefined);
    item.hash = remoteHash;
    return;
  }
  // The page content goes only from Flowplan to the calendar (#979): a
  // description changed there never reaches the record's document. Changed
  // there apart from it (title, dates)? If not, there is nothing to take
  // over and no conflict either. The item keeps the event's version as last
  // seen (the hash CalDAV's update checks), so the push sends the record's
  // text again – Flowplan's text wins – and its echo matches the record: no
  // further push, no conflict. Keeping the record's hash instead would leave
  // the calendar's text standing and flag the next push of the record as a
  // change made there.
  if (local && contentHash({ ...event, description: local.description }) === localHash) {
    await saveItem(ctx, row.id, event.id, remoteHash, agreed(), event.etag || item.etag || undefined);
    item.hash = remoteHash;
    return;
  }
  if (localHash !== item.hash) {
    // Changed on both sides since the last sync: the later change wins.
    const localAt = stamp(row.updated_at),
      remoteAt = Date.parse(event.updated) || 0;
    const winner = localAt > remoteAt ? "local" : "remote";
    await conflict(ctx, row.id, { event: event.id, winner, local: new Date(localAt).toISOString(), remote: new Date(remoteAt).toISOString() });
    result.conflicts++;
    if (winner === "local") {
      // The push sends the record (or removes the event).
      item.seen = remoteHash;
      return;
    }
  }
  if (!editable(ctx, row)) {
    result.skipped++;
    return;
  }
  const patch = patchOf(ctx, event, row);
  await assertFieldsWritable(ctx.user, ctx.page, ctx.fields, Object.keys(patch));
  await transaction(async () => {
    const stored = (await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", row.id))!;
    const before = JSON.parse(stored.cells),
      after = { ...before, ...patch };
    await run("UPDATE rows SET cells=?,version=version+1,updated_at=?,updated_by=? WHERE id=?", JSON.stringify(after), nowText(), ctx.user.id, row.id);
    await rowChanged(ctx.user, ctx.page, row.id, before, after, ctx.fields);
    // Title and dates only; the document stays as it is (#979). A description
    // that differs leaves the item unlike the record, so the push sends it.
    const attendees = tracked ? withOwn(event.attendees, ctx.extras!.guests({ cells: after })) : event.attendees;
    item.attendees = JSON.stringify(attendees);
    await saveItem(ctx, row.id, event.id, remoteHash, attendees, event.etag || item.etag || undefined);
  }, ctx.user);
  item.hash = remoteHash;
  result.updated++;
}

// The versions of an event nobody changed in the calendar since the last
// sync (Adapter `synced`).
const unchangedVersions = (item: Item) => (item.seen && item.seen !== item.hash ? [item.hash, item.seen] : [item.hash]);

// What goes to the calendar: a record's event written, or – without `local` –
// removed.
type Push = { rowId: string; item?: Item; local?: EventContent };
type PushPlan = { pushes: Push[]; drop: string[]; unsynced: SyncResult["unsynced"] };
// The database against the linked events. `drop`: links without a write (no
// longer the person's to change, or to see).
async function pushPlan(ctx: Context, items: Map<string, Item>): Promise<PushPlan> {
  const plan: PushPlan = { pushes: [], drop: [], unsynced: {} };
  const byRow = new Map([...items.values()].map((i) => [i.row_id, i]));
  const rows = await rowsOf(ctx);
  const inView = new Set(viewed(ctx, rows).map((r) => r.id));
  const now = Date.now();
  for (const row of rows) {
    const item = byRow.get(row.id);
    byRow.delete(row.id);
    if (!item && !inView.has(row.id)) continue;
    if (!editable(ctx, row)) {
      // No longer the person's to change: the event stays as it is.
      if (item) plan.drop.push(row.id);
      continue;
    }
    const local = contentOf(ctx, row);
    if (!local) {
      // A date the calendar cannot take: counted for the status (#965).
      const reason = inView.has(row.id) ? unsyncedOf(ctx, row) : null;
      if (reason) plan.unsynced[reason] = (plan.unsynced[reason] || 0) + 1;
      // The date was removed: the event goes.
      if (item) plan.pushes.push({ rowId: row.id, item });
      continue;
    }
    if (item && item.hash === contentHash(local)) continue;
    if (!item) {
      const endMs = Date.parse(local.allDay ? `${local.end}T23:59:59Z` : local.end);
      const startMs = Date.parse(local.allDay ? `${local.start}T00:00:00Z` : local.start);
      if (endMs < now - WINDOW_PAST_DAYS * DAY_MS || startMs > now + WINDOW_FUTURE_DAYS * DAY_MS) continue;
    }
    plan.pushes.push({ rowId: row.id, item, local });
  }
  // Linked records that are gone (deleted here) or hidden from the person now.
  for (const item of byRow.values())
    if (await one("SELECT 1 FROM rows WHERE id=? AND page_id=?", item.row_id, ctx.page.id)) plan.drop.push(item.row_id);
    else plan.pushes.push({ rowId: item.row_id, item });
  return plan;
}
// This many refused one after the other: it is the calendar, not the events.
const MAX_REFUSALS = 5;
// Database changes sent to the calendar. One the calendar refuses, or whose
// event changed there meanwhile (CalDAV 412: the next run reads the change
// first), is left out. `refused`: those of the last run, then of this one,
// the ones not tried again first. `stopped`: the refusal it ended with;
// `more`: records this run did not try and the last one was not refused.
async function pushLocal(ctx: Context, turn: Turn, items: Map<string, Item>, result: SyncResult, refused: Set<string>): Promise<{ stopped: EventRefused | null; more: boolean }> {
  const { pushes, drop, unsynced } = await pushPlan(ctx, items);
  result.unsynced = unsynced;
  turn.total = turn.done + pushes.length;
  for (const rowId of drop) await dropItem(ctx, rowId);
  // Refused last time: after all others, so they hold none of them up.
  const byRow = new Map(pushes.map((p) => [p.rowId, p]));
  const again = [...refused].flatMap((rowId) => byRow.get(rowId) ?? []);
  const fresh = pushes.filter((p) => !refused.has(p.rowId));
  const due = [...fresh, ...again].slice(0, maxPushes);
  refused.clear();
  for (const p of again) refused.add(p.rowId);
  let stopped: EventRefused | null = null;
  let inARow = 0,
    tried = 0;
  for (const push of due) {
    await stillMine(turn);
    tried++;
    refused.delete(push.rowId);
    try {
      if (push.local) await writeEvent(ctx, push, push.local, result);
      else await removeEvent(ctx, push.item!, result);
      inARow = 0;
    } catch (error) {
      if (error instanceof ChangedMeanwhile) result.conflicts++;
      else if (error instanceof EventRefused) {
        result.skipped++;
        inARow++;
      } else throw error;
      refused.add(push.rowId);
      if (error instanceof EventRefused && inARow >= MAX_REFUSALS) {
        stopped = error;
        break;
      }
    }
    turn.done++;
  }
  return { stopped, more: tried < fresh.length };
}
async function removeEvent(ctx: Context, item: Item, result: SyncResult) {
  await ctx.adapter.remove(ctx.conn, ctx.mapping.calendar_id, item.event_id, item.etag, ctx.zone, unchangedVersions(item), shapeIn(ctx));
  await dropItem(ctx, item.row_id);
  result.removed++;
}
async function writeEvent(ctx: Context, { rowId, item }: Push, local: EventContent, result: SyncResult) {
  const link = `${appUrl()}/#page=${ctx.page.id}&row=${rowId}`;
  const localHash = contentHash(local);
  // Attendees Flowplan sent before and the record no longer has: the only
  // ones removed from the event (#1035).
  let attendees: Attendee[] | undefined;
  if (local.guests) {
    const wanted = new Set(local.guests.map((g) => g.email));
    local.retired = [...ownIn(item?.attendees)].filter((email) => !wanted.has(email));
    const retired = new Set(local.retired);
    attendees = withOwn(
      storedAttendees(item?.attendees).filter((a) => !a.own && !retired.has(a.email)),
      local.guests,
    );
  }
  let saved: RemoteEvent | null = null;
  if (item) saved = await ctx.adapter.update(ctx.conn, ctx.mapping.calendar_id, item.event_id, local, ctx.zone, rowId, link, item.etag, unchangedVersions(item));
  // Gone in the calendar without us noticing: created again.
  if (!saved) saved = await ctx.adapter.create(ctx.conn, ctx.mapping.calendar_id, { ...local, retired: [] }, ctx.zone, rowId, link);
  await saveItem(ctx, rowId, saved.id, localHash, attendees, saved.etag);
  result.pushed++;
}

// The stored token with the time of the last full listing, and the records
// whose write the calendar refused in the last run.
type StoredToken = { token: string; since: number; refused?: string[]; unsynced?: SyncResult["unsynced"] };
function readToken(raw: string | null) {
  try {
    const parsed = JSON.parse(raw || "") as Partial<StoredToken>;
    if (parsed.token && parsed.since && Date.now() - parsed.since < FULL_SYNC_MS) return parsed as StoredToken;
  } catch {}
  return null;
}
// A write refused in two runs in a row is not a change in the calendar the
// next run reads (that resolves in one): the calendar refuses it each time.
// Shown in the sync status instead of only counted (#881). When it takes
// none at all (a calendar one may only read), its own words show at once.
const REFUSED = "Der Kalenderserver lehnt Änderungen an Terminen wiederholt ab, als wären sie dort geändert worden. Sie erreichen den Kalender nicht.";

const nothing = (): SyncResult => ({ pulled: 0, created: 0, updated: 0, deleted: 0, pushed: 0, removed: 0, conflicts: 0, skipped: 0, unsynced: {} });
// One sync run of a mapping, or none while another one has it.
export async function syncCalendarMapping(mappingId: string): Promise<SyncResult> {
  const turn = await takeTurn(mappingId);
  if (turn) return await withTurn(turn, () => syncOnce(turn));
  if (!(await one("SELECT 1 FROM calendar_sync_mappings WHERE id=?", mappingId))) throw new HttpError(404, "Kalenderzuordnung nicht gefunden.");
  return { ...nothing(), running: true };
}
// Errors of single events are counted, not fatal; an error of the calendar
// itself ends the run (the worker backs off).
async function syncOnce(turn: Turn): Promise<SyncResult> {
  // Read in its turn: what the run before left.
  const mapping = await one<MappingRow>("SELECT * FROM calendar_sync_mappings WHERE id=?", turn.mappingId);
  const result = nothing();
  // Ended meanwhile.
  if (!mapping) return result;
  try {
    const ctx = await contextOf(mapping);
    const stored = readToken(mapping.sync_token);
    const items = new Map(
      (await all<Item>("SELECT row_id,event_id,hash,etag,attendees,free_busy FROM calendar_sync_items WHERE mapping_id=?", mapping.id)).map((i) => [i.event_id, i]),
    );
    const known = new Map([...items.values()].map((i) => [i.event_id, i.etag]));
    let changes: { events: RemoteEvent[]; token: string };
    let since = stored?.since || Date.now();
    try {
      changes = await ctx.adapter.changes(ctx.conn, mapping.calendar_id, stored?.token || null, known, ctx.zone);
    } catch (error) {
      if (!(error instanceof TokenExpired)) throw error;
      since = Date.now();
      changes = await ctx.adapter.changes(ctx.conn, mapping.calendar_id, null, known, ctx.zone);
    }
    if (!stored) since = Date.now();
    // Bookings Flowplan entered itself (#1666) are meetings already, no records.
    const entered = new Set((await all<{ event_id: string }>("SELECT event_id FROM appt_events WHERE connection_id=? AND event_id IS NOT NULL", ctx.conn.id)).map((e) => e.event_id));
    changes.events = changes.events.filter((e) => items.has(e.id) || !entered.has(e.id));
    result.pulled = changes.events.length;
    // The first round of the run: its later ones only bring back what it wrote.
    const counted = turn.total === null;
    // Somebody watching sees the whole of it from the start: also what goes out.
    if (counted && turn.started) turn.total = changes.events.length + (await pushPlan(ctx, items)).pushes.length;
    const named: Named = new Map();
    for (const event of changes.events)
      if (event.row && !items.has(event.id)) {
        const same = named.get(event.row);
        if (same) same.push(event);
        else named.set(event.row, [event]);
      }
    for (const event of changes.events) {
      await stillMine(turn);
      try {
        await applyRemote(ctx, event, items, result, named);
        await keepShow(mapping.id, event, items);
      } catch (error) {
        result.skipped++;
        if (!(error instanceof HttpError)) console.error("Calendar sync: event", error);
      }
      if (counted) turn.done++;
    }
    await run("UPDATE calendar_sync_mappings SET sync_token=? WHERE id=? AND run_id=?", JSON.stringify({ token: changes.token, since }), mapping.id, turn.id);
    const refused = new Set(stored?.refused);
    const { stopped, more } = await pushLocal(ctx, turn, items, result, refused);
    if (more && (result.pushed || result.removed)) result.more = true;
    const stuck = (stored?.refused || []).some((rowId) => refused.has(rowId));
    if (stuck) console.error(`Calendar sync: the calendar keeps refusing writes (mapping ${mapping.id})`);
    // The rest, or another view the sync was moved to meanwhile, is due at once.
    await run(
      "UPDATE calendar_sync_mappings SET sync_token=?,last_sync_at=?,last_error=?,failures=0,next_at=CASE WHEN view_id=? THEN CAST(? AS BIGINT) ELSE 0 END WHERE id=? AND run_id=?",
      JSON.stringify({
        token: changes.token,
        since,
        ...(refused.size ? { refused: [...refused].slice(0, 200) } : {}),
        ...(Object.keys(result.unsynced).length ? { unsynced: result.unsynced } : {}),
      }),
      Date.now(),
      stopped && !result.pushed && !result.removed ? stopped.message : stuck ? REFUSED : null,
      mapping.view_id,
      Date.now() + (result.more ? 0 : SYNC_INTERVAL_MS),
      mapping.id,
      turn.id,
    );
    return result;
  } catch (error) {
    // Ended while it ran (its records can no longer be linked), or no longer its turn.
    if (!(error instanceof HttpError) && !turn.lost) await renewTurn(turn).catch(() => {});
    if (turn.lost || error instanceof TurnLost) return result;
    const message = error instanceof HttpError ? error.message : "Die Synchronisierung ist fehlgeschlagen.";
    if (!(error instanceof HttpError)) console.error("Calendar sync", error);
    // Back off: 20 minutes, 40, 80 … at most a day.
    const failures = mapping.failures + 1;
    await run(
      "UPDATE calendar_sync_mappings SET last_error=?,failures=?,next_at=CASE WHEN view_id=? THEN CAST(? AS BIGINT) ELSE 0 END WHERE id=? AND run_id=?",
      message,
      failures,
      mapping.view_id,
      Date.now() + Math.min(DAY_MS, SYNC_INTERVAL_MS * 2 ** failures),
      mapping.id,
      turn.id,
    );
    throw error instanceof HttpError ? error : new HttpError(502, message);
  }
}
// All of it, each round of records with the rights and settings of its time.
async function syncAll(turn: Turn): Promise<SyncResult> {
  const sum = await syncOnce(turn);
  while (sum.more && !(await workersPaused()) && !(await moduleOff("calendar"))) {
    const round = await syncOnce(turn);
    for (const key of ["pulled", "created", "updated", "deleted", "pushed", "removed", "conflicts", "skipped"] as const) sum[key] += round[key];
    sum.unsynced = round.unsynced;
    if (!round.more) delete sum.more;
  }
  return sum;
}
// The first sync after connecting and "Jetzt synchronisieren", by the person
// who set the mapping up. A first one can take minutes, longer than a
// reverse proxy waits: the request only starts it and answers with the state
// before, by which the end is known in the status (lib/calendar-sync-view.ts
// → syncEnd). `schedule` as for launchJob (lib/background-jobs.ts); the first
// one is recorded as a job. While another run has the mapping, that one goes on.
export async function startOwnSync(user: Identity, input: unknown, schedule: (task: () => Promise<void>) => void = (task) => void setImmediate(task)) {
  const mid = z.object({ id: z.uuid() }).parse(input).id;
  const m = await one<{ calendar_name: string; last_sync_at: number | null; failures: number }>(
    "SELECT calendar_name,last_sync_at,failures FROM calendar_sync_mappings WHERE id=? AND user_id=?",
    mid,
    user.id,
  );
  if (!m) throw new HttpError(404, "Kalenderzuordnung nicht gefunden.");
  const before = { lastSyncAt: m.last_sync_at, failures: m.failures };
  const turn = await takeTurn(mid);
  if (!turn) return before;
  turn.started = true;
  const work = () => withTurn(turn, () => syncAll(turn));
  try {
    if (m.last_sync_at) schedule(async () => void (await work().catch((error) => captureJobError("calendar", error))));
    else await launchJob(user, "calendar", m.calendar_name, work, schedule);
  } catch (error) {
    await giveBack(turn);
    throw error;
  }
  return before;
}

const runtime = globalThis as unknown as { flowplanCalendarTimer?: ReturnType<typeof setInterval>; flowplanCalendarBusy?: boolean };
// Accounts synced at the same time, so that one large first sync or a slow
// server does not keep everyone else waiting; and the calendars read at once.
const ACCOUNTS_AT_ONCE = 5;
const DUE_AT_ONCE = 100;
export async function syncDueCalendars(now = Date.now()) {
  // Calendar sync switched off for the instance (#836): no rounds; the
  // mappings wait and sync again once it is on.
  if (runtime.flowplanCalendarBusy || (await workersPaused()) || (await moduleOff("calendar"))) return;
  runtime.flowplanCalendarBusy = true;
  try {
    const seen = new Set<string>();
    for (;;) {
      const due = (await all<{ id: string; connection_id: string }>("SELECT id,connection_id FROM calendar_sync_mappings WHERE next_at<=? AND lease<? ORDER BY next_at LIMIT ?", now, now, DUE_AT_ONCE)).filter((m) => !seen.has(m.id));
      // The calendars of one account one after another: two runs renewing
      // its access at once would overwrite each other's refresh token.
      const accounts = new Map<string, string[]>();
      for (const m of due) {
        seen.add(m.id);
        accounts.set(m.connection_id, [...(accounts.get(m.connection_id) || []), m.id]);
      }
      if (!due.length) break;
      await forEachLimited([...accounts.values()], ACCOUNTS_AT_ONCE, async (ids) => {
        for (const mid of ids) if (!dutiesStopped()) await syncCalendarMapping(mid).catch(() => {});
      });
      if (dutiesStopped() || (await workersPaused())) break;
    }
  } finally {
    runtime.flowplanCalendarBusy = false;
  }
}
// Checks every minute for mappings that are due (each every ten minutes).
export function startCalendarSyncWorker() {
  if (runtime.flowplanCalendarTimer) return;
  runtime.flowplanCalendarTimer = setInterval(() => {
    // Cluster mode: the leader only (lib/cluster/leader.ts).
    if (!calendarProviders.some(providerConfigured)) return;
    void leaderDuty("calendar-sync", () => syncDueCalendars()).catch((error) => console.error("Calendar sync worker", error));
    // The calendars of the booking pages (#1666).
    void leaderDuty("appointment-calendars", async () => await (await import("./appointments/calendar-round")).appointmentCalendarsRound()).catch((error) => console.error("Appointment calendars", error));
  }, 60_000);
  runtime.flowplanCalendarTimer.unref?.();
}
