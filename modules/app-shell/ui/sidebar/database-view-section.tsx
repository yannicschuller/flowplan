// The layout's "databaseView" section (P4): the first records of one view
// of a database, each a link to the record. The rows come from the start
// page's database widget (POST /api/home/data, kind "database",
// modules/mobile/widget-data.ts `loadView`): only the records the person
// may read, filtered before the view's first N are taken. Shown in the
// database's own workspace while the person reads the page
// (sidebar-home.tsx); asked again when the live signal names the database.
import { useCallback, useState } from "react";
import { Lock } from "@phosphor-icons/react";
import { api, reportError, PageIcon, SIDEBAR_LIST_ICON } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { localDay, localZone } from "@/modules/ui/ui/format";
import { pageLocationHash } from "@/modules/ui/page-location";
import { shownLimit, sectionDefaultLimit, type SidebarSection } from "@/modules/shared/sidebar-layout";
import type { ShellModel } from "../shell-model";
import { SectionEmpty, SectionFrame, SectionMore } from "./section-parts";
import { useSectionReload } from "./use-section-reload";

// The widget lists at most 10 records: "All" shows those.
export const DATABASE_VIEW_MAX = 10;
type ViewRows = { view?: string; total?: number; locked?: true; encrypted?: true; items: { id: string; title: string; url: string }[] };
type WidgetAnswer = { widgets: { ok: boolean; status?: number; data?: ViewRows }[] };
const LIVE_EVENTS = ["flowplan:workspace-changed", "flowplan:pages-changed"];

export function DatabaseViewSection({ shell, section, label }: { shell: ShellModel; section: SidebarSection; label: string }) {
  "use no memo";
  const { core, env, frames } = shell;
  const { boot } = core;
  const { t } = env;
  const { setMobile } = frames;
  const workspaceId = boot.workspace.id;
  const pageId = section.pageId ?? "";
  const viewId = section.viewId ?? "";
  const limit = shownLimit(section.limit, sectionDefaultLimit("databaseView"));
  const [unlimited, setUnlimited] = useState(false);
  const [limitSeen, setLimitSeen] = useState(limit);
  if (limitSeen !== limit) {
    setLimitSeen(limit);
    setUnlimited(false);
  }
  const [found, setFound] = useState<{ rows: ViewRows | null } | null>(null);
  const reload = useSectionReload(LIVE_EVENTS, (pages) => pages.includes(pageId));
  const load = useCallback(
    async (signal: AbortSignal) => {
      const answer = await api<WidgetAnswer>(
        "/api/home/data",
        { workspaceId, today: localDay(), zone: localZone(), widgets: [{ id: "sidebar-database-view", kind: "database", config: { pageId, viewId, max: DATABASE_VIEW_MAX, properties: [] } }] },
        {},
        signal,
      );
      const widget = answer.widgets[0];
      return { rows: widget?.ok && widget.data ? widget.data : null };
    },
    [workspaceId, pageId, viewId],
  );
  useAbortableTask(load, { reload, onSuccess: setFound, onError: reportError });
  const rows = found?.rows;
  const items = rows?.items ?? [];
  const cut = limit !== undefined && !unlimited ? limit : items.length;
  // Records past the widget's 10 open in the database itself.
  const more = Math.max(0, (rows?.total ?? items.length) - Math.min(cut, items.length));
  const shown = items.slice(0, cut);
  return (
    <SectionFrame label={rows?.view ? `${label} · ${rows.view}` : label} kind="database-view">
      {found && !rows && <SectionEmpty>{t("Ansicht nicht verfügbar", "View not available")}</SectionEmpty>}
      {rows && (rows.locked || rows.encrypted) && (
        <SectionEmpty>
          <Lock size={12} aria-hidden /> {t("Gesperrt", "Locked")}
        </SectionEmpty>
      )}
      {rows && !rows.locked && !rows.encrypted && !items.length && <SectionEmpty>{t("Keine Einträge", "No records")}</SectionEmpty>}
      {shown.map((row) => (
        <a
          key={row.id}
          href={row.url}
          className="favorite-nav flex justify-start no-underline"
          data-database-view-row={row.id}
          // The address opens it (the hash route); the drawer closes.
          onClick={() => setMobile(false)}
        >
          <PageIcon name={shownPageIcon("", "document")} size={SIDEBAR_LIST_ICON} />
          <span>{row.title || t("Ohne Titel", "Untitled")}</span>
        </a>
      ))}
      {more > 0 &&
        (cut < items.length ? (
          <SectionMore count={items.length - cut} label={t(`${items.length - cut} weitere`, `${items.length - cut} more`)} onClick={() => setUnlimited(true)} />
        ) : (
          <a href={pageLocationHash({ pageId, ...(!!viewId && { viewId }) })} className="favorite-nav flex justify-start sidebar-more-rows no-underline" onClick={() => setMobile(false)}>
            <span>{t(`${more} weitere`, `${more} more`)}</span>
          </a>
        ))}
    </SectionFrame>
  );
}
