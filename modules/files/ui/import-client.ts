// The browser's side of the imports (the import assistant,
// modules/import-export/ui/import-wizard.tsx, and the introduction's "Woher kommst du?",
// modules/onboarding/ui/onboarding-import.tsx): sending a file with upload progress and
// waiting for a background import (#163). The work itself is the server's
// (modules/import-export/importers, modules/import-export/zip-import.ts).
import { z } from "zod";
import { serverMessage } from "@/modules/i18n/server-message";
import { importRefusal } from "@/modules/files/import-limit";
import { deviceOffline, OfflineNotice } from "@/modules/ui/ui/ui";
import { uploading } from "./import-state";
import { needsParts } from "@/modules/ui/upload-progress";
import { explainFailure } from "@/modules/ui/unreadable-file";

export { importErrorText, importLimitLine, importLimitOf, importTooLargeText, ImportRefused, type ImportLimit } from "@/modules/files/import-limit";
type SourceResult = Partial<ImportOutcome> & { folders?: number; whiteboards?: number; databases?: number; notebooks?: number; wrapper?: string };
type SourceReply = SourceResult & { job?: string; ok?: boolean; upload?: string };
type JobReply = { error?: string } & (
  | { status: "running"; progress?: number | null; step?: JobStep }
  | { status: "done"; result: SourceResult }
  | { status: "failed"; code?: number }
);
const refusal = (status: number, data: { error?: string } | null) => importRefusal(status, data, serverMessage);

// Warnings carry a count ("… (3×)"); the text before it is translated.
export const warningText = (warning: string) => {
  const counted = /^(.*) \((\d+)×\)$/.exec(warning);
  return counted ? `${serverMessage(counted[1])} (${counted[2]}×)` : serverMessage(warning);
};

// A file above 64 MB goes up in parts first (#862,
// modules/ui/chunked-upload-client.ts, loaded only then): proxies refuse large
// bodies (Cloudflare: 100 MB). The answer is the id of the upload kept for
// the import, which /api/import/source and /api/import/zip take as
// "upload" instead of the file.
async function sendInParts(file: File, fields: Record<string, string>, onProgress: (share: number) => void) {
  const { uploadInParts } = await import("@/modules/ui/chunked-upload-client");
  const sent = uploading();
  try {
    const response = await uploadInParts(file, { purpose: "import", fields, onProgress: ({ loaded, total }) => onProgress(total ? loaded / total : 0) });
    let data: { upload?: string; error?: string } | null;
    try {
      data = await response.json();
    } catch {
      throw refusal(response.status, null);
    }
    if (!response.ok || !data?.upload) throw refusal(response.status, data);
    return data.upload;
  } finally {
    sent();
  }
}

// POST /api/import/source with the file as the raw body (#76).
export async function sendImport(query: URLSearchParams, body: File | null, onProgress: (share: number) => void): Promise<SourceReply> {
  // Imports need the server (#333): offline the calm note instead.
  if (deviceOffline()) throw new OfflineNotice();
  if (body && needsParts(body.size)) {
    const upload = await sendInParts(body, { workspaceId: query.get("workspaceId") || "", spaceId: query.get("spaceId") || "", target: "source" }, (share) => onProgress(Math.min(share, 0.999)));
    query = new URLSearchParams(query);
    query.set("upload", upload);
    body = null;
  }
  return new Promise<SourceReply>((resolve, reject) => {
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
    request.onerror = () => explainFailure(new Error("network"), body).then(reject, reject);
    // Until the file is sent, leaving the page asks first (modules/files/ui/import-state.ts).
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
// error of the reverse proxy (502–504) or a lost connection only means
// asking again later, for up to half an hour without an answer.
const PATIENCE_MS = 30 * 60_000;
// Where an import is (#594): preparing, making or saving page `done` of `total`.
export type JobStep = { phase: "prepare" | "create" | "write"; done: number; total: number };
export async function waitForJob(job: string, onProgress: (share: number | null, step?: JobStep) => void) {
  let failures = 0,
    lastAnswer = Date.now();
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(10_000, 1000 * 2 ** failures)));
    let response: Response | null = null;
    try {
      response = await fetch(`/api/import/source/job?id=${encodeURIComponent(job)}`, { cache: "no-store" });
    } catch {
      /* no connection right now */
    }
    if (!response || (response.status >= 502 && response.status <= 504)) {
      if (Date.now() - lastAnswer > PATIENCE_MS) throw new Error("network");
      failures = Math.min(failures + 1, 4);
      continue;
    }
    failures = 0;
    lastAnswer = Date.now();
    let data: JobReply | null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) throw refusal(response.status, data);
    if (data?.status === "done") return data.result;
    if (data?.status === "failed") throw new Error(serverMessage(data.error) || String(data.code || 500));
    const share = data?.progress;
    onProgress(share != null && (z.util.getParsedType(share) === "number" || Number.isNaN(share)) ? share : null, data?.step);
  }
}

