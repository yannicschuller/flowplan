"use client";
// After a recorded clip is uploaded (POST /api/upload): the file becomes a
// clip (POST /api/clips/register, lib/clips.ts) – its transcript follows in
// the background when the instance has a local Whisper. A refusal leaves
// the video an ordinary file (no transcript, no speed buttons in the chat).
import type { ClipSource } from "@/lib/clips-shared";

export async function registerClip(fileId: string, seconds: number, source: ClipSource) {
  try {
    const response = await fetch("/api/clips/register", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ fileId, seconds, source }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
