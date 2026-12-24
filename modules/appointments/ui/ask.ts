// Requests of the booking pages (#1655): no session, errors as sentences.
import type { z } from "zod";

export class AskError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function ask<T>(path: string, body?: z.core.$loose["in"], signal?: AbortSignal): Promise<T> {
  const init: RequestInit = body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" };
  if (signal) init.signal = signal;
  const r = await fetch(`/api/book/${path}`, init);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new AskError(data.error || `HTTP ${r.status}`, r.status);
  return data;
}
