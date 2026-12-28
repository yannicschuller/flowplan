// The rights matrix for the addresses of the API (reads, and writes that are
// no commands): the same checks as tests/rights/matrix.ts, as requests with a
// session through the one route file (app/api/[...path]/route.ts).
//
//   tests/rights/routes-*.ts      who gets what: one or more cases per address
//   tests/rights-routes*.test.ts  run them; rights-routes.test.ts fails for
//                                 an address that stands nowhere
//
// An entry is "GET pages/[doc]/preview": [name] is that entry of the content
// (tests/rights/world.ts), here and in `query` and `body`; [workspace] and
// [user:editor] are the workspace and a person. The kinds:
//   RouteCase  one thing: `as` get a 2xx, everybody else 401, 403 or 404
//   LinkCase   an address with a secret of its own: a wrong one opens nothing
//   GateCase   who gets past the check, where a test cannot go further
//   ListCase   an address everybody may call for the workspace: what it
//              answers holds nothing the caller may not read
import { inRequestScope } from "../helpers/next-request";
import { test } from "node:test";
import assert from "node:assert/strict";
import { attempt, check, EVERYONE, undone, type Call, type Case } from "./matrix";
import { made, editor, hidden, open, owner, people, ROLES, SECRET, workspace, type Content, type Who } from "./world";
import type { Identity } from "../../modules/shared/types";
import type { JsonMembers, JsonValue } from "../../modules/shared/json-value";

process.env.APP_URL ??= "https://flowplan.example.test";
// Everything on this thread: only it sees what an open transaction wrote.
process.env.FLOWPLAN_WORKERS = "0";
process.env.FLOWPLAN_UPDATE_CHECK = "off";
const ORIGIN = new URL(process.env.APP_URL).origin;
const { adminGroup, cookieName, createSession } = await import("../../modules/auth/auth");
const { HttpError } = await import("../../modules/platform/http-error");
const { readExportZip } = await import("../helpers/read-export-zip");
const { routeMethod } = await import("../../modules/platform/api-routes");
const route = await import("../../app/api/[...path]/route");

type Payload = JsonMembers | BodyInit | undefined;
type Make = (c: Content, me: Identity) => Payload | Promise<Payload>;
const isJson = (body: Payload): body is JsonMembers => typeof body === "object" && Object.getPrototypeOf(body) === Object.prototype;
const isText = (value: JsonValue): value is string => typeof value === "string";
type Request_ = {
  name?: string;
  query?: string | ((c: Content, me: Identity) => string | Promise<string>);
  // JSON (with [names]), or a function that answers JSON, a form or bytes.
  body?: JsonMembers | Make;
  headers?: Record<string, string> | ((c: Content, me: Identity) => Record<string, string> | Promise<Record<string, string>>);
  // Without the session: the secret in the address or a header is the key.
  signedOut?: boolean;
  // What the answer of somebody allowed has to hold: proof that the request
  // reaches what it is meant to.
  shows?: string | RegExp;
};
export type RouteCase = Request_ & Omit<Case, "body"> & {
  // The address answers whoever may not read it without a refusal, but with
  // nothing: `is` recognises that answer. Never one of somebody who may.
  empty?: { is: RegExp; why: string };
  // Private things whose id (never the name) the answer holds, and why.
  knows?: { ids: readonly string[]; why: string };
};
export type ListCase = Request_ & {
  // Who gets an answer; the others are refused.
  list: readonly Who[];
  before?: Case["before"];
  // The owner's answer names the private space, so the list is one that
  // could leak it. Otherwise the reason why it does not.
  ownerSeesNothingPrivate?: string;
  // Who learns of private things here all the same, by design.
  mayName?: { who: readonly Who[]; why: string };
  // Something of the open space the guest may see beside the shared page.
  guestSees?: { ids?: readonly string[]; text?: RegExp; why: string };
};
// An address nobody gets anything from, whoever asks, also without a session:
// a wrong secret, or one that only takes a token of its own.
export type LinkCase = Request_ & {
  link: number;
  // Tried by somebody signed out alone: wrong secrets are limited per address.
  once?: true;
  // Counts tries in a way that refuses to run in a transaction.
  counts?: true;
  // What a right secret opens.
  says?: RegExp;
};
// An address whose valid use reaches out (another server, the disk of the
// instance) or needs what a test does not have. The request is incomplete:
// `gate` get past the check of their rights and hear `answers` (null: they
// are not asked at all), the others are refused as everywhere.
export type GateCase = Request_ & { gate: readonly Who[]; answers: number | null; why: string; before?: Case["before"] };
type AnyCase = RouteCase | ListCase | LinkCase | GateCase;
export type Routes = Record<string, AnyCase | AnyCase[]>;

