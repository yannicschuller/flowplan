"use client";
// Once the appointment is firm (#1667): the member's own words with links,
// or the way to an address of theirs. The address comes from the type's
// settings through the server's answer, never from this page's address, and
// takes nothing along: no query, no referrer. From a frame on another website
// (#1657) the whole tab goes on, not the frame: the address may not be
// framed there, and a page of one's own does not belong inside itself.
import { useEffect } from "react";
import { onwardUrl, textParts } from "@/modules/appointments/links";
import type { AfterBooking as After } from "@/modules/appointments/shared";
import { useT } from "@/modules/i18n/ui/i18n";

const PAUSE_MS = 4000;
function goOn(url: string) {
  try {
    // Browsers allow it after a click in the frame; else the link is there.
    (window.top ?? window).location.href = url;
  } catch {}
}
export function AfterBooking({ after }: { after: After }) {
  const t = useT();
  const url = after && "url" in after ? onwardUrl(after.url) : null;
  useEffect(() => {
    if (!url) return;
    // Time to read that it worked first.
    const timer = window.setTimeout(() => goOn(url), PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [url]);
  if (url) {
    const host = new URL(url).hostname;
    return (
      <p role="status">
        {t("Gleich geht es weiter zu", "Next you go on to")}{" "}
        <a href={url} target="_top" rel="noreferrer nofollow" referrerPolicy="no-referrer">
          {host}
        </a>
      </p>
    );
  }
  return after && "text" in after ? <OwnText text={after.text} /> : null;
}
function OwnText({ text }: { text: string }) {
  return (
    <p className="booking-text">
      {textParts(text).map((p, i) =>
        typeof p === "string" ? (
          p
        ) : (
          <a key={i} href={p.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">
            {p.label}
          </a>
        ),
      )}
    </p>
  );
}
