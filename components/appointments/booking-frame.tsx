// The card every booking page is (#1655). `embed`: shown in a frame on
// another website (#1657) – no margins of its own, and no background where
// the website wants its own to be seen.
import type { ReactNode } from "react";
import type { EmbedLook } from "@/lib/appointments/embed";
import "@/app/scheduling.css";
import "@/app/option-colors.css";
import "@/app/appointments.css";

export function BookingFrame({ children, footer, wide = false, embed = null }: { children: ReactNode; footer?: ReactNode; wide?: boolean; embed?: EmbedLook | null }) {
  return (
    <div className={`meet-public booking-public${embed ? " booking-embed" : ""}${embed?.clear ? " booking-embed-clear" : ""}`}>
      <main className={`meet-card booking-card${wide ? " booking-wide" : ""}`}>{children}</main>
      {footer}
    </div>
  );
}
