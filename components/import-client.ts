// The browser's side of the imports (the import assistant,
// components/import-wizard.tsx, and the introduction's "Woher kommst du?",
// components/onboarding-import.tsx): sending a file with upload progress and
// waiting for a background import (#163). The work itself is the server's
// (lib/importers, lib/zip-import.ts).
import type { ImportedCounts } from "@/lib/counted";
import { serverMessage } from "@/lib/server-message";
import { importRefusal } from "@/lib/import-limit";
import { tr } from "@/lib/locale-tag";
import { deviceOffline, endedSession, OfflineNotice } from "./ui";
import { showToast } from "./toast";
import { uploading } from "./import-state";
import { needsParts } from "@/lib/upload-progress";
import { explainFailure } from "@/lib/unreadable-file";
import { idempotencyHeaders } from "@/lib/idempotency-key";
import { sendAgain } from "@/lib/upload-retry";

export { importErrorText, importLimitLine, importLimitOf, importTooLargeText, type ImportLimit } from "@/lib/import-limit";
// Refused because another import of the person still runs (#1819): the
// assistant shows that one (components/import-running.tsx).
export type RunningJob = { job: string; label: string };
export class ImportBusy extends Error {
  constructor(
    message: string,
    readonly running: RunningJob,
  ) {
    super(message);
  }
}
// A background import that was cancelled: nothing was created.
export class ImportCancelled extends Error {}
export const refusal = (status: number, data: unknown) => {
  const refused = importRefusal(status, data, serverMessage);
  const running = (data as { running?: RunningJob } | null)?.running;
  return status === 409 && running ? new ImportBusy(refused.message, running) : refused;
};

// The window of a running import was closed: the import goes on, and a
// message says how it ended.
export const importGoesOn = () => showToast({ text: tr("Der Import läuft im Hintergrund weiter.", "The import goes on in the background."), tone: "note" });
export const importEnded = (text: string, pageId?: string) =>
  showToast({ text, duration: 15_000, action: pageId ? { label: tr("Öffnen", "Open"), run: () => void (location.hash = `#page=${pageId}`) } : undefined });
export const importFailed = (reason: string) => showToast({ text: tr("Import fehlgeschlagen.", "Import failed."), detail: reason, tone: "error", duration: 15_000 });

// Warnings carry a count ("… (3×)"); the text before it is translated.
export const warningText = (warning: string) => {
  const counted = /^(.*) \((\d+)×\)$/.exec(warning);
  return counted ? `${serverMessage(counted[1])} (${counted[2]}×)` : serverMessage(warning);
};

// A file above 64 MB goes up in parts first (#862,
// lib/chunked-upload-client.ts, loaded only then): proxies refuse large
// bodies (Cloudflare: 100 MB). The answer is the id of the upload kept for
// the import, which /api/import/source and /api/import/zip take as
// "upload" instead of the file.
async function sendInParts(file: File, fields: Record<string, string>, onProgress: (share: number) => void) {
  const { uploadInParts } = await import("@/lib/chunked-upload-client");
  const sent = uploading();
  try {
    const response = await uploadInParts(file, { purpose: "import", fields, onProgress: ({ loaded, total }) => onProgress(total ? loaded / total : 0), onStatus: (status) => endedSession("/api/uploads", status) });
    const data = (await response.json().catch(() => null)) as { upload?: string } | null;
    if (!response.ok || !data?.upload) throw refusal(response.status, data);
    return data.upload;
  } finally {
    sent();
  }
}

