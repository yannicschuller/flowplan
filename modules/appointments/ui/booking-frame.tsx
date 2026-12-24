// The card every booking page is (#1655). `embed`: shown in a frame on
// another website (#1657) – no margins of its own, and no background where
// the website wants its own to be seen.
import type { ReactNode } from "react";
import type { EmbedLook } from "@/modules/appointments/embed";
import { bookingCard, bookingPage } from "@/modules/scheduling/ui/meet-page";
import "@/modules/scheduling/ui/scheduling.css";
import "@/modules/ui/ui/option-colors.css";
import "@/modules/appointments/ui/appointments.css";

export function BookingFrame({ children, footer, wide = false, embed = null }: { children: ReactNode; footer?: ReactNode; wide?: boolean; embed?: EmbedLook | null }) {
  return (
    <div className={`meet-public booking-public${embed ? " booking-embed" : ""}${embed?.clear ? " booking-embed-clear" : ""} ${bookingPage(!!embed, !!embed?.clear)}`}>
      <main className={`meet-card booking-card${wide ? " booking-wide" : ""} ${bookingCard(!!embed, wide)}`}>{children}</main>
      {footer}
    </div>
  );
}