// A page only the editor can open, in a private space of their own: nobody
// else may read of it either, not even the owner of the workspace (who sees
// the space's name, to manage it).
export const EDITORS_OWN = "EDITORSOWN";
const editorsSpace = await made(editor, { action: "space.create", workspaceId: workspace, name: "The editor's space", private: true });
export const editorsPage = await made(editor, { action: "page.create", workspaceId: workspace, spaceId: editorsSpace, title: `${EDITORS_OWN} page`, kind: "document" });

const sessions: { [userId: string]: string } = {};
for (const who of ROLES) sessions[people[who].id] = (await createSession(people[who].id, who === "admin" ? [adminGroup()] : [], undefined, {}, new Headers())).token;
export const sessionOf = (user: Identity) => sessions[user.id];

// Fills [names] in.
export function fill(text: string, c: Content) {
  return text.replace(/\[([a-zA-Z0-9]+)(?::([a-z]+))?\]/g, (whole, name: string, who?: Who) => {
    if (name === "workspace") return workspace;
    if (name === "user" && who) return people[who].id;
    if (name in c) return c[name];
    throw new Error(`${whole} is not in the content`);
  });
}
function fillAll(value: JsonValue, c: Content): JsonValue {
  if (isText(value)) return fill(value, c);
  if (Array.isArray(value)) return value.map((v) => fillAll(v, c));
  return value instanceof Object ? fillMembers(value, c) : value;
}
const fillMembers = (value: JsonMembers, c: Content): JsonMembers => Object.fromEntries(Object.entries(value).map(([k, v]) => [k, v === undefined ? undefined : fillAll(v, c)]));

type Sent = { path: string; query: string; body?: Payload; headers?: Record<string, string>; signedOut?: boolean };
export async function requestOf(key: string, item: Request_, c: Content, me: Identity): Promise<Sent> {
  const query = typeof item.query === "function" ? await item.query(c, me) : fill(item.query ?? "", c);
  const headers = typeof item.headers === "function" ? await item.headers(c, me) : item.headers;
  const body = typeof item.body === "function" ? await item.body(c, me) : item.body && fillMembers(item.body, c);
  return { path: fill(key.slice(key.indexOf(" ") + 1), c), query, body, headers, signedOut: item.signedOut };
}

// The whole answer as text: the status line's neighbours count too (file
// names stand in headers), archives are unpacked, of a stream the start.
async function textOf(res: Response) {
  const head = [...res.headers].map(([k, v]) => {
    let plain = v;
    try {
      plain = decodeURIComponent(v);
    } catch {}
    return `${k}: ${plain}`;
  });
  let body = "";
  if (res.headers.get("content-type")?.startsWith("text/event-stream")) {
    const reader = res.body!.getReader();
    // The stream itself never ends: what comes within 25 ms is its start.
    let ended = Promise.resolve();
    AbortSignal.timeout(25).addEventListener("abort", () => (ended = reader.cancel()));
    for (let part = await reader.read(); !part.done; part = await reader.read()) body += Buffer.from(part.value).toString("utf8");
    await ended;
  } else {
    const bytes = Buffer.from(await res.arrayBuffer());
    body = bytes.subarray(0, 2).toString("latin1") === "PK" ? [...(await readExportZip(bytes))].map(([name, data]) => `${name}\n${data.toString("utf8")}`).join("\n") : bytes.toString("utf8");
  }
  return `${head.join("\n")}\n\n${body}`;
}

const runtime: typeof globalThis & { flowplanMeetingJobs?: Map<string, Promise<void>> } = globalThis;
export async function send(user: Identity | null, method: string, sent: Sent) {
  const headers = new Headers({ origin: ORIGIN, host: new URL(ORIGIN).host, ...sent.headers });
  if (user && !sent.signedOut) headers.set("cookie", [`${cookieName}=${sessions[user.id]}`, headers.get("cookie")].filter(Boolean).join("; "));
  let body: BodyInit | undefined;
  if (isJson(sent.body)) {
    body = JSON.stringify(sent.body);
    headers.set("content-type", "application/json");
  } else body = sent.body;
  const url = `${ORIGIN}/api/${sent.path}${sent.query ? `?${sent.query}` : ""}`;
  // As a browser sends it: with its type and length.
  const plain = new Request(url, { method, headers, body });
  const init: RequestInit & { duplex?: string } = { method, headers: plain.headers };
  if (body !== undefined && method !== "GET") {
    const bytes = Buffer.from(await plain.arrayBuffer());
    plain.headers.set("content-length", String(bytes.length));
    init.body = bytes;
  }
  const req = new Request(url, init);
  Object.defineProperty(req, "nextUrl", { value: new URL(url) });
  const handler = routeMethod(route, method);
  const path = sent.path.split("/").map(decodeURIComponent);
  const { value, settled } = await inRequestScope(req, async () => await handler(req, { params: Promise.resolve({ path }) }));
  const text = await textOf(value);
  await settled;
  // A meeting is processed after its answer, here inside the transaction the
  // matrix takes back: wait for its end.
  if (runtime.flowplanMeetingJobs) await Promise.all(runtime.flowplanMeetingJobs.values());
  return { status: value.status, text };
}

