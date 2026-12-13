// Who may do what in a call (#952). A call belongs to a context – a page
// (or whiteboard), or a channel or direct conversation of the chat (#951,
// modules/chat/chat-calls.ts registers those with registerCallContext) – and the rights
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
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { isGuest, pageRole, requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { moduleOffIn, requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import type { Identity, Role } from "@/modules/shared/types";
import { CallConversationNotRegisteredError, resolvers } from "./call-context-registry";
import type { CallContext, CallRight, ContextAccess } from "./call-context-registry";
export { CALL_CONTEXT_KINDS, registerCallContext } from "./call-context-registry";
export type { CallContext, CallContextKind, CallRight, ContextAccess } from "./call-context-registry";

// The rule for a page, pure (tests/calls.test.ts).
export function pageCallRight(input: { role: Role | null; guest: boolean; commentsOn: boolean; readToken?: boolean }): CallRight | null {
  if (!input.role) return null;
  if (input.readToken) return "listen";
  if (input.role === "owner" || input.role === "editor") return "speak";
  return input.commentsOn && !input.guest ? "speak" : "listen";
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
export async function contextAccess(user: Identity, context: CallContext): Promise<ContextAccess> {
  if (!resolvers.has(context.kind)) await (context.kind === "meeting" ? import("./call-context") : undefined);
  const resolver = resolvers.get(context.kind);
  // The chat's conversations register their resolvers when
  // modules/chat/chat-registrations.ts loads (#951; modules/api/data-steps.ts
  // does, for every entry point): without one, the call fails with its own
  // error, not with "not possible here".
  if (!resolver && (context.kind === "channel" || context.kind === "direct")) throw new CallConversationNotRegisteredError();
  if (!resolver) throw new HttpError(400, "Anrufe sind hier noch nicht möglich.");
  let access: ContextAccess;
  try {
    access = await resolver(user, context.id);
  } catch (e) {
    throw e instanceof Error ? ownHttpError(e) : e;
  }
  await requireModuleIn("calls", access.workspaceId);
  return access;
}
// The resolvers live in a map on globalThis, shared by every copy of this
// module – the build bundles route handlers and server rendering apart, each
// with its own modules/auth/auth. A resolver registered by the other copy throws that
// copy's HttpError, which `instanceof HttpError` here does not recognise: a
// page deleted meanwhile came out as a server error (500, logged) instead of
// "no access". Such a refusal is made one of this copy's again.
const refusalStatus = z.int().min(400).max(599);
function ownHttpError(e: Error) {
  if (e instanceof HttpError || !("status" in e)) return e;
  const status = refusalStatus.safeParse(e.status);
  return status.success ? new HttpError(status.data, e.message) : e;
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
