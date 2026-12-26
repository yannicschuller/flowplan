"use client";
// The rows of Settings → "Verbundene Kalender" (./calendar-connections.tsx)
// that the device calendars (./device-calendars-settings.tsx) share: a row
// with its icon, name, status and ⋯ menu, the "synced 5 min ago" text and the
// docs link. Apart from calendar-connections.tsx, which lists the device
// calendars too, so neither imports the other back.
import { useState, type ReactNode } from "react";
import { DotsThree } from "@phosphor-icons/react";
import { docsLanguage } from "@/modules/i18n/i18n";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { ContextMenu } from "@/modules/ui/ui/context-menu";
import type { ContextMenuItem } from "@/modules/ui/ui/context-menu-item";
import { cn } from "@/modules/ui/cn";
import { ago } from "@/modules/ui/ui/format";

// A docs page in the reader's language (docs.flowplan.org), with the
// heading's anchor in German or English.
export function useDocsLink() {
  const lang = docsLanguage(useLocale());
  return (page: string, anchorDe: string, anchorEn: string) => `https://docs.flowplan.org/${lang}/${page}#${lang === "de" ? anchorDe : anchorEn}`;
}

// "synchronisiert vor 5 Min." – or that it never ran yet.
// ago from modules/ui/ui/format (upstream: the monitoring's, a module above calendar).
export function useSynced() {
  const t = useT();
  const locale = useLocale();
  return (ms: number | null) => (ms ? `${t("synchronisiert", "synced")} ${ago(ms, Date.now(), locale)}` : t("noch nicht synchronisiert", "not synced yet"));
}

// The ⋯ of a row: its actions as a menu below the button.
export function RowMenu({ label, items, disabled }: { label: string; items: ContextMenuItem[]; disabled?: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button
        type="button"
        className="icon-button flex-none"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={!!at}
        disabled={disabled}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.right - 240, y: r.bottom + 4 });
        }}
      >
        <DotsThree size={18} weight="bold" />
      </button>
      {at && <ContextMenu x={at.x} y={at.y} label={label} items={items} onClose={() => setAt(null)} />}
    </>
  );
}

const ROW = "calendar-list-row flex min-w-0 items-start gap-3 border-t border-t-border py-2.5 first:border-t-0";

// One calendar of the list: its kind's icon, name, account or source, where
// it stands, what else belongs to it (the synced views) and its ⋯ menu.
export function CalendarListRow({
  icon,
  name,
  source,
  status,
  error,
  menu,
  children,
}: {
  icon: ReactNode;
  name: string;
  source?: ReactNode;
  status?: ReactNode;
  error?: boolean;
  menu: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className={ROW}>
      <span className={cn("inline-flex size-8 flex-none items-center justify-center rounded-md bg-surface", error ? "text-danger" : "text-secondary-text")} aria-hidden>
        {icon}
      </span>
      <div className="display-grid min-w-0 flex-1 gap-px wrap-anywhere">
        <span className="font-medium">{name}</span>
        {source && <small className="text-sm text-muted-foreground">{source}</small>}
        {status && <small className={cn("text-sm", error ? "text-danger" : "text-muted-foreground")}>{status}</small>}
        {children}
      </div>
      {menu}
    </li>
  );
}
