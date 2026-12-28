import { z } from "zod";
import { tr } from "@/modules/i18n/locale-tag";
import { serverMessage } from "@/modules/i18n/server-message";
import { informative } from "@/modules/shared/error-kinds";
import { ApiError, OfflineNotice, reportError } from "@/modules/ui/ui/ui";
import { UnreadableFile } from "@/modules/ui/unreadable-file";
import { ImportRefused, importErrorText, type ImportLimit } from "@/modules/files/import-limit";
import { ImportBusy, ImportCancelled, refusal } from "@/modules/files/ui/import-client";

export function actionMessage(cause: unknown, fallback = tr("Das hat nicht geklappt.", "That did not work."), ...secrets: string[]) {
  if (cause instanceof OfflineNotice || cause instanceof UnreadableFile) return cause.message;
  if (cause instanceof ImportRefused) return importErrorText(tr, cause, null);
  if (!(cause instanceof ApiError) || cause.status < 400 || cause.status >= 500 || cause.transient) return fallback;
  return refusalMessage(cause.message, fallback, ...secrets);
}

export function refusalMessage(detail: string, fallback = tr("Das hat nicht geklappt.", "That did not work."), ...secrets: string[]) {
  if (!informative(detail) || /:\/\/[^\s)]|\/api\/|[\r\n]/i.test(detail) || secrets.some((s) => s.trim() && detail.includes(s.trim()))) return fallback;
  return serverMessage(detail);
}

export function reportActionError(cause: unknown) {
  reportError(actionMessage(cause));
}

export async function checkResponse(response: Response, fallback = "") {
  if (response.ok) return;
  let data;
  try {
    data = await response.json();
  } catch {
    throw new ApiError(fallback, response.status);
  }
  const detail = z.string().safeParse(data?.error).data;
  throw new ApiError(detail && response.status < 500 ? refusalMessage(detail, fallback) : fallback, response.status);
}

export async function importResponse(response: Response) {
  try {
    await checkResponse(response);
  } catch (cause) {
    if (cause instanceof ApiError && !cause.message) throw new ImportRefused(cause.status);
    throw cause;
  }
  const result = await response.json();
  if (!z.looseObject({}).safeParse(result).success) throw new Error();
  return result;
}

// Refused because another import still runs (#1819): that one is the error.
export async function throwIfBusy(response: Response) {
  if (response.status !== 409) return;
  let body;
  try {
    body = await response.clone().json();
  } catch {
    return;
  }
  const refused = refusal(409, body);
  if (refused instanceof ImportBusy) throw refused;
}

class ClientRefusal extends Error {}

export function importClientFailure(cause: unknown): never {
  if (cause instanceof Error && cause.constructor === Error && cause.message !== "network") throw new ClientRefusal(cause.message);
  throw cause;
}

export function importMessage(cause: unknown, limit: ImportLimit | null, ...secrets: string[]) {
  if (cause instanceof ImportRefused || (cause instanceof Error && cause.message === "network")) return importErrorText(tr, cause, limit);
  const fallback = tr("Import fehlgeschlagen.", "Import failed.");
  if (cause instanceof ClientRefusal || cause instanceof ImportBusy || cause instanceof ImportCancelled) return refusalMessage(cause.message, fallback, ...secrets);
  return actionMessage(cause, fallback, ...secrets);
}
