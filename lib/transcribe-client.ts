// Browser side of transcription: short recordings in one request, long ones
// (meetings, up to two hours) in chunks that the server puts together
// (app/api/transcribe/[...path]/handler.ts).
import { serverMessage } from "./server-message";
import type { Transcript } from "./transcribe";
import type { TranscriptionQuotaInfo } from "./transcription-quota-text";

const CHUNK = 4 * 1024 * 1024;
// Up to this size the recording goes in one request.
const SINGLE = 4 * 1024 * 1024;

class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
async function json(response: Response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Refused(response.status, serverMessage(String(data?.error || "Transkription fehlgeschlagen.")));
  return data;
}

// Waits for the words of a job (lib/transcribe-job.ts). While the server
// cannot be reached – no connection, a phone that slept, a restart – the
// page only asks again later, for up to half an hour.
const PATIENCE_MS = 30 * 60_000;
const askAgain = (status: number) => status >= 500 || status === 408 || status === 429;
// The server stops as well; nobody asks for these words any more.
const giveUp = (what: { id: string } | { upload: string }) =>
  void fetch("/api/transcribe/job", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...what, action: "cancel" }), keepalive: true }).catch(() => {});
async function wordsOf(job: string, signal?: AbortSignal): Promise<Partial<Transcript>> {
  let failures = 0;
  const began = Date.now();
  let heard = began;
  for (;;) {
    const wait = failures ? Math.min(10_000, 1000 * 2 ** failures) : Date.now() - began < 20_000 ? 700 : 3000;
    await new Promise<void>((resolve) => {
      const done = () => (clearTimeout(timer), signal?.removeEventListener("abort", done), resolve());
      const timer = setTimeout(done, signal?.aborted ? 0 : wait);
      signal?.addEventListener("abort", done);
    });
    if (signal?.aborted) {
      giveUp({ id: job });
      throw signal.reason;
    }
    const response = await fetch(`/api/transcribe/job?id=${encodeURIComponent(job)}`, { cache: "no-store" }).catch(() => null);
    // Not the server's own answer: none, or a page of the proxy's.
    const data = response && !askAgain(response.status) ? await response.json().catch(() => null) : null;
    if (!response || !data) {
      if (Date.now() - heard > PATIENCE_MS) throw new Error(serverMessage("Transkription fehlgeschlagen."));
      failures = Math.min(failures + 1, 4);
      continue;
    }
    failures = 0;
    heard = Date.now();
    if (!response.ok || data.status === "failed") throw new Refused(data.code ?? response.status, serverMessage(String(data.error || "Transkription fehlgeschlagen.")));
    if (data.status === "done") return data.result;
  }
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

type Options = { onProgress?: (share: number) => void; signal?: AbortSignal; seconds?: number };
// Lost with the server's work (a restart): the recording is still here, so
// it goes up once more.
export async function transcribeRecording(file: File, pageId: string, options: Options = {}): Promise<Transcript> {
  try {
    return await transcribeOnce(file, pageId, options);
  } catch (error) {
    if (!(error instanceof Refused && error.status === 410) || options.signal?.aborted) throw error;
    return await transcribeOnce(file, pageId, options);
  }
}
async function transcribeOnce(file: File, pageId: string, { onProgress, signal, seconds }: Options): Promise<Transcript> {
  const words = async (response: Response): Promise<Transcript> => {
    const answer = await json(response);
    const data: Partial<Transcript> = typeof answer.job === "string" ? await wordsOf(answer.job, signal) : answer;
    return { text: String(data.text || ""), segments: Array.isArray(data.segments) ? data.segments : [], duration: data.duration, speakers: !!data.speakers };
  };
  if (file.size <= SINGLE) {
    const form = new FormData();
    form.set("pageId", pageId);
    form.set("file", file);
    form.set("job", "1");
    // The length as recorded: counts against the minutes when the file does not tell (#817).
    if (seconds) form.set("seconds", String(Math.round(seconds)));
    return await words(await fetch("/api/transcribe", { method: "POST", body: form, signal }));
  }
  const upload = crypto.randomUUID();
  const parts = Math.ceil(file.size / CHUNK);
  onProgress?.(0);
  try {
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
    return await words(
      await fetch("/api/transcribe/finish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ upload, pageId, parts, name: file.name.slice(0, 200) || "aufnahme.webm", type: (file.type || "audio/webm").split(";")[0], job: true, ...(seconds ? { seconds: Math.round(seconds) } : {}) }),
        signal,
      }),
    );
  } catch (error) {
    // Its parts would lie on the server for hours, and a few of them keep the
    // person from sending another long recording.
    giveUp({ upload });
    throw error;
  }
}
