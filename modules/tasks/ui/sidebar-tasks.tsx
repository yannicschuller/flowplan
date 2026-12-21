"use client";
// The sidebar's Aufgaben tab (#1082, modules/chat/sidebar-tabs.ts): a compact My
// tasks – the start page widget's list (modules/tasks/ui/my-tasks.tsx with
// `widget`, #1029): overdue, today and the next seven days first ("Fällig:
// Diese Woche"), its filter chip to see more, "Alle" opens My tasks.
// Loaded when the tab is first shown (modules/app-shell/ui/workspace-app.tsx) – or
// ahead, when the pointer rests on the tab (modules/app-shell/ui/sidebar-tab-preload.ts,
// its list as well); the filters chosen here last for this visit.
import { useState, type ReactNode } from "react";
import { SIDEBAR_TASK_FILTERS, type MyTasksFilters } from "@/modules/tasks/my-tasks-filter";
import { MyTasks } from "./my-tasks";
import { useT } from "@/modules/i18n/ui/i18n";
import { CountBadge } from "@/modules/ui/ui/ui-kit";
import { ListSkeleton } from "@/modules/ui/ui/skeleton";

const MAX_ROWS = 40;

export default function SidebarTasks({
  workspaceId,
  onOpen,
  onAll,
  onError,
  onChanged,
}: {
  workspaceId: string;
  onOpen: (pageId: string, rowId: string | null) => void;
  // "Alle": My tasks itself.
  onAll: () => void;
  onError: (message: string) => void;
  onChanged: () => void;
}) {
  const t = useT();
  const [filters, setFilters] = useState<MyTasksFilters>(SIDEBAR_TASK_FILTERS);
  const heading = (tools: ReactNode, count: number | null) => (
    <div className="mt-0.5 mb-2 flex flex-wrap items-center gap-1.5">
      <h2 className="m-0 inline-flex items-center gap-1.5 text-md font-semibold text-muted-foreground">
        {t("Meine Aufgaben", "My tasks")}
        {!!count && <CountBadge count={count} max={Infinity} />}
      </h2>
      <div className="home-tasks-tools">
        {tools}
        <button type="button" className="home-more" onClick={onAll}>
          {t("Alle", "All")}
        </button>
      </div>
    </div>
  );
  return (
    <div className="px-2.5 pb-3">
      <MyTasks
        workspaceId={workspaceId}
        onOpen={onOpen}
        onError={onError}
        onChanged={onChanged}
        widget={{
          filters,
          onFilters: setFilters,
          max: MAX_ROWS,
          heading,
          // The rows' shape while the list loads (#1357).
          placeholder: <ListSkeleton rows={4} label={t("Aufgaben werden geladen …", "Loading tasks …")} />,
          refresh: 0,
        }}
      />
    </div>
  );
}
