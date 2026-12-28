"use client";
// The "Page links" tile of a dashboard (#1810): up to twelve pages as
// compact buttons next to each other. A link holds the page's id, so a
// renamed or moved page stays linked; the server names only pages the
// person looking may read (modules/home/dashboard.ts).
import { ArrowUp, Plus, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { PageIcon } from "@/modules/ui/ui/ui";
import { shownPageIcon } from "@/modules/shared/page-kind-icon";
import { MAX_TILE_LINKS, type TileLink } from "@/modules/document-model/dashboard-schema";
import type { Page } from "@/modules/shared/types";

export type LinkedPage = { id: string; title: string; icon: string; kind: string };

export function LinksTile({ links, shown, hidden = 0, pages, editing }: { links: TileLink[]; shown: LinkedPage[]; hidden?: number; pages: Page[]; editing: boolean }) {
  const t = useT();
  const items = links.flatMap((link) => {
    const page = shown.find((p) => p.id === link.page);
    // The browser knows the titles of end-to-end encrypted spaces.
    return page ? [{ link, page, title: link.label || pages.find((p) => p.id === page.id)?.title || page.title }] : [];
  });
  // Those the server left out and those gone to the trash.
  const missing = links.length - items.length + hidden;
  return (
    <>
      {items.length > 0 ? (
        <ul className="m-0 display-grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,10.625rem),1fr))] gap-2 p-0">
          {items.map(({ link, page, title }, at) => (
            <li key={`${link.page}-${at}`}>
              <a
                href={`/#page=${page.id}`}
                title={title || undefined}
                className="flex min-h-10 min-w-0 items-center gap-2 rounded-(--radius-sm) border border-border px-3 py-1 font-medium text-foreground no-underline hover-hover:hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <PageIcon name={shownPageIcon(page.icon, page.kind)} size={18} className="flex-none" />
                <span className="truncate">{title || t("Ohne Titel", "Untitled")}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dashboard-muted">{t("Keine Seite, die du lesen kannst.", "No page you can read.")}</p>
      )}
      {editing && missing > 0 && items.length > 0 && (
        <small className="dashboard-muted">{t(`${missing} nicht verfügbar`, `${missing} not available`)}</small>
      )}
    </>
  );
}

export function LinksFields({ links, hidden = 0, pages, onChange }: { links: TileLink[]; hidden?: number; pages: Page[]; onChange: (links: TileLink[]) => void }) {
  const t = useT();
  const choices = pages.filter((p) => !p.journal_date);
  const change = (at: number, patch: Partial<TileLink>) => onChange(links.map((link, i) => (i === at ? { ...link, ...patch } : link)));
  return (
    <div className="display-grid gap-2" role="group" aria-label={t("Seiten", "Pages")}>
      <span>{t("Seiten", "Pages")}</span>
      {links.map((link, at) => {
        const page = choices.find((p) => p.id === link.page);
        return (
          <div className="dashboard-link-row display-grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] items-center gap-2" key={at}>
            <Select aria-label={t("Seite", "Page")} value={link.page} onChange={(e) => change(at, { page: e.target.value })}>
              <option value="">{t("Auswählen …", "Choose …")}</option>
              {link.page && !page && <option value={link.page}>{t("Nicht verfügbar", "Not available")}</option>}
              {choices.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title || t("Ohne Titel", "Untitled")}
                </option>
              ))}
            </Select>
            <input
              className="w-full min-w-0"
              aria-label={t("Eigener Name (optional)", "Own name (optional)")}
              placeholder={t("Eigener Name (optional)", "Own name (optional)")}
              maxLength={80}
              value={link.label}
              onChange={(e) => change(at, { label: e.target.value })}
            />
            <button type="button" className="icon-button" disabled={at === 0} aria-label={t("Nach oben", "Move up")} title={t("Nach oben", "Move up")} onClick={() => onChange(links.map((l, i) => (i === at - 1 ? links[at] : i === at ? links[at - 1] : l)))}>
              <ArrowUp size={16} />
            </button>
            <button type="button" className="icon-button" aria-label={t("Link entfernen", "Remove link")} title={t("Link entfernen", "Remove link")} onClick={() => onChange(links.filter((_, i) => i !== at))}>
              <X size={16} />
            </button>
          </div>
        );
      })}
      {links.length + hidden < MAX_TILE_LINKS && (
        <button type="button" className="text-button justify-self-start" onClick={() => onChange([...links, { page: "", label: "" }])}>
          <Plus size={14} aria-hidden="true" /> {t("Seite hinzufügen", "Add page")}
        </button>
      )}
      {hidden > 0 && <small className="dashboard-muted">{t(`${hidden} nicht verfügbar`, `${hidden} not available`)}</small>}
    </div>
  );
}
