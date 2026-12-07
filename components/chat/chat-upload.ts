"use client";
// "Hochladen" in the chat's composer (#951, lib/chat-files.ts): the file
// goes into the conversation (POST /api/upload, purpose "chat"; large files
// in parts) – only the conversation's readers see it once it is sent.
import { postUpload } from "@/lib/upload-progress";
import { serverMessage } from "@/lib/server-message";
import { idempotencyHeaders } from "@/lib/idempotency-key";
import type { MediaPick } from "../media-picker";

export async function uploadToChat(channelId: string, file: File, failed: string): Promise<MediaPick> {
  const form = new FormData();
  form.set("purpose", "chat");
  form.set("channelId", channelId);
  form.set("file", file);
  const response = await postUpload(form, { headers: idempotencyHeaders() });
  const data = (await response.json().catch(() => ({}))) as Partial<MediaPick> & { error?: string };
  if (!response.ok || !data.id) throw new Error(serverMessage(data.error) || failed);
  return { id: data.id, url: data.url || `/api/files/${data.id}`, name: data.name || file.name, mime: data.mime || file.type, size: Number(data.size ?? file.size) };
}
