// The pages without an account (#953): the invitation's answer
// (invitation-answer.tsx) and the guest link (guest-meeting.tsx). A card on
// the app's surface, centred; on phones the card is the page.
import { cn } from "@/modules/ui/cn";

// A request of these pages to /api/meet: GET without a body, POST with one.
// A refusal throws the server's message with its HTTP status.
export async function ask<T>(url: string, body?: { t: string; name?: string; response?: string; votes?: Record<string, string> }, signal?: AbortSignal): Promise<T> {
  const init: RequestInit = body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" };
  if (signal) init.signal = signal;
  const r = await fetch(url, init);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || `HTTP ${r.status}`), { status: r.status });
  return data;
}

export const MEET_PUBLIC = cn("flex min-h-dvh items-start justify-center bg-surface px-4 py-12 text-foreground at-sheet:bg-background at-sheet:p-0");
export const MEET_CARD = cn(
  "flex w-[min(35rem,100%)] min-w-0 flex-col gap-5 rounded-[1rem] border border-border bg-background p-7 shadow-raised",
  "at-sheet:min-h-dvh at-sheet:w-full at-sheet:gap-4 at-sheet:rounded-none at-sheet:[border:0] at-sheet:px-4 at-sheet:pt-[calc(1.25rem+var(--safe-top,0rem))] at-sheet:pb-[calc(1.5rem+var(--safe-bottom,0rem))] at-sheet:shadow-off",
);
export const MEET_TITLE = cn("m-0 text-[1.625rem] leading-[1.2] wrap-anywhere at-sheet:text-[1.375rem]");
