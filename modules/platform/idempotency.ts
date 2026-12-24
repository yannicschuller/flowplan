// Idempotency keys for state-changing requests (schema 65). A request with
// `Idempotency-Key` is applied once per principal and key; retries of it –
// a flaky network, the offline queue after reconnecting, the apps' native
// queues, a widget tapped twice, a script that tries again – get the stored
// answer instead of applying the change a second time.
//
// - The key is reserved under the principal: a session's person ("u:"), an
//   API token ("t:"), a mobile app installation ("d:") or a display
//   ("display:"); keys of one never
//   match another's.
// - The same key with the same request (method, path and a SHA-256 of the
//   body) answers with the stored status and body plus
//   `Idempotent-Replayed: true`; with a different request 422; while the
//   first is still running 409 with `Retry-After`.
// - /api/command reserves the key inside the transaction of the action
//   (command(…, hook)): the change and the stored answer commit together, a
//   failed action leaves no key behind. Other handlers (uploads, imports,
//   widget actions) reserve it first ('processing') and store the answer
//   when they are done; a failure releases the key, so it can be retried.
// - Answers are kept up to 64 KB and only as JSON; answers that carry
//   secrets (new tokens, feed addresses, passwords) keep only their status:
//   a retry gets 409 "already applied", never the secret again. The same
//   for answers beyond the limit.
// - Keys expire after 24 hours (sweepIdempotencyKeys in the operations
//   worker). Requests without a key behave as before.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { CommandRunner } from "./command-runner";
import { changes, orm } from "./orm";
import { apiTokensTable } from "./db-schema/api-tokens";
import { displaysTable } from "./db-schema/displays";
import { idempotencyKeysTable } from "./db-schema/idempotency-keys";
import { mobileDevicesTable } from "./db-schema/mobile-devices";
import { sessionsTable } from "./db-schema/sessions";
import { cookieName } from "@/modules/platform/session-cookie";
import { HttpError } from "@/modules/platform/http-error";
import { localeOfRequest } from "@/modules/platform/content-locale";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import {
  IDEMPOTENCY_CODES,
  IDEMPOTENCY_HEADER,
  REPLAYED_HEADER,
  isIdempotencyKey,
  unkeyedActions,
} from "./idempotency-key";

export const IDEMPOTENCY_TTL = 24 * 3600_000;
export const MAX_STORED_RESPONSE = 64 * 1024;
// Bodies up to this size (with a Content-Length) are hashed before the
// handler runs; larger ones – uploads of up to 10 GB – and bodies without a
// length are hashed while the handler reads them (streamedHash), never held
// in memory.
// /api/command reserves the key inside its transaction with the hash, so
// its bodies are always hashed first, up to the former limit of 120 MB.
const BUFFERED_HASH_BODY = 8 * 1024 * 1024;
const MAX_ATOMIC_BODY = 120 * 1024 * 1024;
const RETRY_AFTER_SECONDS = 2;

// Commands whose answer is a secret shown once (a new token, an address
// with its token, a generated password).
const secretActions = new Set([
  "token.create",
  "calendar.feed",
  "calendar.caldav",
  "webdav.create",
  "inbound.save",
  "inbound.rotate",
  "share.create",
  "collect.create",
  "collect.renew",
  "appointments.link",
  "form.update",
  "page.share",
]);
// Property names in an answer that make it a secret one.
const SECRET_NAME = /(token|secret|password|passphrase|recoverycodes?|privatekey|apikey)$/i;
export function containsSecret(value: Awaited<ReturnType<CommandRunner>>, depth = 0): boolean {
  if (!value || depth > 6 || !(z.util.isObject(value) || Array.isArray(value))) return false;
  if (Array.isArray(value)) return value.some((item) => containsSecret(item, depth + 1));
  return Object.entries(value).some(([name, item]) => (SECRET_NAME.test(name) && item != null && item !== "") || containsSecret(item, depth + 1));
}

// userId: whose keys go with an account; null for a display (no person).
type Principal = { scope: string; userId: string | null };
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

