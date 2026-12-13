"use client";
// "Hochladen" in the chat's composer (#951, modules/chat/chat-files.ts): the file
// goes into the conversation (POST /api/upload, purpose "chat"; large files
// in parts) – only the conversation's readers see it once it is sent.
import { postUpload } from "@/modules/ui/upload-progress";
import { serverMessage } from "@/modules/i18n/server-message";
import { idempotencyHeaders } from "@/modules/platform/idempotency-key";
import type { MediaPick } from "@/modules/files/ui/media-picker";

export async function uploadToChat(channelId: string, file: File, failed: string): Promise<MediaPick> {
  const form = new FormData();
  form.set("purpose", "chat");
  form.set("channelId", channelId);
  form.set("file", file);
  const response = await postUpload(form, { headers: idempotencyHeaders() });
  const data: Partial<MediaPick> & { error?: string } = await response.json().catch(() => ({}));
  if (!response.ok || !data.id) throw new Error(serverMessage(data.error) || failed);
  return { id: data.id, url: data.url || `/api/files/${data.id}`, name: data.name || file.name, mime: data.mime || file.type, size: Number(data.size ?? file.size) };
}
