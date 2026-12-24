// The card of the upload page for people without an account (#1661).
import type { ReactNode } from "react";
import "@/modules/collect/ui/collect.css";

export function CollectFrame({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="collect-page">
      <main className="collect-card">{children}</main>
      {footer}
    </div>
  );
}
