// What the server (lib/clips.ts) and the browser (lib/clip-media.ts) share
// about video clips.
export const CLIP_MAX_SECONDS = 5 * 60;
export const CLIP_SOURCES = ["camera", "screen", "both"] as const;
export type ClipSource = (typeof CLIP_SOURCES)[number];
export type ClipTranscriptState = "pending" | "done" | "none" | "failed";
export type ClipView = { fileId: string; seconds: number; source: ClipSource; transcript: ClipTranscriptState; text: string | null };
