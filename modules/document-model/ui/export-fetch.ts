"use client";
// Asking the server for an export (app/api/export/*) once what is typed is
// saved, and what a refusal says to the person.
import { z } from "zod";
import { tr } from "@/modules/i18n/locale-tag";
import { serverMessage } from "@/modules/i18n/server-message";
import { flushOpenDocuments } from "@/modules/document-model/document-flush";
import { informative } from "@/modules/shared/error-kinds";
import { ApiError } from "@/modules/ui/ui/ui";

export function refusalMessage(detail: string, fallback = tr("Das hat nicht geklappt.", "That did not work."), ...secrets: string[]) {
  if (!informative(detail) || /:\/\/[^\s)]|\/api\/|[\r\n]/i.test(detail) || secrets.some((s) => s.trim() && detail.includes(s.trim()))) return fallback;
  return serverMessage(detail);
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

export async function fetchExport(url: string, init: RequestInit = {}) {
  await flushOpenDocuments();
  const response = await fetch(url, { credentials: "same-origin", ...init });
  await checkResponse(response, tr("Export fehlgeschlagen.", "Export failed."));
  return response;
}
