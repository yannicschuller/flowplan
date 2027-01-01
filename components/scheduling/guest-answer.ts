// The guest page's requests (components/scheduling/guest-meeting.tsx), and
// what a failed one says about the guest.
import { tr } from "@/lib/locale-tag";
import { serverAsk } from "@/lib/server-fetch";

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

export async function ask<T extends object>(url: string, body?: unknown): Promise<T> {
  try {
    return await serverAsk<T>(tr, url, body);
  } catch (e) {
    const { status, data, message } = e as Error & { status?: number; data?: { error?: unknown } | null };
    if (status === undefined) throw e;
    throw new GuestAnswerError(message, status, typeof data?.error === "string");
  }
}

// The page asks every few seconds whether the guest is in: only the server's
// own "no" sends them away. No network, a proxy's error page or too many
// requests say nothing about them – the page goes on asking (null).
export function sentAway(e: unknown): "refused" | "ended" | null {
  if (!(e instanceof GuestAnswerError) || !e.own) return null;
  return e.status === 404 ? "ended" : e.status === 403 ? "refused" : null;
}
