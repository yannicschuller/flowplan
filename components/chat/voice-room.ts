"use client";
// Small on purpose: the sidebar (components/chat/chat-nav.tsx) loads it.
import { reportError } from "../ui";
import { activeCall, callKey, joinCall, showCall } from "../calls/call-store";

// A voice room ("Sprachraum", schema 187, lib/chat-rules.ts): its call is
// always open – one click joins (starting it when nobody is in it), no
// announcement, nobody rung. Used by the sidebar and the conversation.
export async function enterVoiceRoom(channelId: string, me: { id: string; name: string }) {
  const key = callKey({ kind: "channel", id: channelId });
  if (activeCall()?.key === key) return showCall(true);
  try {
    await joinCall({ kind: "channel", id: channelId }, me);
  } catch (e) {
    reportError(e);
  }
}