// The word of everything private, and the number only the owner reads, also
// as the sum of two or three records.
export const AMOUNT = 4711.25;
const PRIVATE = /SECRET|4[.,]?711[.,]25|9[.,]?422[.,]5|14[.,]?133[.,]75/;
const leak = (text: string) => PRIVATE.exec(text)?.[0];
const around = (text: string, word: string) => `… ${text.slice(Math.max(0, text.indexOf(word) - 200), text.indexOf(word) + 200)} …`;

// Runs a RouteCase through the command matrix (tests/rights/matrix.ts).
async function checkRoute(key: string, item: RouteCase) {
  const method = key.slice(0, key.indexOf(" "));
  const { shows, empty, knows, query: _q, headers: _h, body: _b, signedOut: _s, ...rest } = item;
  // With the place in the answer; the matrix itself shows the beginning.
  const read: string[] = [];
  let shown = false;
  const ask: Call<Sent> = async (user, _action, sent) => {
    const { status, text } = await send(user, method, sent);
    const word = user.id !== owner.id && leak(text);
    if (word) read.push(`${user.name} reads something private: ${around(text, word)}`);
    // Records of a database one may read that stay the owner's all the same.
    // A relation keeps the ids it links, as saving the cell needs them; the
    // record behind one is not named.
    const plain = text.replace(/"after":\[[^\]]*\]/g, "");
    const named = JSON.stringify(sent);
    for (const name of ["locked", "lockedCard"])
      if (user.id !== owner.id && status < 400 && plain.includes(open[name]) && !named.includes(open[name])) read.push(`${user.name} reads the id of the ${name} record: ${around(plain, open[name])}`);
    if (user.id !== owner.id && status < 400)
      for (const [name, value] of uuids(hidden))
        if (text.includes(value) && !named.includes(value) && !knows?.ids.includes(name)) read.push(`${user.name} reads the id of the private ${name}: ${around(text, value)}`);
    if (user.id !== editor.id && text.includes(EDITORS_OWN)) read.push(`${user.name} reads the editor's private space: ${around(text, EDITORS_OWN)}`);
    if (status >= 400) throw new HttpError(status, text);
    if (empty?.is.test(text.slice(text.indexOf("\n\n") + 2))) throw new HttpError(404, text);
    if (shows && (shows instanceof RegExp ? shows.test(text) : text.includes(shows))) shown = true;
    return text;
  };
  const outcome = await attempt(() => check(key, { ...rest, body: (c, me) => requestOf(key, item, c, me) }, ask));
  assert.deepEqual(read, []);
  if (!outcome.ok) assert.fail(outcome.message);
  if (shows) assert.ok(shown, `no answer holds ${shows}`);
}