export type ImportProgress = { phase: "upload" | "work"; share: number | null };
// `report`: the import report's page (modules/import-export/importers/report.ts).
export type ImportOutcome = { rootIds: string[]; pages: number; rows: number; files: number; report?: { pageId: string; total: number } };

// The import of a file from another tool (modules/import-export/importers) as a background
// job: upload, then the server's work.
export async function importSourceFile(
  input: { workspaceId: string; spaceId: string; source: string; file: File },
  onProgress: (progress: ImportProgress) => void,
): Promise<ImportOutcome> {
  const query = new URLSearchParams({ workspaceId: input.workspaceId, spaceId: input.spaceId, source: input.source, mode: "pages", name: input.file.name, background: "1" });
  onProgress({ phase: "upload", share: 0 });
  const { job } = await sendImport(query, input.file, (share) => onProgress(share >= 1 ? { phase: "work", share: null } : { phase: "upload", share }));
  onProgress({ phase: "work", share: null });
  const result = await waitForJob(String(job), (share) => onProgress({ phase: "work", share }));
  const extra = (result.whiteboards || 0) + (result.databases || 0) + (result.notebooks || 0) + (result.wrapper ? 1 : 0);
  return { rootIds: result.rootIds || [], pages: (result.pages || 0) + (result.folders || 0) + extra, rows: result.rows || 0, files: result.files || 0 };
}

// A Markdown, CSV or Notion export as a ZIP (POST /api/import/zip): the
// upload shows its progress, the work answers at the end.
export async function importZipFile(input: { workspaceId: string; spaceId: string; file: File }, onProgress: (progress: ImportProgress) => void) {
  let staged: string | null = null;
  if (needsParts(input.file.size)) {
    onProgress({ phase: "upload", share: 0 });
    staged = await sendInParts(input.file, { workspaceId: input.workspaceId, spaceId: input.spaceId, target: "zip" }, (share) =>
      onProgress({ phase: "upload", share: Math.min(share, 0.999) }),
    );
  }
  return await new Promise<ImportOutcome>((resolve, reject) => {
    const body = new FormData();
    body.set("workspaceId", input.workspaceId);
    body.set("spaceId", input.spaceId);
    if (staged) {
      body.set("upload", staged);
      body.set("name", input.file.name);
    } else body.set("file", input.file);
    const request = new XMLHttpRequest();
    request.open("POST", "/api/import/zip");
    request.responseType = "json";
    onProgress({ phase: "upload", share: 0 });
    request.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded >= e.total ? { phase: "work", share: null } : { phase: "upload", share: e.loaded / e.total });
    request.upload.onload = () => onProgress({ phase: "work", share: null });
    request.onload = () => {
      const data: (Partial<ImportOutcome> & { error?: string }) | null = request.response;
      if (request.status >= 200 && request.status < 300)
        resolve({ rootIds: data?.rootIds || [], pages: data?.pages || 0, rows: data?.rows || 0, files: data?.files || 0, ...(!!data?.report && { report: data.report }) });
      else reject(refusal(request.status, data));
    };
    request.onerror = () => reject(new Error("network"));
    const sent = uploading();
    request.upload.addEventListener("loadend", sent);
    request.addEventListener("loadend", sent);
    request.send(body);
  });
}
