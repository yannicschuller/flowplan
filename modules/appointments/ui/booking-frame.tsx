// The card every booking page is (#1655). `embed`: shown in a frame on
// another website (#1657) – no margins of its own, and no background where
// the website wants its own to be seen.
import type { ReactNode } from "react";
import type { EmbedLook } from "@/modules/appointments/embed";
import { bookingCard, bookingPage } from "./styles";

export function BookingFrame({ children, footer, wide = false, embed = null }: { children: ReactNode; footer?: ReactNode; wide?: boolean; embed?: EmbedLook | null }) {
  return (
    <div className={bookingPage(!!embed, !!embed?.clear)}>
      <main className={bookingCard(!!embed, wide)}>{children}</main>
      {footer}
    </div>
  );
}
