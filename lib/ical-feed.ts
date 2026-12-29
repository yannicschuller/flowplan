// The iCal links of "Alle Kalender", the agenda and the sidebar's Calendar
// tab (#1924, lib/ical-calendars.ts): loading a link and reading its events
// for some days.
//
// Whoever opens a calendar never waits for somebody else's server: a link
// read before answers from memory and is read again in the background once
// it is ten minutes old; one that was never read gets a moment and is
// "pending" after it (the browser asks again). A link that does not answer
// keeps its last events and is asked again later and later. The address is
// a secret: it is never logged, and no error carries it.
import { createHash } from "node:crypto";
import { HttpError } from "./auth";
import { feedOccurrences } from "./caldav-client";
import { Temporal } from "./date-values";
import { safeFetch } from "./safe-fetch";

const MINUTE = 60_000;
export const FEED_FRESH_MS = 10 * MINUTE;
// Without an answer for that long the calendar says so.
export const FEED_STALE_MS = 60 * MINUTE;
export const FEED_MAX_BYTES = 3_000_000;
// The whole exchange, redirects included.
const FEED_TIMEOUT_MS = 15_000;
// How long an answer waits for links that were never read, all together.
export const FEED_WAIT_MS = 1000;
// What is kept in memory, and how many links load at the same time.
const KEEP_BYTES = 40_000_000;
const KEEP_FEEDS = 400;
const LOADING = 24;
// Reading a calendar's events: so long for one link, then what is there; so
// long for one answer, then the other links' turn comes with the next one.
const READ_MS = 700;
const ANSWER_READ_MS = 1500;
const WINDOWS = 4;
const PER_SERIES = 400;
export const FEED_EVENTS = 3000;

// `strict`: public addresses only (a journal's link); otherwise the
// instance's rule for calendar servers (FLOWPLAN_CALDAV_ALLOW_PRIVATE).
export type FeedAddress = { url: string; allowPrivate: boolean };
export type FeedEvent = {
  // The event within its calendar, without its link.
  key: string;
  title: string;
  start: string;
  end: string;
  // Whole days: `start` and `end` are the first and the last day.
  timed: boolean;
  location: string;
  description: string;
  confidential: boolean;
};
export type FeedState = "ok" | "pending" | "failed";
type Read = { events: FeedEvent[]; cut: boolean };
type Feed = { body: string | null; at: number; next: number; failures: number; windows: Map<string, Read>; loading?: Promise<void> };
const feeds = new Map<string, Feed>();
const keyOf = (a: FeedAddress) => `${a.allowPrivate ? "+" : "-"}${a.url}`;

// Newest used last; the oldest go first when memory runs out.
function touch(key: string, feed: Feed) {
  feeds.delete(key);
  feeds.set(key, feed);
}
function trim() {
  let bytes = 0;
  for (const f of feeds.values()) bytes += f.body?.length ?? 0;
  for (const [key, f] of feeds) {
    if (feeds.size <= KEEP_FEEDS && bytes <= KEEP_BYTES) return;
    if (f.loading) continue;
    feeds.delete(key);
    bytes -= f.body?.length ?? 0;
  }
}

const refused = (message: string) => new HttpError(400, message);
// The text of a link, or an error that says what is wrong without its address.
async function load(a: FeedAddress): Promise<string> {
  let answer: Awaited<ReturnType<typeof safeFetch>>;
  try {
    answer = await safeFetch(a.url, {
      maxBytes: FEED_MAX_BYTES,
      timeout: 10_000,
      accept: "text/calendar, text/plain;q=0.8",
      allowPrivate: a.allowPrivate,
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
    });
  } catch (error) {
    const message = error instanceof HttpError ? error.message : "";
    if (/zu groß/.test(message)) throw refused("Der Kalender ist zu groß.");
    // An address that is not asked at all keeps its reason.
    if (error instanceof HttpError && error.status === 400) throw refused(message);
    if (/Interne Adressen/.test(message)) throw refused("Interne Adressen sind nicht erlaubt.");
    throw refused("Der Kalender konnte nicht geladen werden.");
  }
  if (answer.status === 404 || answer.status === 410) throw refused("Unter dieser Adresse gibt es keinen Kalender.");
  if (answer.status === 401 || answer.status === 403) throw refused("Der Kalenderserver erlaubt den Zugriff nicht.");
  if (answer.status !== 200) throw refused("Der Kalender konnte nicht geladen werden.");
  if (!/BEGIN:VCALENDAR/i.test(answer.body.slice(0, 2000))) throw refused("Die Adresse liefert keinen Kalender.");
  return answer.body;
}
function store(a: FeedAddress, body: string, now = Date.now()) {
  const key = keyOf(a);
  const feed: Feed = { body, at: now, next: now + FEED_FRESH_MS, failures: 0, windows: new Map() };
  touch(key, feed);
  trim();
  return feed;
}
// Reads a link again; its failure is remembered, never thrown.
function refresh(a: FeedAddress, feed: Feed): Promise<void> {
  if (feed.loading) return feed.loading;
  feed.loading = load(a)
    .then((body) => {
      const now = Date.now();
      if (body !== feed.body) feed.windows.clear();
      Object.assign(feed, { body, at: now, next: now + FEED_FRESH_MS, failures: 0 });
    })
    .catch(() => {
      feed.failures++;
      feed.next = Date.now() + Math.min(6 * 60, 2 ** Math.min(feed.failures, 9)) * MINUTE;
    })
    .finally(() => {
      feed.loading = undefined;
      trim();
    });
  return feed.loading;
}