// A paired display (#1473, modules/displays/tokens.ts).
const DISPLAY_COOKIE = "flowplan-display";
async function displayPrincipal(tokenHash: string): Promise<Principal | null> {
  const [display] = await orm.select({ id: displaysTable.id }).from(displaysTable).where(eq(displaysTable.token_hash, tokenHash)).limit(1);
  return display ? { scope: `display:${display.id}`, userId: null } : null;
}
// Who the key belongs to, from the request's own credentials (the handler
// still authenticates; null means it will refuse, so no key is reserved).
export async function idempotencyPrincipal(req: Request): Promise<Principal | null> {
  const authorization = req.headers.get("authorization");
  if (authorization?.startsWith("Bearer ")) {
    const match = authorization.match(/^Bearer\s+(fp[dt]?_[A-Za-z0-9_-]{20,80})$/);
    if (!match) return null;
    const tokenHash = sha256(match[1]);
    if (match[1].startsWith("fpd_")) {
      const [device] = await orm
        .select({ id: mobileDevicesTable.id, user_id: mobileDevicesTable.user_id })
        .from(mobileDevicesTable)
        .where(eq(mobileDevicesTable.token_hash, tokenHash))
        .limit(1);
      return device ? { scope: `d:${device.id}`, userId: device.user_id } : null;
    }
    if (match[1].startsWith("fpt_")) return await displayPrincipal(tokenHash);
    const [token] = await orm
      .select({ id: apiTokensTable.id, user_id: apiTokensTable.user_id })
      .from(apiTokensTable)
      .where(and(eq(apiTokensTable.token_hash, tokenHash), or(isNull(apiTokensTable.expires_at), gt(apiTokensTable.expires_at, Date.now()))))
      .limit(1);
    return token ? { scope: `t:${token.id}`, userId: token.user_id } : null;
  }
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    // A display in a browser (its cookie only goes to /api/display).
    if (name === DISPLAY_COOKIE && new URL(req.url).pathname.startsWith("/api/display/")) return await displayPrincipal(sha256(value.join("=")));
    if (name !== cookieName) continue;
    let token: string;
    try {
      token = decodeURIComponent(value.join("="));
    } catch {
      return null;
    }
    const [session] = await orm
      .select({ user_id: sessionsTable.user_id })
      .from(sessionsTable)
      .where(and(eq(sessionsTable.token, sha256(token)), gt(sessionsTable.expires, Date.now())))
      .limit(1);
    // (A session row always names its person; the column allows NULL.)
    return session?.user_id ? { scope: `u:${session.user_id}`, userId: session.user_id } : null;
  }
  return null;
}

function cancelClone(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const release = () => reader.releaseLock();
  reader.cancel().then(release, release);
}

// The request as hashed: method, path with its query (without the display
// language) and the body. Multipart bodies hash with their boundary
// replaced – a client builds a new one for every attempt.
async function requestHash(req: Request, max = BUFFERED_HASH_BODY): Promise<string> {
  let body: Buffer = Buffer.alloc(0);
  if (req.body) {
    const reader = req.clone().body!.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        // Not awaited: a tee's cancel settles only once both branches are done.
        cancelClone(reader);
        throw new HttpError(413, "Anfrage zu groß.");
      }
      chunks.push(value);
    }
    body = Buffer.concat(chunks);
    const boundary = multipartBoundaryOf(req);
    if (boundary) body = replaceAll(body, Buffer.from(`--${boundary}`), Buffer.from("--flowplan-boundary"));
  }
  return sha256(`${req.method.toUpperCase()}\n${hashTarget(req)}\n${sha256(body)}`);
}
const multipartBoundaryOf = (req: Request) => (req.headers.get("content-type") || "").match(/^multipart\/form-data;.*boundary="?([^";]+)"?/i)?.[1];
function hashTarget(req: Request) {
  const url = new URL(req.url);
  const query = [...url.searchParams.entries()].filter(([name]) => name !== "lang").sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return url.pathname + (query.length ? `?${new URLSearchParams(query)}` : "");
}
// Whether the body is hashed while the handler reads it.
const streamsBody = (req: Request) => {
  if (!req.body) return false;
  const length = req.headers.get("content-length");
  return !length || !/^\d+$/.test(length) || Number(length) > BUFFERED_HASH_BODY;
};

