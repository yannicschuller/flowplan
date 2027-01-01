// fetch() for the browser with a sentence where the browser has only its
// own English one ("Failed to fetch", "Load failed"): offline, or the
// server not answering (#733). Free of React and of the app's bundle, so the
// pages outside the app (sign-in, forms, booking, links) use it as well.
import type { Translate } from "./error-kinds";
import { progressFetch, type Watch } from "./progress-fetch";
import { rememberError } from "./remembered-errors";
import { serverMessage } from "./server-message";

export const unreachableText = (t: Translate) =>
  typeof navigator !== "undefined" && navigator.onLine === false
    ? t("Du bist offline. Prüfe die Verbindung und versuch es noch einmal.", "You are offline. Check the connection and try again.")
    : t("Der Server ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.", "The server cannot be reached right now. Please try again in a moment.");

// Stays a TypeError: that is how a request without an answer is told apart
// (the offline queue, lib/error-kinds.ts). A cancelled one stays as it is.
export async function serverFetch(t: Translate, url: string, init?: RequestInit): Promise<Response> {
  return await reached(t, () => fetch(url, init));
}
// The same for a form with files: how much of it is on its way.
export async function serverUpload(t: Translate, url: string, body: FormData, watch?: Watch): Promise<Response> {
  return await reached(t, () => progressFetch(url, { method: "POST", body, signal: watch?.signal }, watch?.onProgress ?? (() => {})));
}
async function reached(t: Translate, ask: () => Promise<Response>) {
  try {
    return await ask();
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    const text = unreachableText(t);
    rememberError(text, 0, true);
    throw new TypeError(text, { cause: error });
  }
}

// The answer's JSON; throws the server's message on a refusal (with its
// status), and a readable one when something else answered (a proxy's page).
export async function readServerJson<T extends object>(t: Translate, response: Response): Promise<T> {
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (response.ok && data) return data;
  const status = response.ok ? 502 : response.status;
  const message =
    serverMessage(data?.error) ||
    (status >= 500
      ? t(`Fehler auf dem Server (${status}). Versuch es gleich noch einmal.`, `Server error (${status}). Try again in a moment.`)
      : response.statusText || t(`Anfrage abgelehnt (${status}).`, `Request refused (${status}).`));
  throw Object.assign(new Error(message), { status, data });
}

export const serverJson = async <T extends object>(t: Translate, url: string, init?: RequestInit) => readServerJson<T>(t, await serverFetch(t, url, init));
// A page of its own link (a booking, an invitation): asks, or posts `body`.
export const serverAsk = <T extends object>(t: Translate, url: string, body?: unknown) => serverJson<T>(t, url, body ? jsonPost(body) : { cache: "no-store" });
export const jsonPost = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
