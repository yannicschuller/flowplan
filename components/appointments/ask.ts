// Requests of the booking pages (#1655): no session, errors as sentences.
export class AskError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function ask<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/book/${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new AskError(data.error || `HTTP ${r.status}`, r.status);
  return data;
}