// The same hash as requestHash, computed piece by piece as the body flows
// past: the boundary is replaced across chunk borders (a match may start in
// one chunk and end in the next), so the result equals the buffered one.
export function streamedHash(req: Request) {
  const boundary = multipartBoundaryOf(req);
  const needle = boundary ? Buffer.from(`--${boundary}`) : null;
  const replacement = Buffer.from("--flowplan-boundary");
  const inner = createHash("sha256");
  let carry: Buffer = Buffer.alloc(0);
  let complete = false;
  const update = (chunk: Uint8Array) => {
    if (!needle) {
      inner.update(chunk);
      return;
    }
    const data = carry.length ? Buffer.concat([carry, chunk]) : Buffer.from(chunk);
    let from = 0;
    for (let at = data.indexOf(needle, from); at !== -1; at = data.indexOf(needle, from)) {
      inner.update(data.subarray(from, at));
      inner.update(replacement);
      from = at + needle.length;
    }
    // Kept back: what could be the start of a boundary in the next chunk.
    const keep = Math.max(from, data.length - (needle.length - 1));
    inner.update(data.subarray(from, keep));
    carry = Buffer.from(data.subarray(keep));
  };
  const digest = () => {
    inner.update(carry);
    carry = Buffer.alloc(0);
    return sha256(`${req.method.toUpperCase()}\n${hashTarget(req)}\n${inner.digest("hex")}`);
  };
  const through = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      update(chunk);
      controller.enqueue(chunk);
    },
    flush() {
      complete = true;
    },
  });
  return { through, digest, complete: () => complete };
}
// Reads a body to its end only to hash it (a retry of a large request whose
// answer is stored): nothing is kept.
async function drainedHash(req: Request) {
  const hashing = streamedHash(req);
  const reader = req.body!.pipeThrough(hashing.through).getReader();
  while (!(await reader.read()).done);
  return hashing.digest();
}
function replaceAll(source: Buffer, search: Buffer, replacement: Buffer) {
  const parts: Buffer[] = [];
  let from = 0;
  for (let at = source.indexOf(search, from); at !== -1; at = source.indexOf(search, from)) {
    parts.push(source.subarray(from, at), replacement);
    from = at + search.length;
  }
  if (!from) return source;
  parts.push(source.subarray(from));
  return Buffer.concat(parts);
}

type Row = {
  request_hash: string;
  status: "processing" | "done";
  http_status: number | null;
  response: string | null;
  stored: string;
  created_at: number;
};
// Reserves the key ('processing'); 0 when it is taken already.
const reserve = async (scope: string, key: string, userId: string | null, hash: string, now: number) =>
  await changes(
    orm
      .insert(idempotencyKeysTable)
      .values({ scope, key, user_id: userId, request_hash: hash, status: "processing", stored: "body", created_at: now })
      .onConflictDoNothing({ target: [idempotencyKeysTable.scope, idempotencyKeysTable.key] }),
  );
// The key of `scope` and `key`.
const keyOf = (scope: string, key: string) => and(eq(idempotencyKeysTable.scope, scope), eq(idempotencyKeysTable.key, key));
async function lookup(scope: string, key: string, now: number): Promise<Row | undefined> {
  const t = idempotencyKeysTable;
  const [row]: (Row | undefined)[] = await orm
    .select({
      request_hash: t.request_hash,
      status: sql<Row["status"]>`${t.status}`,
      http_status: t.http_status,
      response: t.response,
      stored: t.stored,
      created_at: t.created_at,
    })
    .from(t)
    .where(and(eq(t.scope, scope), eq(t.key, key)))
    .limit(1);
  if (row && row.created_at <= now - IDEMPOTENCY_TTL) {
    await orm.delete(t).where(and(eq(t.scope, scope), eq(t.key, key), eq(t.created_at, row.created_at)));
    return undefined;
  }
  return row;
}
// A form's receipt and its answer commit in the same transaction. Public
// forms have no principal, and even a signed-in anonymous submission must
// stay unlinked. Never retain the link, key, answers or portal ticket.
export async function claimFormReceipt(token: string, userId: string | null, key: string, digest: string) {
  if (!isIdempotencyKey(key)) throw new HttpError(400, "Ungültiger Idempotency-Key (8–128 Zeichen: A–Z, a–z, 0–9, _ und -).");
  const scope = `form:${sha256(JSON.stringify([token, userId]))}`;
  // Equal answers in different forms must not link an anonymous receipt
  // to a named one, even if the client reuses its key across forms.
  const keyHash = sha256(JSON.stringify([scope, key]));
  const requestHash = sha256(JSON.stringify([scope, key, digest]));
  const now = Date.now();
  const prior = await lookup(scope, keyHash, now);
  if (!prior) {
    const inserted = await changes(
      orm.insert(idempotencyKeysTable).values({
        scope, key: keyHash, user_id: userId, request_hash: requestHash, status: "done",
        http_status: 200, response: '{"ok":true}', created_at: now,
      }).onConflictDoNothing({ target: [idempotencyKeysTable.scope, idempotencyKeysTable.key] }),
    );
    if (inserted) return true;
  }
  const receipt = prior ?? await lookup(scope, keyHash, now);
  if (receipt?.request_hash !== requestHash) throw new HttpError(422, "Dieser Idempotency-Key wurde schon für eine andere Anfrage verwendet.");
  return false;
}

