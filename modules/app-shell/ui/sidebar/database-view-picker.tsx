"use client";
// "Database view…" of "+ Add section" (P4): first a database of this
// workspace the person reads, then one of its views (GET /api/home/options,
// kind "database": the views the start page's database widget offers). A
// view already in a tab that shows is not offered again; one kept in a
// hidden tab is moved here.
import { useCallback, useState } from "react";
import { Database, Table } from "@phosphor-icons/react";
import { api } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { addRowOp, moveRowToTabOp, newDatabaseViewSection, sidebarRowTwin, type SidebarLayoutOp, type SidebarLayoutTab } from "@/modules/shared/sidebar-layout";
import type { Page } from "@/modules/shared/types";
import type { ShellModel } from "../shell-model";

type Views = { database: { views?: { id: string; name: string; type: string }[]; locked?: true; encrypted?: true } | null };

export function DatabaseViewPicker({ shell, tab, query, onChoose }: { shell: ShellModel; tab: SidebarLayoutTab; query: string; onChoose: (op: SidebarLayoutOp) => void }) {
  "use no memo";
  const { core, env, sidebarTabState, view } = shell;
  const { boot } = core;
  const { t } = env;
  const { layout, visibleTabs } = sidebarTabState;
  const [database, setDatabase] = useState<Page | null>(null);
  const [views, setViews] = useState<Views["database"] | "failed" | null>(null);
  const workspaceId = boot.workspace.id;
  const load = useCallback(
    async (signal: AbortSignal) => {
      if (!database) return null;
      const q = new URLSearchParams({ workspace: workspaceId, kind: "database", page: database.id });
      return (await api<Views>(`/api/home/options?${q}`, undefined, {}, signal)).database;
    },
    [workspaceId, database],
  );
  useAbortableTask(load, { onStart: () => setViews(null), onSuccess: setViews, onError: () => setViews("failed") });
  const words = query.trim().toLocaleLowerCase();
  if (!database) {
    const databases = view.activePages.filter((p) => p.kind === "database" && (!words || (p.title || "").toLocaleLowerCase().includes(words)));
    return (
      <div role="group" aria-label={t("Datenbank", "Database")}>
        <div className="collection-nav-heading text-muted-foreground text-sm font-semibold">{t("Datenbank wählen", "Choose a database")}</div>
        {!databases.length && <p className="sidebar-empty">{t("Keine Datenbank gefunden.", "No database found.")}</p>}
        {databases.map((p) => (
          <button key={p.id} type="button" className="favorite-nav flex justify-start sidebar-add-choice" data-add-database={p.id} onClick={() => setDatabase(p)}>
            <Database size={16} aria-hidden />
            <span>{p.title || t("Ohne Titel", "Untitled")}</span>
          </button>
        ))}
      </div>
    );
  }
  const listed = views && views !== "failed" ? (views.views ?? []) : [];
  return (
    <div role="group" aria-label={t("Ansicht", "View")}>
      <div className="collection-nav-heading text-muted-foreground text-sm font-semibold">{database.title || t("Ohne Titel", "Untitled")}</div>
      {views === null && <p className="sidebar-empty">{t("Lädt …", "Loading…")}</p>}
      {views === "failed" && <p className="sidebar-empty">{t("Die Ansichten konnten nicht geladen werden.", "The views could not be loaded.")}</p>}
      {views && views !== "failed" && (views.locked || views.encrypted) && <p className="sidebar-empty">{t("Diese Datenbank ist gesperrt.", "This database is locked.")}</p>}
      {views && views !== "failed" && !views.locked && !views.encrypted && !listed.length && <p className="sidebar-empty">{t("Keine Ansicht.", "No view.")}</p>}
      {!(views && views !== "failed" && (views.locked || views.encrypted)) &&
        listed.map((v) => {
          const row = newDatabaseViewSection(workspaceId, database.id, v.id);
          const twin = sidebarRowTwin(layout, tab.id, "sections", row);
          const shown = !!twin && visibleTabs.some((other) => other.id === twin.tab.id);
          return (
            <button
              key={v.id}
              type="button"
              className="favorite-nav flex justify-start sidebar-add-choice"
              data-add-view={v.id}
              disabled={shown}
              onClick={() => onChoose(twin ? moveRowToTabOp(twin.tab.id, twin.row.id, tab.id) : addRowOp(tab.id, "sections", row))}
            >
              <Table size={16} aria-hidden />
              <span>{v.name || t("Ansicht", "View")}</span>
              {shown && <span className="dropdown-hint">{t("Schon da", "Already added")}</span>}
            </button>
          );
        })}
      <button type="button" className="text-button mt-2" onClick={() => setDatabase(null)}>
        {t("Andere Datenbank", "Another database")}
      </button>
    </div>
  );
}