const uuids = (c: Content) => Object.entries(c).filter(([, v]) => /^[0-9a-f-]{36}$/.test(v));
// Titles of the open space, all but the shared page's.
const NOT_SHARED = /Shown (?!to the guest)[^"<\\]{0,40}/;
async function checkList(key: string, item: ListCase) {
  const method = key.slice(0, key.indexOf(" "));
  for (const who of ROLES) {
    const me = people[who];
    const outcome = await undone(async () => {
      await item.before?.(open, me);
      const sent = await requestOf(key, item, open, me);
      return await attempt(async () => {
        const { status, text } = await send(me, method, sent);
        if (status >= 400) throw new HttpError(status, text);
        return text;
      });
    });
    const text: string = outcome.ok ? JSON.parse(outcome.answer) : outcome.message;
    const about = `${who}: ${text.slice(0, 400)}`;
    if (item.list.includes(who)) assert.ok(outcome.ok, `should get an answer – ${about}`);
    else assert.ok(!outcome.ok && [401, 403, 404].includes(outcome.status ?? -1), `must be refused – ${about}`);
    const at = (word: string) => `${who}: ${around(text, word)}`;
    if (who === "owner") {
      if (item.ownerSeesNothingPrivate) assert.ok(!text.includes(SECRET), `the owner sees something private after all – ${at(SECRET)}`);
      else assert.ok(text.includes(SECRET) || uuids(hidden).some(([, v]) => text.includes(v)), `the list does not reach the private space – ${about}`);
      if (item.shows) assert.match(text, item.shows instanceof RegExp ? item.shows : new RegExp(item.shows));
    } else if (!item.mayName?.who.includes(who)) {
      const word = leak(text);
      assert.ok(!word, `reads something private – ${word && at(word)}`);
      for (const [name, value] of uuids(hidden)) assert.ok(!text.includes(value), `reads the id of the private ${name} – ${at(value)}`);
    }
    if (who !== "editor" && !item.mayName?.who.includes(who)) assert.ok(!text.includes(EDITORS_OWN), `reads the editor's private space – ${at(EDITORS_OWN)}`);
    if (who === "guest" || who === "outsider") {
      // The guest knows the space of the page shared with them by its id.
      const shared = who === "guest" ? [open.shared, open.space, ...(item.guestSees?.ids?.map((n) => open[n]) ?? [])] : [];
      for (const [name, value] of uuids(open)) if (!shared.includes(value)) assert.ok(!text.includes(value), `reads the id of ${name} – ${at(value)}`);
      const seen = item.guestSees?.text ? text.replace(new RegExp(item.guestSees.text, "g"), "") : text;
      const title = NOT_SHARED.exec(seen);
      assert.ok(!title, `reads a page that is not shared – ${title && at(title[0])}`);
    }
  }
}

async function checkLink(key: string, item: LinkCase) {
  for (const who of item.once ? [null] : [null, ...ROLES]) {
    const me = who ? people[who] : null;
    const ask = async () => await send(me, key.slice(0, key.indexOf(" ")), await requestOf(key, item, open, me ?? owner));
    const { status, text } = item.counts ? await ask() : await undone(ask);
    const about = `${who ?? "somebody signed out"}: ${status} ${text.slice(0, 400)}`;
    assert.equal(status, item.link, about);
    if (item.says) assert.match(text, new RegExp(item.says.source));
    assert.ok(!leak(text) && !(item.says ? text.replace(item.says, "") : text).includes("Shown "), `says something – ${about}`);
  }
}
async function checkGate(key: string, item: GateCase) {
  for (const who of ROLES) {
    if (item.answers === null && item.gate.includes(who)) continue;
    const me = people[who];
    const { status, text } = await undone(async () => {
      await item.before?.(open, me);
      return await send(me, key.slice(0, key.indexOf(" ")), await requestOf(key, item, open, me));
    });
    const about = `${who}: ${status} ${text.slice(0, 400)}`;
    if (item.gate.includes(who)) assert.equal(status, item.answers, about);
    else assert.ok([401, 403, 404].includes(status), `must be refused – ${about}`);
    if (who !== "owner") assert.ok(!leak(text), `says something private – ${about}`);
  }
}

export async function runRoutes(routes: Routes) {
  for (const [key, cases] of Object.entries(routes))
    for (const item of [cases].flat())
      await test(item.name ? `${key}, ${item.name}` : key, async () =>
        "list" in item ? await checkList(key, item) : "link" in item ? await checkLink(key, item) : "gate" in item ? await checkGate(key, item) : await checkRoute(key, item));
}

// Members without guests; whoever opens the shared page.
export const READERS: readonly Who[] = ["owner", "editor", "viewer"];
export const WITH_GUEST: readonly Who[] = ["owner", "editor", "viewer", "guest"];
// A person's own things: everybody gets an answer, and it is about them.
export const mine = (more: Partial<ListCase> = {}): ListCase => ({ list: EVERYONE, ownerSeesNothingPrivate: "the person's own settings and devices", ...more });
// Settings → Instance.
export const forAdmins = (more: Partial<ListCase> = {}): ListCase => ({ list: ["admin"], ownerSeesNothingPrivate: "refused, only administrators", ...more });
export const gate = (who: readonly Who[], answers: number | null, why: string, more: Partial<GateCase> = {}): GateCase => ({ gate: who, answers, why, ...more });
// A form with a file, as the browser sends it.
export const upload = (fields: Record<string, string>, name: string, data: string | Uint8Array<ArrayBuffer>, type = "text/plain") => (c: Content) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, fill(value, c));
  form.set("file", new File([data], name, { type }));
  return form;
};
