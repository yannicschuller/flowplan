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

// The booking pages (modules/appointments/ui/booking-frame.tsx) in the same card:
// the operator's links below it, `wide` for the calendar beside its times.
// `embed`: in a frame on another website, which brings the margins and with
// `clear` the background.
export const bookingPage = (embed: boolean, clear: boolean) =>
  cn(MEET_PUBLIC, "flex-col items-center justify-start", embed && "min-h-0 bg-background p-0", clear && "bg-transparent at-sheet:bg-transparent");
export const bookingCard = (embed: boolean, wide: boolean) =>
  cn(
    MEET_CARD,
    "at-sheet:min-h-0 max-[43.8125rem]:shrink-0 max-[43.8125rem]:grow",
    "[&_h1]:m-0 [&_h1]:text-[1.625rem] [&_h1]:leading-[1.2] [&_h1]:wrap-anywhere at-sheet:[&_h1]:text-[1.375rem]",
    (wide || embed) && "w-[min(47.5rem,100%)]",
    embed && "rounded-none border-0 bg-transparent shadow-off",
  );
