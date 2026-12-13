// What the server knows about the request it is working on, for the error
// details of the monitoring (modules/platform/error-details.ts): a request id, its route
// pattern, the command it runs and the kind of caller – and the exception
// that made it answer with a 5xx.
//
// The context starts with the request (modules/admin/request-metrics.ts, from Node's
// diagnostics channel "http.server.request.start") and travels with the
// async work of that request (AsyncLocalStorage), so a route handler's
// `catch` (serverError below), the command handler (modules/api/api.ts) and Next's
// onRequestError (instrumentation.ts) can add to it without knowing the
// request. Outside a request (tests, workers) there is no context and every
// function here does nothing.
//
// Privacy: an id, a route pattern (modules/platform/metrics.ts routeKey – never a path as
// typed, no query string), a command name and a role. No address, no body,
// no person.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";

export type CallerRole = "admin" | "member" | "demo" | "guest" | "anonymous" | "token" | "mcp";
export type RequestContext = {
  id: string;
  method: string;
  // routeKey() of the request: "GET /api/pages/:id".
  route: string;
  // A command of /api/command (modules/api/api.ts): "row.update".
  action?: string;
  role?: CallerRole;
  // The first exception that turned into a 5xx (serverError, onRequestError).
  error?: unknown;
  // The last failure of a third-party service this request raised (#514,
  // an HttpError marked `upstream`, modules/auth/auth.ts): when the answer has its
  // status, it is counted apart from the server errors.
  upstream?: UpstreamNote;
};
// A third-party service that failed: what it is ("ai", "oembed",
// "calendar" …), its host where known (never a path), the status Flowplan
// answered with and the message.
export type UpstreamNote = { status: number; service: string; host: string; message: string };

const holder: typeof globalThis & { flowplanRequestContext?: AsyncLocalStorage<RequestContext | undefined> } = globalThis;
const storage = (holder.flowplanRequestContext ??= new AsyncLocalStorage<RequestContext | undefined>());

// The id a person can quote: 12 characters, letters and digits.
export const newRequestId = () => randomBytes(9).toString("base64url").replace(/[-_]/g, "x").slice(0, 12);
export const REQUEST_ID_HEADER = "X-Request-Id";

// From the start of a request on (modules/admin/request-metrics.ts): the rest of this
// synchronous turn – Node emits "request" right after the channel – and all
// async work started from it carry the context.
// Requests that are not followed (build files, the health check) start
// with none, so nothing of an earlier request on the connection sticks.
export function enterRequest(context: RequestContext | undefined) {
  storage.enterWith(context);
}
// For tests and code that starts a request by itself.
export function withRequestContext<T>(context: RequestContext | undefined, work: () => T): T {
  return storage.run(context, work);
}
export const requestContext = (): RequestContext | undefined => storage.getStore();
export const currentRequestId = (): string | undefined => storage.getStore()?.id;

// Who asked, when the request never said (modules/platform/request-context.ts): MCP by
// its endpoint, visitors of shared links and forms as guests.
export function roleOf(context: RequestContext): CallerRole {
  if (/^[A-Z]+ \/api\/mcp\b/.test(context.route)) return "mcp";
  if (context.role) return context.role;
  if (/^[A-Z]+ \/api\/(?:share|forms|tickets|public-templates)\b/.test(context.route)) return "guest";
  return "anonymous";
}

// The command /api/command runs (the first one: a command may run others).
export function noteRequestAction(action: string) {
  const context = storage.getStore();
  if (context && !context.action && action) context.action = action;
}
// Who asked, as a role only (modules/auth/auth.ts).
export function noteRequestCaller(identity: { isAdmin?: boolean; apiScope?: string; demo?: boolean } | null | undefined) {
  const context = storage.getStore();
  if (!context || !identity) return;
  context.role = identity.apiScope ? "token" : identity.demo ? "demo" : identity.isAdmin ? "admin" : "member";
}
// The exception behind a 5xx; the first one wins (the original, not a
// wrapper thrown later). Never throws.
export function noteRequestError(cause: unknown) {
  try {
    const context = storage.getStore();
    if (context && context.error === undefined) context.error = cause ?? new Error("(no error value)");
  } catch {}
}

// An upstream failure (#514): noted when the HttpError is made (modules/auth/auth.ts),
// so every route handler's `catch` keeps answering as before. Never throws.
export function noteRequestUpstream(note: UpstreamNote) {
  try {
    const context = storage.getStore();
    if (context) context.upstream = note;
  } catch {}
}
// The upstream failure behind this answer: only when the request answered
// with the status of the marked error and no exception made it a server
// error – a real 500 after a handled upstream failure stays a 500.
export function upstreamFailure(context: RequestContext | undefined, status: number): UpstreamNote | null {
  const note = context?.upstream;
  return note && status >= 500 && note.status === status && context.error === undefined ? note : null;
}

// For the `catch` of a route handler that answers unexpected errors with
// 500: `status: e instanceof HttpError ? e.status : serverError(e)`.
// Remembers the exception for the error details and returns 500.
export function serverError(cause: unknown): 500 {
  noteRequestError(cause);
  return 500;
}
