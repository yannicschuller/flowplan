"use client";
// "Hochladen" in the chat's composer (#951, lib/chat-files.ts): the file
// goes into the conversation (POST /api/upload, purpose "chat"; large files
// in parts) – only the conversation's readers see it once it is sent.
import type { Watch } from "@/lib/progress-fetch";
import { uploadFile } from "../upload-file";
import type { MediaPick } from "../media-picker";

export type ChatUpload = (file: File, watch: Watch) => Promise<MediaPick>;

export async function uploadToChat(channelId: string, file: File, watch: Watch): Promise<MediaPick> {
  const form = new FormData();
  form.set("purpose", "chat");
  form.set("channelId", channelId);
  form.set("file", file);
  const data = await uploadFile<Partial<MediaPick> & { id: string }>(form, watch);
  return { id: data.id, url: data.url || `/api/files/${data.id}`, name: data.name || file.name, mime: data.mime || file.type, size: Number(data.size ?? file.size), width: data.width, height: data.height };
}
