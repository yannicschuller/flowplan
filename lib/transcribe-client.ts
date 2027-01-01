// Browser side of transcription: short recordings in one request, long ones
// (meetings, up to two hours) in chunks that the server puts together
// (app/api/transcribe/[...path]/handler.ts).
import { serverMessage } from "./server-message";
import type { Transcript } from "./transcribe";
import type { TranscriptionQuotaInfo } from "./transcription-quota-text";

const CHUNK = 4 * 1024 * 1024;
// Up to this size the recording goes in one request.
const SINGLE = 4 * 1024 * 1024;

async function json(response: Response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(serverMessage(String(data?.error || "Transkription fehlgeschlagen.")));
  return data;
}

// The person's transcription minutes this month (#817); null when unknown.
export async function transcriptionQuota(): Promise<TranscriptionQuotaInfo | null> {
  try {
    const response = await fetch("/api/transcribe/quota", { cache: "no-store" });
    return response.ok ? ((await response.json()) as TranscriptionQuotaInfo) : null;
  } catch {
    return null;
  }
}

export async function transcribeRecording(
  file: File,
  pageId: string,
  { onProgress, signal, seconds }: { onProgress?: (share: number) => void; signal?: AbortSignal; seconds?: number } = {},
): Promise<Transcript> {
  if (file.size <= SINGLE) {
    const form = new FormData();
    form.set("pageId", pageId);
    form.set("file", file);
    // The length as recorded: counts against the minutes when the file does not tell (#817).
    if (seconds) form.set("seconds", String(Math.round(seconds)));
    const data = await json(await fetch("/api/transcribe", { method: "POST", body: form, signal }));
    return { text: String(data.text || ""), segments: Array.isArray(data.segments) ? data.segments : [], duration: data.duration, speakers: !!data.speakers };
  }
  const upload = crypto.randomUUID();
  const parts = Math.ceil(file.size / CHUNK);
  onProgress?.(0);
  for (let index = 0; index < parts; index++) {
    const params = new URLSearchParams({ upload, page: pageId, index: String(index) });
    await json(
      await fetch(`/api/transcribe/chunk?${params}`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file.slice(index * CHUNK, (index + 1) * CHUNK),
        signal,
      }),
    );
    onProgress?.((index + 1) / parts);
  }
  const data = await json(
    await fetch("/api/transcribe/finish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ upload, pageId, parts, name: file.name.slice(0, 200) || "aufnahme.webm", type: (file.type || "audio/webm").split(";")[0], ...(seconds ? { seconds: Math.round(seconds) } : {}) }),
      signal,
    }),
  );
  return { text: String(data.text || ""), segments: Array.isArray(data.segments) ? data.segments : [], duration: data.duration, speakers: !!data.speakers };
}
