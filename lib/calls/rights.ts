// Who may do what in a call (#952). A call belongs to a context – a page
// (or whiteboard), or a channel or direct conversation of the chat (#951,
// lib/chat-calls.ts registers those with registerCallContext) – and the rights
// come from it, checked on every join, every signal and every keepalive:
//
//   "speak"   start a call, speak, show the camera or the screen, write in
//             the call's chat, mark on a shared screen, let others speak.
//             On a page: comment rights or more – editors and owners, and
//             members who read the page while comments are on (#794);
//   "listen"  join, listen and watch, raise the hand and react – until
//             someone with "speak" lets them speak. On a page: readers who
//             may not comment (workspace guests, or comments switched off);
//   null      nothing – not even that a call is running.
import { HttpError } from "../auth";
import { isGuest, pageRole, requirePage } from "../permissions";
import { requireUnlocked } from "../journal-extras";
import { moduleOffIn, requireModuleIn } from "../workspace-modules";
import type { Identity, Role } from "../types";

export type CallRight = "speak" | "listen";
// "meeting": a scheduled meeting's call (#953, lib/scheduling/call-context.ts).
export type CallContextKind = "page" | "channel" | "direct" | "meeting";
export const CALL_CONTEXT_KINDS: readonly CallContextKind[] = ["page", "channel", "direct", "meeting"];
export type CallContext = { kind: CallContextKind; id: string };
// What a context says about one person: their right and where it lives.
// `moderate`: they moderate its calls (#954, lib/calls/media-rules.ts) – on
// a page its owners and editors; a context of its own (a meeting, #953)
// names its organisers. Who started a call moderates it anyway.
// `start`: false – they may join a running call but not start one (a
// channel's call rule, lib/chat-rules.ts); missing: who speaks starts.
export type ContextAccess = { right: CallRight; workspaceId: string; title: string; moderate?: boolean; start?: boolean };

// The rule for a page, pure (tests/calls.test.ts).
export function pageCallRight(input: { role: Role | null; guest: boolean; commentsOn: boolean; readToken?: boolean }): CallRight | null {
  if (!input.role) return null;
  if (input.readToken) return "listen";
  if (input.role === "owner" || input.role === "editor") return "speak";
  return input.commentsOn && !input.guest ? "speak" : "listen";
}

type Resolver = (user: Identity, id: string) => Promise<ContextAccess>;
const runtime = globalThis as { flowplanCallContexts?: Map<CallContextKind, Resolver> };
const resolvers = (runtime.flowplanCallContexts ??= new Map());

// A context kind of its own (the chat's channels and direct messages): the
// resolver throws an HttpError when the person may not take part.
export function registerCallContext(kind: CallContextKind, resolver: Resolver) {
  resolvers.set(kind, resolver);
}

async function pageAccess(user: Identity, id: string): Promise<ContextAccess> {
  const page = await requirePage(user, id);
  // A journal behind its PIN, a protected page not unlocked: no call either.
  await requireUnlocked(user, page);
  const role = await pageRole(user, page);
  const right = pageCallRight({
    role,
    guest: await isGuest(user, page.workspace_id),
    commentsOn: !(await moduleOffIn("comments", page.workspace_id)),
    readToken: user.apiScope === "read",
  });
  if (!right) throw new HttpError(403, "Keine Berechtigung für diese Seite.");
  return { right, workspaceId: page.workspace_id, title: page.title || "", moderate: !user.apiScope && (role === "owner" || role === "editor") };
}
resolvers.set("page", pageAccess);

// The person's access to a context, with the feature switched on there.
// Kinds whose feature registers its resolver when first needed.
const lazy: Partial<Record<CallContextKind, () => Promise<unknown>>> = {
  meeting: () => import("../scheduling/call-context"),
};
export async function contextAccess(user: Identity, context: CallContext): Promise<ContextAccess> {
  if (!resolvers.has(context.kind)) await lazy[context.kind]?.();
  // The chat's conversations register themselves when first needed (#951).
  if ((context.kind === "channel" || context.kind === "direct") && !resolvers.has(context.kind)) await import("../chat-calls");
  const resolver = resolvers.get(context.kind);
  if (!resolver) throw new HttpError(400, "Anrufe sind hier noch nicht möglich.");
  let access: ContextAccess;
  try {
    access = await resolver(user, context.id);
  } catch (e) {
    throw ownHttpError(e);
  }
  await requireModuleIn("calls", access.workspaceId);
  return access;
}
// The resolvers live in a map on globalThis, shared by every copy of this
// module – the build bundles route handlers and server rendering apart, each
// with its own lib/auth. A resolver registered by the other copy throws that
// copy's HttpError, which `instanceof HttpError` here does not recognise: a
// page deleted meanwhile came out as a server error (500, logged) instead of
// "no access". Such a refusal is made one of this copy's again.
function ownHttpError(e: unknown) {
  if (e instanceof HttpError || !(e instanceof Error)) return e;
  const status = (e as { status?: unknown }).status;
  return typeof status === "number" && Number.isInteger(status) && status >= 400 && status < 600 ? new HttpError(status, e.message) : e;
}
// The same without throwing: null when the person has no access.
export async function contextRight(user: Identity, context: CallContext): Promise<CallRight | null> {
  try {
    return (await contextAccess(user, context)).right;
  } catch (e) {
    if (e instanceof HttpError) return null;
    throw e;
  }
}