// Loads a link for the wizard (its test, and before it is kept): the failure
// is the person's answer. The events are ready for the calendar afterwards.
export async function loadFeed(a: FeedAddress): Promise<{ name: string; events: number }> {
  const known = feeds.get(keyOf(a));
  const body = known?.body && Date.now() - known.at < MINUTE ? known.body : await load(a);
  if (body !== known?.body) store(a, body);
  const text = body.replace(/\r?\n[ \t]/g, "");
  const name = /^X-WR-CALNAME(?:;[^:\r\n]*)?:(.*)$/im.exec(text)?.[1] ?? "";
  return { name: name.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").replace(/\s+/g, " ").trim(), events: text.match(/^BEGIN:VEVENT\s*$/gim)?.length ?? 0 };
}

const eventKey = (uid: string, rid: string, start: string, title: string) => createHash("sha256").update(JSON.stringify([uid, rid, start, title])).digest("base64url").slice(0, 22);
const iso = (time: string) => new Date(time).toISOString();
// The events around the days asked for, by whole months: paging through a
// month's weeks reads the calendar once.
function eventsIn(feed: Feed, from: string, to: string, zone: string): Read {
  const first = Temporal.PlainDate.from(from).with({ day: 1 }).subtract({ days: 7 }),
    last = Temporal.PlainDate.from(to).add({ months: 1 }).with({ day: 1 }).add({ days: 7 });
  const id = `${zone}|${first}|${last}`;
  const there = feed.windows.get(id);
  if (there) return there;
  const until = Date.now() + READ_MS;
  let cut = false;
  const stop = () => (cut ||= Date.now() > until);
  const window = { from: first.toZonedDateTime(zone).toInstant(), to: last.toZonedDateTime(zone).toInstant() };
  const events: FeedEvent[] = [];
  let parts: ReturnType<typeof feedOccurrences> = [];
  try {
    parts = feedOccurrences(feed.body!, zone, window, PER_SERIES, { near: true, stop });
  } catch {
    cut = true;
  }
  for (const part of parts)
    for (const e of part?.occurrences ?? []) {
      if (e.cancelled) continue;
      const start = e.allDay ? e.start : iso(e.start),
        end = e.allDay ? e.end : iso(e.end);
      events.push({
        key: eventKey(e.uid, e.rid, e.start, e.title),
        title: e.title,
        start,
        end,
        timed: !e.allDay,
        location: e.location.trim().slice(0, 500),
        description: e.description.trim().slice(0, 4000),
        confidential: e.confidential,
      });
    }
  events.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  if (events.length > FEED_EVENTS) cut = true;
  const read = { events: events.slice(0, FEED_EVENTS), cut };
  feed.windows.set(id, read);
  if (feed.windows.size > WINDOWS) feed.windows.delete(feed.windows.keys().next().value!);
  return read;
}

export type FeedAnswer = { state: FeedState; events: FeedEvent[]; cut: boolean };
// The state of a link as far as it is known, without asking for it.
export function feedState(a: FeedAddress): FeedState {
  const feed = feeds.get(keyOf(a));
  if (!feed) return "ok";
  if (feed.body === null) return feed.failures ? "failed" : "pending";
  return feed.failures > 0 && feed.at < Date.now() - FEED_STALE_MS ? "failed" : "ok";
}
// The events of several links for the days from `from` to `to`, in the
// order of the addresses; one that fails does not hold up the others.
export async function readFeeds(addresses: FeedAddress[], from: string, to: string, zone: string, wait = FEED_WAIT_MS): Promise<FeedAnswer[]> {
  const now = Date.now();
  const loading: Promise<void>[] = [];
  const found = addresses.map((a) => {
    const key = keyOf(a);
    const feed: Feed = feeds.get(key) ?? { body: null, at: 0, next: 0, failures: 0, windows: new Map() };
    touch(key, feed);
    if (feed.next <= now && (feed.loading || [...feeds.values()].filter((f) => f.loading).length < LOADING)) {
      const run = refresh(a, feed);
      if (feed.body === null) loading.push(run);
    }
    return feed;
  });
  trim();
  if (loading.length) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.all(loading), new Promise<void>((done) => (timer = setTimeout(done, wait)))]);
    clearTimeout(timer);
  }
  const out: FeedAnswer[] = [];
  let spent = 0;
  for (const [i, feed] of found.entries()) {
    const state = feed.body === null ? (feed.failures ? "failed" : "pending") : feedState(addresses[i]);
    if (feed.body === null) {
      out.push({ state, events: [], cut: false });
      continue;
    }
    // Other requests get their turn between two calendars.
    if (spent > ANSWER_READ_MS) {
      out.push({ state: "pending", events: [], cut: false });
      continue;
    }
    const started = Date.now();
    const read = eventsIn(feed, from, to, zone);
    spent += Date.now() - started;
    if (Date.now() - started > 20) await new Promise((done) => setImmediate(done));
    out.push({ state, events: read.events, cut: read.cut });
  }
  return out;
}
// For tests: a link's text as if it had been read just now; nothing read yet.
export const keepFeed = (a: FeedAddress, body: string) => void store(a, body);
export const forgetFeeds = () => feeds.clear();
// For tests: the links read before are `ms` older.
export function ageFeeds(ms: number) {
  for (const f of feeds.values()) {
    f.at -= ms;
    f.next -= ms;
  }
}
