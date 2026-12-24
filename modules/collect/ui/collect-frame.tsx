// The card of the upload page for people without an account (#1661).
import type { ReactNode } from "react";

export function CollectFrame({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center bg-background px-4 py-12 text-foreground at-sheet:p-0">
      <main className="collect-card flex w-[min(35rem,100%)] min-w-0 flex-col gap-6 rounded-[0.75rem] border border-border p-8 at-sheet:w-full at-sheet:grow at-sheet:rounded-none at-sheet:border-0 at-sheet:px-4 at-sheet:pt-[calc(1.25rem+var(--safe-top,0rem))] at-sheet:pb-[calc(1.5rem+var(--safe-bottom,0rem))]">
        {children}
      </main>
      {footer}
    </div>
  );
}