// What is kept of an answer: the body when it is JSON, small enough and
// free of secrets; otherwise only the status ('secret' / 'large').
type StoredResponse = { stored: "secret" | "large"; response: null } | { stored: "body"; response: string };
function storedForm(status: number, body: string | null, secret: boolean): StoredResponse {
  if (secret) return { stored: "secret", response: null };
  if (body === null || Buffer.byteLength(body) > MAX_STORED_RESPONSE) return { stored: "large", response: null };
  return { stored: "body", response: body };
}

function refusal(req: Request, status: number, message: string, code: string, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify({ error: localizedMessage(message, localeOfRequest(req)), code }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
  });
}
function answerFor(req: Request, row: Row, hash: string, extra: Record<string, string>): Response {
  if (row.request_hash !== hash)
    return refusal(req, 422, "Dieser Idempotency-Key wurde schon für eine andere Anfrage verwendet.", IDEMPOTENCY_CODES.mismatch, extra);
  if (row.status === "processing")
    return refusal(req, 409, "Diese Anfrage wird noch bearbeitet. Bitte gleich erneut versuchen.", IDEMPOTENCY_CODES.processing, {
      ...extra,
      "Retry-After": String(RETRY_AFTER_SECONDS),
    });
  if (row.stored !== "body")
    return refusal(req, 409, "Diese Anfrage wurde bereits ausgeführt.", IDEMPOTENCY_CODES.applied, { ...extra, [REPLAYED_HEADER]: "true" });
  return new Response(row.response, {
    status: row.http_status || 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", [REPLAYED_HEADER]: "true", ...extra },
  });
}

