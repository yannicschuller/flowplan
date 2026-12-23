// The card every booking page is (#1655).
import type { ReactNode } from "react";
import "@/app/scheduling.css";
import "@/app/option-colors.css";
import "@/app/appointments.css";

export function BookingFrame({ children, footer, wide = false }: { children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  return (
    <div className="meet-public booking-public">
      <main className={`meet-card booking-card${wide ? " booking-wide" : ""}`}>{children}</main>
      {footer}
    </div>
  );
}
