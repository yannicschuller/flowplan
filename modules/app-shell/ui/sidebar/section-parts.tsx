// What the sections that load their own entries (recent pages, upcoming
// meetings, a database view) share: the heading as the favourites draw it
// in a tab, the line shown without entries, "N more" and "View all".
import { createContext, useContext, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, DotsThree } from "@phosphor-icons/react";
import { SIDEBAR_LIST_ICON } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";

// The section row's menu (sidebar-rows.tsx) from a heading's "…": provided by
// the list of sections (sidebar-home.tsx) around each section, absent where
// the section cannot be edited (and in "Customize sidebar").
export const SectionMenuContext = createContext<((button: HTMLElement) => void) | null>(null);

// "…" on a section's heading, shown while the pointer or focus is on it.
export function SectionMenuButton() {
  const t = useT();
  const open = useContext(SectionMenuContext);
  if (!open) return null;
  return (
    <button type="button" className="icon-button section-menu-button" aria-haspopup="menu" aria-label={t("Menü des Abschnitts", "Section menu")} title={t("Menü des Abschnitts", "Section menu")} onClick={(e) => open(e.currentTarget)}>
      <DotsThree size={16} weight="bold" aria-hidden />
    </button>
  );
}

// "Open" on a section's heading, beside its "…": the section's whole list in
// the page browser (#browse), as "View all" opens it.
export function SectionOpenButton({ label, onOpen }: { label: string; onOpen: () => void }) {
  const t = useT();
  const name = t(`${label} im Seitenbrowser öffnen`, `Open ${label} in the page browser`);
  return (
    <button type="button" className="icon-button section-open-button" aria-label={name} title={name} onClick={onOpen}>
      <ArrowUpRight size={14} weight="bold" aria-hidden />
    </button>
  );
}

export function SectionHeading({ label, onOpen }: { label: string; onOpen?: () => void }) {
  return (
    <div className="nav-section-title">
      <h2 className="space-toggle chat-nav-tab-title">
        <span className="space-name">{label}</span>
      </h2>
      <span className="nav-section-tools">
        {onOpen && <SectionOpenButton label={label} onOpen={onOpen} />}
        <SectionMenuButton />
      </span>
    </div>
  );
}

export function SectionFrame({ label, kind, onOpen, children }: { label: string; kind: string; onOpen?: () => void; children: ReactNode }) {
  return (
    <section className={`nav-section sidebar-${kind}-section`} aria-label={label}>
      <SectionHeading label={label} onOpen={onOpen} />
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

// "View all" (sidebar-section-preview.tsx), a row like "N more"; the arrow in
// the icons' place, so its text lines up with the entries' titles.
export function ViewAllRow({ onClick, label }: { onClick: () => void; label?: string }) {
  const t = useT();
  return (
    <button type="button" className="favorite-nav flex justify-start sidebar-more-rows" data-view-all="" aria-label={label} onClick={onClick}>
      <ArrowRight aria-hidden size={SIDEBAR_LIST_ICON} className="shrink-0" />
      <span>{t("Alle anzeigen", "View all")}</span>
    </button>
  );
}
