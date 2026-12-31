// The guest page's requests (components/scheduling/guest-meeting.tsx), and
// what a failed one says about the guest.

// `own`: Flowplan itself answered (its errors are JSON), not a proxy in
// front of it while the server restarts.
export class GuestAnswerError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly own: boolean,
  ) {
    super(message);
  }
}

export async function ask<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new GuestAnswerError(data.error || `HTTP ${r.status}`, r.status, typeof data.error === "string");
  return data;
}

// The page asks every few seconds whether the guest is in: only the server's
// own "no" sends them away. No network, a proxy's error page or too many
// requests say nothing about them – the page goes on asking (null).
export function sentAway(e: unknown): "refused" | "ended" | null {
  if (!(e instanceof GuestAnswerError) || !e.own) return null;
  return e.status === 404 ? "ended" : e.status === 403 ? "refused" : null;
}
