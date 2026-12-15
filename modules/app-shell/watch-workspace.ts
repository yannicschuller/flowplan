// A tab follows the workspace's live signal (/api/live,
// modules/workspaces/workspace-live.ts). Kept apart from the signal itself:
// following notes the chat's presence and names how the signal loads the
// chat, and the chat sits above workspaces.
import { noteStream } from "@/modules/chat/chat-presence";
import { ensureTimer, registerChatModules, state, type Listener } from "@/modules/workspaces/workspace-live";
import type { Identity } from "@/modules/shared/types";

registerChatModules({
  readableChats: async () => (await import("@/modules/chat/chat-access")).readableChats,
  chatCalls: async () => await import("@/modules/chat/chat-calls"),
  // A meeting's readers (#953), also on an instance that has not loaded them yet.
  meetingCalls: async () => await import("@/modules/calls/call-context"),
});

// A tab of `user` follows `workspaceId`; returns the function that stops it.
export function watchWorkspace(user: Identity, workspaceId: string, send: (event: string) => void) {
  const listener: Listener = { user, workspaceId, send };
  state.listeners.add(listener);
  ensureTimer();
  // The person is there (the chat's presence, modules/chat/chat-presence.ts).
  const gone = user.apiScope ? () => {} : noteStream(user.id);
  send(`data: ${JSON.stringify({ type: "ready" })}\n\n`);
  return () => {
    state.listeners.delete(listener);
    gone();
  };
}
