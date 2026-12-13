// The kinds of a call's context and the resolvers that say who may take
// part in one: the registry the contexts' own modules register into
// (the meeting's call, modules/calls/call-context.ts; a conversation's
// calls, modules/chat/chat-calls.ts). Moved out of
// modules/calls/rights.ts so they can register without importing the
// whole rights module. The resolvers live on globalThis, shared by
// every copy of this module (as before). The chat's conversations register
// their resolvers and the rest of what calls ask of the chat when
// modules/chat/chat-registrations.ts loads (see the end of this file).
import type { CallRight, CallContextKind } from "@/modules/document-model/call-view";
export type { CallRight, CallContextKind, CallContext } from "@/modules/document-model/call-view";
import type { Identity } from "@/modules/shared/types";

export const CALL_CONTEXT_KINDS: readonly CallContextKind[] = ["page", "channel", "direct", "meeting"];
// What a context says about one person: their right and where it lives.
// `moderate`: they moderate its calls (#954, modules/calls/media-rules.ts) – on
// a page its owners and editors; a context of its own (a meeting, #953)
// names its organisers. Who started a call moderates it anyway.
// `start`: false – they may join a running call but not start one (a
// channel's call rule, modules/chat/chat-rules.ts); missing: who speaks starts.
export type ContextAccess = { right: CallRight; workspaceId: string; title: string; moderate?: boolean; start?: boolean };

type Resolver = (user: Identity, id: string) => Promise<ContextAccess>;
const runtime: typeof globalThis & { flowplanCallContexts?: Map<CallContextKind, Resolver> } = globalThis;
export const resolvers = (runtime.flowplanCallContexts ??= new Map());

// A context kind of its own (the chat's channels and direct messages): the
// resolver throws an HttpError when the person may not take part.
export function registerCallContext(kind: CallContextKind, resolver: Resolver) {
  resolvers.set(kind, resolver);
}

// What the calls of a conversation (channel, direct) need from the chat,
// which sits above calls and so is not imported: the call log lists only
// the conversations the person may read, and a poll's result is posted into
// the conversation. modules/chat/chat-call-conversation.ts registers it
// (modules/chat/chat-registrations.ts, which modules/api/data-steps.ts
// loads: every entry point does before the database is opened). Calling it
// with nothing registered throws, never lists or posts nothing in silence.
// On globalThis because bundles may hold this module more than once.
export type CallConversation = {
  // Of these conversations in the workspace, the ones the person may read.
  readable(user: Identity, workspaceId: string, channelIds: string[]): Promise<string[]>;
  // A message in the conversation, as the person.
  post(user: Identity, channelId: string, text: string): Promise<void>;
};
const conversationHolder: typeof globalThis & { flowplanCallConversation?: { conversation: CallConversation } } = globalThis;

export function registerCallConversation(conversation: CallConversation): void {
  conversationHolder.flowplanCallConversation = { conversation };
}

// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class).
export const CALL_CONVERSATION_NOT_REGISTERED = "CALL_CONVERSATION_NOT_REGISTERED";
export class CallConversationNotRegisteredError extends Error {
  readonly code = CALL_CONVERSATION_NOT_REGISTERED;
  constructor() {
    super('The chat of calls is not registered: import "@/modules/chat/chat-registrations" (or "@/modules/api/data-steps") before a call of a channel or direct conversation is listed or posts its result (modules/calls/call-context-registry.ts).');
    this.name = "CallConversationNotRegisteredError";
  }
}

export function registeredCallConversation(): CallConversation {
  const registered = conversationHolder.flowplanCallConversation;
  if (!registered) throw new CallConversationNotRegisteredError();
  return registered.conversation;
}
