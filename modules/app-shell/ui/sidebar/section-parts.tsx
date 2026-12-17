// What the sections that load their own entries (recent pages, upcoming
// meetings, a database view) share: the heading as the favourites draw it
// in a tab, the line shown without entries, and "N more".
import type { ReactNode } from "react";

export function SectionHeading({ label }: { label: string }) {
  return (
    <div className="nav-section-title">
      <h2 className="space-toggle chat-nav-tab-title">
        <span className="space-name">{label}</span>
      </h2>
    </div>
  );
}

export function SectionFrame({ label, kind, children }: { label: string; kind: string; children: ReactNode }) {
  return (
    <section className={`nav-section sidebar-${kind}-section`} aria-label={label}>
      <SectionHeading label={label} />
      <div className="space-tree">{children}</div>
    </section>
  );
}

export function SectionEmpty({ children }: { children: ReactNode }) {
  return <p className="sidebar-empty pl-fixed-25 m-[theme(--spacing-fixed-2)_0_theme(--spacing-fixed-6)] text-sm text-muted-foreground">{children}</p>;
}

export function SectionMore({ count, label, onClick }: { count: number; label: string; onClick: () => void }) {
  return count > 0 ? (
    <button type="button" className="favorite-nav flex justify-start sidebar-more-rows" onClick={onClick}>
      <span>{label}</span>
    </button>
  ) : null;
}
