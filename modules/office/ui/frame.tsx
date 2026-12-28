"use client";
// What the screen of the office editors and the editors in it show alike: a
// note over the file, the wait for it, and that it does not open.
import { WarningCircle } from "@phosphor-icons/react";
import type { ReactNode } from "react";

// `warn`: something is lost or stops. Entries behind the text stay beside it
// while there is room.
export function Note({ warn, role, icon, children, actions }: { warn?: boolean; role?: "alert" | "note"; icon?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <div
      className={
        warn
          ? "office-note flex flex-none flex-wrap items-center gap-2 border-b border-waiting-edge bg-warn-soft px-4 py-2 text-md text-foreground [&>svg]:flex-none"
          : "office-note flex flex-none flex-wrap items-center gap-2 border-b border-border bg-surface px-4 py-2 text-md [&>svg]:flex-none"
      }
      role={role}
    >
      {warn ? <WarningCircle size={18} aria-hidden /> : icon}
      <span className="flex-[1_1_15rem]">{children}</span>
      {actions}
    </div>
  );
}

export function Loading({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-2 flex flex-col items-center justify-center gap-3 bg-background p-6 text-center text-secondary-text" role="status">
      <span className="office-loading-bar" aria-hidden />
      <span>{children}</span>
    </div>
  );
}

export function Failed({ children, actions }: { children: ReactNode; actions: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-background p-6 text-center text-secondary-text" role="alert">
      <WarningCircle size={24} aria-hidden />
      <p className="m-0 max-w-105">{children}</p>
      <div className="flex flex-wrap justify-center gap-2">{actions}</div>
    </div>
  );
}
