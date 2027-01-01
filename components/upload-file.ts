"use client";
// POST /api/upload for someone signed in, with its progress and a signal that
// ends it: once for all places outside a document's own uploads
// (components/editor.tsx). Large files go in parts, a lost connection is
// tried again, an ended session is noticed as by fetch()
// (components/workspace-app.tsx).
import { idempotencyHeaders } from "@/lib/idempotency-key";
import { isCancelled, sendWithProgress } from "@/lib/upload-progress";
import type { Watch } from "@/lib/progress-fetch";
import { serverMessage } from "@/lib/server-message";
import { tr } from "@/lib/locale-tag";
import { UnreadableFile } from "@/lib/unreadable-file";
import { connectionMessage, endedSession, friendlyError, heldBySession, isOfflineNotice } from "./ui";

// `again`: the server did not refuse the file itself.
export class UploadFailed extends Error {
  constructor(
    message: string,
    readonly again: boolean,
  ) {
    super(message);
    this.name = "UploadFailed";
  }
}
const failedText = () => tr("Die Datei konnte nicht hochgeladen werden. Versuche es noch einmal.", "The file could not be uploaded. Try again.");

// Cancelled: rejects with UploadCancelled; else with a sentence for the person.
export async function uploadFile<T>(form: FormData, { signal, onProgress }: Partial<Watch> = {}): Promise<T> {
  if (heldBySession("/api/upload")) throw new UploadFailed(serverMessage("Bitte melde dich an."), true);
  const file = form.get("file");
  let status = 0;
  const request = sendWithProgress<T>("/api/upload", form, {
    headers: idempotencyHeaders(),
    size: file instanceof Blob ? file.size : 0,
    onProgress,
    onStatus: (now) => {
      status = now;
      endedSession("/api/upload", now);
    },
  });
  if (signal?.aborted) request.cancel();
  signal?.addEventListener("abort", request.cancel, { once: true });
  try {
    return await request.done;
  } catch (error) {
    if (isCancelled(error)) throw error;
    const refused = status >= 400 && status < 500 && ![401, 408, 429].includes(status);
    // A failed server and a proxy's page have no reason of their own.
    const nameless = status >= 500 || error instanceof SyntaxError;
    const text = error instanceof TypeError ? connectionMessage() : nameless && status >= 400 ? friendlyError({ status }) : nameless ? "" : (error as Error).message;
    throw new UploadFailed(text || failedText(), !refused && !(error instanceof UnreadableFile));
  } finally {
    signal?.removeEventListener("abort", request.cancel);
  }
}

// Why a file did not arrive, and whether sending it again can help.
export const uploadReason = (error: unknown) => ({
  text: (error as Error)?.message || failedText(),
  again: error instanceof UploadFailed ? error.again : isOfflineNotice(error),
});
