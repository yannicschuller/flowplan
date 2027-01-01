// The guest page's requests (components/scheduling/guest-meeting.tsx), and
// what a failed one says about the guest.
import { tr } from "@/lib/locale-tag";
import { serverAsk } from "@/lib/server-fetch";

export const ask = <T extends object>(url: string, body?: unknown) => serverAsk<T>(tr, url, body);

// The page asks every few seconds whether the guest is in: only the server's
// own "no" (its errors are JSON) sends them away. No network, a proxy's error
// page while the server restarts or too many requests say nothing about
// them – the page goes on asking (null).
export function sentAway(e: unknown): "refused" | "ended" | null {
  const { status, data } = (e ?? {}) as { status?: number; data?: { error?: unknown } | null };
  if (typeof data?.error !== "string") return null;
  return status === 404 ? "ended" : status === 403 ? "refused" : null;
}