// The answer of the handler as text, when it is JSON and not beyond the
// limit (null otherwise); the handler's own response stays untouched.
async function responseText(response: Response): Promise<string | null> {
  if (!(response.headers.get("content-type") || "").includes("application/json") || !response.body) return null;
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_STORED_RESPONSE) return null;
  const reader = response.clone().body!.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_STORED_RESPONSE) {
      cancelClone(reader);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// The reservation inside an action's transaction (command(…, hook)).
export type TransactionHook = { begin(action: string): Promise<void>; end(result: Awaited<ReturnType<CommandRunner>>, action: string): Promise<void> };
type Context = {
  principal: Principal;
  key: string;
  hash: string;
  now: number;
  atomic: boolean;
  // Set by the hook: the key was stored with the action (done), another
  // request took it first (raced), or the action goes without one (skipped).
  done?: boolean;
  raced?: boolean;
  skipped?: boolean;
};
const context = new AsyncLocalStorage<Context>();
class IdempotencyRace extends HttpError {
  constructor() {
    super(409, "Diese Anfrage wird noch bearbeitet. Bitte gleich erneut versuchen.");
  }
}

// For command(): reserves the key in the action's transaction and stores
// the answer there too. Undefined without a key (or outside withIdempotency).
export function idempotencyHook(): TransactionHook | undefined {
  const ctx = context.getStore();
  if (!ctx || !ctx.atomic) return undefined;
  return {
    async begin(action) {
      if (unkeyedActions.has(action)) {
        ctx.skipped = true;
        return;
      }
      const inserted = (await reserve(ctx.principal.scope, ctx.key, ctx.principal.userId, ctx.hash, ctx.now));
      if (!inserted) {
        ctx.raced = true;
        throw new IdempotencyRace();
      }
    },
    async end(result, action) {
      if (ctx.skipped) return;
      const body = result === undefined ? null : JSON.stringify(result);
      const { stored, response } = storedForm(200, body, secretActions.has(action) || containsSecret(result));
      await orm.update(idempotencyKeysTable).set({ status: "done", http_status: 200, response, stored }).where(keyOf(ctx.principal.scope, ctx.key));
      ctx.done = true;
    },
  };
}

type Options<A extends unknown[]> = {
  // Requests the handler only reads with (POST for a long body): no key.
  skip?: (req: Request, ...rest: A) => boolean;
  // The handler reserves the key in its transaction (idempotencyHook()).
  atomic?: (req: Request, ...rest: A) => boolean;
  // Headers every answer of the route carries (CORS of the extension).
  headers?: (req: Request) => Record<string, string>;
  // Runs before a stored answer may be sent (the route's origin check).
  check?: (req: Request) => void;
};

// Wraps a route handler for state-changing methods.
export function withIdempotency<A extends unknown[]>(
  handler: (req: Request, ...rest: A) => Promise<Response> | Response,
  options: Options<A> = {},
) {
  // Large bodies (and those without a length): the key is reserved before
  // the body is read, and the hash – computed while the handler reads it –
  // is stored with the answer. A retry while the first still runs gets 409
  // (whatever its body); one after it reads its body only to compare the
  // hash, then gets the stored answer (or 422).
  const streamed = async (req: Request, rest: A, principal: Principal, key: string, extra: Record<string, string>): Promise<Response> => {
    try {
      options.check?.(req);
    } catch (e) {
      if (e instanceof HttpError) return refusal(req, e.status, e.message, "refused", extra);
      throw e;
    }
    const now = Date.now();
    const existing = await lookup(principal.scope, key, now);
    if (existing) return answerFor(req, existing, existing.status === "processing" ? existing.request_hash : await drainedHash(req), extra);
    const pending = `pending:${randomUUID()}`;
    const reserved = (await reserve(principal.scope, key, principal.userId, pending, now));
    if (!reserved) {
      const row = await lookup(principal.scope, key, now);
      if (row) return answerFor(req, row, row.request_hash, extra);
    }
    const hashing = streamedHash(req);
    const init = { body: req.body!.pipeThrough(hashing.through), duplex: "half" } satisfies RequestInit & { duplex: "half" };
    const hashed = new Request(req, init);
    const ctx: Context = { principal, key, hash: pending, now, atomic: false };
    const release = async () => await orm.delete(idempotencyKeysTable).where(and(keyOf(principal.scope, key), eq(idempotencyKeysTable.status, "processing")));
    // A refusal before the body was read (an upload above the person's
    // limit by its Content-Length): the rest is still taken in and dropped,
    // in the background. The pipe above has started reading the body, so
    // Node.js no longer drops it by itself; unread, it held the request,
    // and a browser – which shows the answer only once it has sent the
    // whole body – stood still for a minute or more before the refusal
    // appeared (or a proxy gave up first).
    const dropBody = () => {
      if (hashed.bodyUsed || !hashed.body || hashed.body.locked) return;
      const reader = hashed.body.getReader();
      const drain = async () => {
        while (!(await reader.read()).done);
      };
      // The sender went away: nothing left to take in.
      const releaseReader = () => reader.releaseLock();
      drain().then(releaseReader, releaseReader);
    };
    let response: Response;
    try {
      response = await context.run(ctx, () => handler(hashed, ...rest));
    } catch (e) {
      dropBody();
      await release();
      throw e;
    }
    if (response.status < 200 || response.status >= 300) {
      dropBody();
      await release();
      return response;
    }
    const text = await responseText(response);
    let secret = false;
    if (text !== null)
      try {
        secret = containsSecret(JSON.parse(text));
      } catch {}
    const { stored, response: body } = storedForm(response.status, text, secret);
    // A handler that did not touch the body: read now, only for the hash.
    if (!hashing.complete() && !hashed.bodyUsed && hashed.body) {
      const reader = hashed.body.getReader();
      while (!(await reader.read()).done);
    }
    // One that answered after reading part of it: the hash of what it
    // read, marked, so a retry never matches by accident.
    const hash = hashing.complete() ? hashing.digest() : `partial:${hashing.digest()}`;
    await orm
      .update(idempotencyKeysTable)
      .set({ status: "done", request_hash: hash, http_status: response.status, response: body, stored })
      .where(keyOf(principal.scope, key));
    return response;
  };
  return async (req: Request, ...rest: A): Promise<Response> => {
    const key = req.headers.get(IDEMPOTENCY_HEADER);
    if (key === null || options.skip?.(req, ...rest)) return handler(req, ...rest);
    const extra = options.headers?.(req) ?? {};
    if (!isIdempotencyKey(key))
      return refusal(req, 400, "Ungültiger Idempotency-Key (8–128 Zeichen: A–Z, a–z, 0–9, _ und -).", IDEMPOTENCY_CODES.invalid, extra);
    const principal = await idempotencyPrincipal(req);
    if (!principal) return handler(req, ...rest);
    const atomic = !!options.atomic?.(req, ...rest);
    if (!atomic && streamsBody(req)) return await streamed(req, rest, principal, key, extra);
    let hash: string;
    try {
      options.check?.(req);
      hash = await requestHash(req, atomic ? MAX_ATOMIC_BODY : BUFFERED_HASH_BODY);
    } catch (e) {
      if (e instanceof HttpError) return refusal(req, e.status, e.message, e.status === 413 ? "request_too_large" : "refused", extra);
      throw e;
    }
    const now = Date.now();
    const existing = await lookup(principal.scope, key, now);
    if (existing) return answerFor(req, existing, hash, extra);
    const ctx: Context = { principal, key, hash, now, atomic };
    if (!ctx.atomic) {
      const reserved = (await reserve(principal.scope, key, principal.userId, hash, now));
      if (!reserved) {
        const row = await lookup(principal.scope, key, now);
        if (row) return answerFor(req, row, hash, extra);
      }
    }
    const release = async () => await orm.delete(idempotencyKeysTable).where(and(keyOf(principal.scope, key), eq(idempotencyKeysTable.status, "processing")));
    let response: Response;
    try {
      response = await context.run(ctx, () => handler(req, ...rest));
    } catch (e) {
      if (!ctx.atomic) await release();
      throw e;
    }
    // Another request with this key won inside the transaction: its answer.
    if (ctx.raced) {
      const row = await lookup(principal.scope, key, Date.now());
      if (row) return answerFor(req, row, hash, extra);
      return response;
    }
    if (ctx.done || ctx.skipped) return response;
    if (response.status < 200 || response.status >= 300) {
      if (!ctx.atomic) await release();
      return response;
    }
    const text = await responseText(response);
    let secret = false;
    if (text !== null)
      try {
        secret = containsSecret(JSON.parse(text));
      } catch {}
    const { stored, response: body } = storedForm(response.status, text, secret);
    if (ctx.atomic)
      // The handler answered without the hook (an action outside command()).
      await orm
        .insert(idempotencyKeysTable)
        .values({ scope: principal.scope, key, user_id: principal.userId, request_hash: hash, status: "done", http_status: response.status, response: body, stored, created_at: now })
        .onConflictDoNothing({ target: [idempotencyKeysTable.scope, idempotencyKeysTable.key] });
    else
      await orm.update(idempotencyKeysTable).set({ status: "done", http_status: response.status, response: body, stored }).where(keyOf(principal.scope, key));
    return response;
  };
}

// Keys older than 24 hours (the operations worker, every ten minutes).
export async function sweepIdempotencyKeys(now = Date.now()) {
  return await changes(orm.delete(idempotencyKeysTable).where(lte(idempotencyKeysTable.created_at, now - IDEMPOTENCY_TTL)));
}
