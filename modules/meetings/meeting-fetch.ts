// The meeting routes' JSON from the browser (/api/meetings/…, #199): the
// block, the recorder and the settings panel. A refusal throws with the
// server's message (in the interface language), its status and code
// (the block reads code "copy").
import { serverMessage } from "@/modules/i18n/server-message";

export async function call<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(serverMessage(String(data?.error || "Die Anfrage ist fehlgeschlagen."))) as Error & { status?: number; code?: string };
    error.status = response.status;
    error.code = data?.code;
    throw error;
  }
  return data as T;
}
export const postJson = <T>(url: string, body: object, signal?: AbortSignal) => call<T>(url, { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
export const getJson = <T>(url: string, signal?: AbortSignal) => call<T>(url, { cache: "no-store", signal });
