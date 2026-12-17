import { useState, type Dispatch, type SetStateAction } from "react";
import type { useT } from "@/modules/i18n/ui/i18n";
import type { Page, Bootstrap } from "@/modules/shared/types";
import type { Screen } from "../screen";
import type { useWorkspaceLayout } from "../use-workspace-layout";
import type { useFrameTabs } from "../frame-tabs";
import { type PageLocation, pageLocationHash } from "@/modules/ui/page-location";
import { CaretRight, CalendarDot, Lock, LockKey } from "@phosphor-icons/react";
import { Collapse } from "@/modules/ui/ui/motion";
import { runWorkspaceAction } from "../background-tasks";
import { HeldKeyBadge } from "../held-keys";
import { favoriteNumber } from "@/modules/app-shell/workspace-shortcuts";
import { openModeOf } from "@/modules/settings-kit/open-place";
import { PageIcon, SIDEBAR_LIST_ICON } from "@/modules/ui/ui/ui";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
export function FavoritesSection({
  inTab,
  groupFolded,
  t,
  foldGroup,
  favoritePageItems,
  screen,
  todayOpen,
  setMobile,
  openJournalToday,
  setPageMenu,
  pressMenu,
  todayFavoriteLabel,
  pageId,
  tabs,
  openPage,
  boot,
  recordView,
  limit,
}: {
  inTab: boolean;
  groupFolded: (group: "favorites" | "collections" | "chat") => boolean;
  t: ReturnType<typeof useT>;
  foldGroup: (group: "favorites" | "collections" | "chat", fold: boolean) => void;
  favoritePageItems: { p: Page; today: boolean }[];
  screen: Screen;
  todayOpen: (journalId: string) => boolean;
  setMobile: ReturnType<typeof useWorkspaceLayout>["setMobile"];
  openJournalToday: (journalId: string) => Promise<void>;
  setPageMenu: Dispatch<SetStateAction<{ page: Page; x: number; y: number; today?: boolean; focusBack?: HTMLElement } | null>>;
  pressMenu: (p: Page, today?: boolean) => { onPointerDown: (e: React.PointerEvent) => void; onPointerMove: (e: React.PointerEvent) => void; onPointerUp: () => void; onPointerCancel: () => void; onMouseDownCapture: (e: React.MouseEvent) => void; onClickCapture: (e: React.MouseEvent) => void };
  todayFavoriteLabel: (journal: Page) => string;
  pageId: string | null;
  tabs: ReturnType<typeof useFrameTabs>;
  openPage: (id: string, target?: PageLocation, keepNav?: boolean) => Promise<void>;
  boot: Bootstrap;
  recordView: { rowId: string; title: string; icon: string; full: boolean } | null;
  // Show N (the sidebar's layout): entries listed until "N more".
  limit?: number;
}) {
  const favFolded = !inTab && groupFolded("favorites");
  // "N more" lists all until the limit changes: every new Show N applies at once.
  const [unlimited, setUnlimited] = useState(false);
  const [limitSeen, setLimitSeen] = useState(limit);
  if (limitSeen !== limit) {
    setLimitSeen(limit);
    setUnlimited(false);
  }
  const total = favoritePageItems.length + (boot.favoriteRows?.length ?? 0);
  const cut = limit !== undefined && !unlimited ? limit : total;
  const pageItems = favoritePageItems.slice(0, cut);
  const rowItems = (boot.favoriteRows ?? []).slice(0, Math.max(0, cut - favoritePageItems.length));
  return (
    <>
    <section
      className={`nav-section favorites-section${favFolded ? " space-collapsed" : ""}`}
      aria-label={t("Favoriten", "Favourites")}
    >
      <div className="nav-section-title">
        {inTab ? (
          <h2 className="space-toggle chat-nav-tab-title">
            <span className="space-name">{t("Favoriten", "Favourites")}</span>
          </h2>
        ) : (
          <button
            type="button"
            className="space-toggle"
            aria-expanded={!favFolded}
            aria-controls="favorites-list"
            onClick={() => foldGroup("favorites", !favFolded)}
          >
            <CaretRight size={10} className="space-caret" aria-hidden="true" />
            <span className="space-name">{t("Favoriten", "Favourites")}</span>
          </button>
        )}
      </div>
      <Collapse open={!favFolded} className="space-tree">
      {!favFolded ? (
      <div id="favorites-list">
      {/* Page favourites and journals' "Heute" links (#537), then the
          favourite records (favoritePageItems); while the favourite
          chord is held, the number of its digit beside the first
          nine. */}
      {pageItems.map(({ p, today }, index) => today ? (
        <button
          className={`favorite-nav flex justify-start today-favorite ${screen === "page" && todayOpen(p.id) ? "selected" : ""}`}
          key={`today:${p.id}`}
          data-today-favorite={p.id}
          onClick={() => {
            setMobile(false);
            runWorkspaceAction(openJournalToday(p.id));
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setPageMenu({ page: p, x: e.clientX, y: e.clientY, today: true });
          }}
          {...pressMenu(p, true)}
        >
          <CalendarDot size={16} aria-hidden="true" />
          <span>{todayFavoriteLabel(p)}</span>
          <HeldKeyBadge chord="favorites" number={favoriteNumber(index)} />
        </button>
      ) : (
        <button
          className={`favorite-nav flex justify-start ${pageId === p.id && screen === "page" ? "selected" : ""}`}
          key={p.id}
          data-prefetch-page={p.id}
          data-open-place=""
          onClick={(e) => {
            if (tabs.on && tabs.openPlace(`page=${p.id}`, openModeOf(e))) return;
            runWorkspaceAction(openPage(p.id));
          }}
          onAuxClick={(e) => {
            if (e.button !== 1 || !tabs.on) return;
            e.preventDefault();
            tabs.openPlace(`page=${p.id}`, openModeOf(e));
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setPageMenu({ page: p, x: e.clientX, y: e.clientY });
          }}
          {...pressMenu(p)}
        >
          <PageIcon name={shownPageIcon(p.icon, p.kind)} size={SIDEBAR_LIST_ICON} />
          <span>{p.title}</span>
          {/* Locked and protected as in the page tree (#1007). */}
          {p.locked === 1 && <Lock className="favorite-mark" size={12} role="img" aria-label={t("Gesperrt", "Locked")} />}
          {!!p.protected_at && (
            <span className="favorite-mark tree-protected inline-flex" title={t("Geschützt", "Protected")}>
              <LockKey size={12} weight="fill" aria-hidden />
              <span className="sr-only">{t("Geschützt", "Protected")}</span>
            </span>
          )}
          <HeldKeyBadge chord="favorites" number={favoriteNumber(index)} />
        </button>
      ))}
      {/* Favourite records open as pages of their own (#231), by
          a real link: ⌘/Ctrl or the middle button open a new tab. */}
      {rowItems.map((f, row) => {
        const target = { pageId: f.pageId, rowId: f.rowId, full: true };
        return (
          <a
            className={`favorite-nav flex justify-start${recordView?.full && recordView.rowId === f.rowId && pageId === f.pageId && screen === "page" ? " selected" : ""}`}
            key={f.rowId}
            href={pageLocationHash(target)}
            aria-label={t(`Eintrag ${f.title}`, `Record ${f.title}`)}
            // The address opens it (the hash route); the drawer closes.
            onClick={() => setMobile(false)}
          >
            <PageIcon name={shownPageIcon(f.icon, "document")} size={SIDEBAR_LIST_ICON} />
            <span>{f.title}</span>
            <HeldKeyBadge chord="favorites" number={favoriteNumber(favoritePageItems.length + row)} />
          </a>
        );
      })}
      {total > cut && (
        <button type="button" className="favorite-nav flex justify-start sidebar-more-rows" onClick={() => setUnlimited(true)}>
          <span>{t(`${total - cut} weitere`, `${total - cut} more`)}</span>
        </button>
      )}
      </div>
      ) : null}
      </Collapse>
    </section>
    </>
  );
}