// POST /api/import/source with the file as the raw body (#76).
export async function sendImport(query: URLSearchParams, body: File | null, onProgress: (share: number) => void): Promise<unknown> {
  // Imports need the server (#333): offline the calm note instead.
  if (deviceOffline()) throw new OfflineNotice();
  if (body && needsParts(body.size)) {
    const upload = await sendInParts(body, { workspaceId: query.get("workspaceId") || "", spaceId: query.get("spaceId") || "", target: "source" }, (share) => onProgress(Math.min(share, 0.999)));
    query = new URLSearchParams(query);
    query.set("upload", upload);
    body = null;
  }
  return new Promise<unknown>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api/import/source?${query}`);
    request.setRequestHeader("Content-Type", "application/octet-stream");
    request.responseType = "json";
    request.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    request.upload.onload = () => onProgress(1);
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) resolve(request.response);
      else reject(refusal(request.status, request.response));
    };
    // A file that cannot be read (#799) fails like a lost connection.
    request.onerror = () => void explainFailure(new Error("network"), body).then(reject);
    // Until the file is sent, leaving the page asks first (components/import-state.ts).
    if (body) {
      const sent = uploading();
      request.upload.addEventListener("loadend", sent);
      request.addEventListener("loadend", sent);
    }
    request.send(body);
  });
}

// Asks for a background import's state until it is done (#163). While the
// server writes a large import it may not answer for a while: a gateway
// error of the reverse proxy, a busy server or a lost connection only means
// asking again later, for up to half an hour without an answer. Giving up
// at the first of them (#1819) said "failed" while the import went on.
const PATIENCE_MS = 30 * 60_000;
// Where an import is (#594): preparing, making or saving page `done` of
// `total`, or saving that file.
export type JobStep = { phase: "prepare" | "create" | "write" | "files"; done: number; total: number };
// `cancellable`: it still only reads; `cancelling`: somebody asked for that.
export type JobState = { cancellable?: boolean; cancelling?: boolean };
const askAgain = (status: number) => status >= 500 || status === 408 || status === 429;
export async function waitForJob(job: string, onProgress: (share: number | null, step?: JobStep, state?: JobState) => void, stopped: () => boolean = () => false) {
  let failures = 0,
    lastAnswer = Date.now();
  // Soon at first, so a small import is not held up; then every second.
  for (let asked = 0; ; asked++) {
    await new Promise((resolve) => setTimeout(resolve, failures ? Math.min(10_000, 1000 * 2 ** failures) : Math.min(1000, 250 * 2 ** asked)));
    if (stopped()) return null;
    let response: Response | null = null;
    let data: ({ status?: string; progress?: number | null; step?: JobStep; result?: unknown; error?: string; code?: number } & JobState) | null = null;
    try {
      response = await fetch(`/api/import/source/job?id=${encodeURIComponent(job)}`, { cache: "no-store" });
      data = await response.json().catch(() => null);
    } catch {
      /* no connection right now */
    }
    // Also a page of the proxy's instead of the state.
    if (!response || askAgain(response.status) || (response.ok && !data?.status)) {
      if (Date.now() - lastAnswer > PATIENCE_MS) throw new Error("network");
      failures = Math.min(failures + 1, 4);
      continue;
    }
    failures = 0;
    lastAnswer = Date.now();
    if (!response.ok) throw refusal(response.status, data);
    if (data?.status === "done") return data.result;
    if (data?.status === "failed" && data.code === 499) throw new ImportCancelled(serverMessage(data.error));
    if (data?.status === "failed") throw Object.assign(new Error(serverMessage(data.error) || String(data.code || 500)), { code: data.code || 500 });
    onProgress(typeof data?.progress === "number" ? data.progress : null, data?.step, { cancellable: data?.cancellable, cancelling: data?.cancelling });
  }
}

export async function cancelImport(job: string) {
  const response = await fetch("/api/import/source/job", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: job, action: "cancel" }) });
  const data = (await response.json().catch(() => null)) as { cancelled?: boolean } | null;
  if (!response.ok) throw refusal(response.status, data);
  return !!data?.cancelled;
}

export type ImportProgress = { phase: "upload" | "work"; share: number | null };
// `report`: the import report's page (lib/importers/report.ts).
export type ImportOutcome = ImportedCounts & { rootIds: string[]; pages: number; rows: number; files: number; report?: { pageId: string; total: number } };

// The import of a file from another tool (lib/importers) as a background
// job: upload, then the server's work.
export async function importSourceFile(
  input: { workspaceId: string; spaceId: string; source: string; file: File },
  onProgress: (progress: ImportProgress) => void,
): Promise<ImportOutcome> {
  const query = new URLSearchParams({ workspaceId: input.workspaceId, spaceId: input.spaceId, source: input.source, mode: "pages", name: input.file.name, background: "1" });
  onProgress({ phase: "upload", share: 0 });
  const { job } = (await sendImport(query, input.file, (share) => onProgress(share >= 1 ? { phase: "work", share: null } : { phase: "upload", share }))) as { job: string };
  onProgress({ phase: "work", share: null });
  const result = (await waitForJob(job, (share) => onProgress({ phase: "work", share }))) as {
    rootIds?: string[];
    pages?: number;
    folders?: number;
    whiteboards?: number;
    databases?: number;
    notebooks?: number;
    rows?: number;
    files?: number;
  };
  const { folders, whiteboards, databases, notebooks } = result;
  return { rootIds: result.rootIds || [], pages: result.pages || 0, folders, whiteboards, databases, notebooks, rows: result.rows || 0, files: result.files || 0 };
}

// A Markdown, CSV or Notion export as a ZIP (POST /api/import/zip): the
// upload with its progress, then the id of the background job. Sent again
// after a lost connection, always with the same Idempotency-Key: the import
// starts once.
export async function startZipImport(input: { workspaceId: string; spaceId: string; file: File }, onProgress: (progress: ImportProgress) => void): Promise<string> {
  if (deviceOffline()) throw new OfflineNotice();
  const body = new FormData();
  body.set("workspaceId", input.workspaceId);
  body.set("spaceId", input.spaceId);
  body.set("background", "1");
  onProgress({ phase: "upload", share: 0 });
  if (needsParts(input.file.size)) {
    const staged = await sendInParts(input.file, { workspaceId: input.workspaceId, spaceId: input.spaceId, target: "zip" }, (share) =>
      onProgress({ phase: "upload", share: Math.min(share, 0.999) }),
    );
    body.set("upload", staged);
    body.set("name", input.file.name);
  } else body.set("file", input.file);
  const headers = idempotencyHeaders();
  const attempt = () =>
    new Promise<Response>((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("POST", "/api/import/zip");
      for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
      request.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded >= e.total ? { phase: "work", share: null } : { phase: "upload", share: e.loaded / e.total });
      request.upload.onload = () => onProgress({ phase: "work", share: null });
      request.onload = () => resolve(new Response(request.responseText || null, { status: request.status }));
      // A file that cannot be read (#799) fails like a lost connection.
      request.onerror = () => void explainFailure(new TypeError("network"), input.file).then(reject);
      const sent = uploading();
      request.upload.addEventListener("loadend", sent);
      request.addEventListener("loadend", sent);
      request.send(body);
    });
  const response = await sendAgain(attempt, { again: (status) => status === 502 || status === 503 || status === 504 }).catch((error) => {
    throw error instanceof TypeError ? new Error("network") : error;
  });
  const data = (await response.json().catch(() => null)) as { job?: string } | null;
  if (!response.ok || !data?.job) throw refusal(response.status, data);
  return data.job;
}
// Its result. The server's "pages" are all that were made; told apart here.
export function zipOutcome(value: unknown): ImportOutcome {
  const data = (value ?? {}) as Partial<ImportOutcome>;
  return {
    rootIds: data.rootIds || [],
    pages: (data.pages || 0) - (data.folders || 0) - (data.databases || 0) - (data.whiteboards || 0),
    folders: data.folders,
    databases: data.databases,
    whiteboards: data.whiteboards,
    rows: data.rows || 0,
    files: data.files || 0,
    ...(data.report ? { report: data.report } : {}),
  };
}
export async function importZipFile(input: { workspaceId: string; spaceId: string; file: File }, onProgress: (progress: ImportProgress) => void): Promise<ImportOutcome> {
  const job = await startZipImport(input, onProgress);
  return zipOutcome(await waitForJob(job, (share) => onProgress({ phase: "work", share })));
}
