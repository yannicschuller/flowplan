// The meeting routes' JSON from the browser (/api/meetings/…, #199): the
// block, the recorder and the settings panel. A refusal throws with the
// server's message (in the interface language), its status and code
// (the block reads code "copy").
import type { z } from "zod";
import { serverMessage } from "@/modules/i18n/server-message";

export async function call<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(serverMessage(String(data?.error || "Die Anfrage ist fehlgeschlagen.")));
    throw Object.assign(error, { status: response.status, code: data?.code });
  }
  return data;
}
export const postJson = <T>(url: string, body: Record<string, z.core.util.JSONType | undefined>, signal?: AbortSignal) => call<T>(url, { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
export const getJson = <T>(url: string, signal?: AbortSignal) => call<T>(url, { cache: "no-store", signal });
