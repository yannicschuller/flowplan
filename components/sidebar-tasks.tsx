"use client";
// The sidebar's Aufgaben tab (#1082, lib/sidebar-tabs.ts): a compact My
// tasks – the start page widget's list (components/my-tasks.tsx with
// `widget`, #1029): overdue, today and the next seven days first ("Fällig:
// Diese Woche"), its filter chip to see more, "Alle" opens My tasks.
// Loaded when the tab is first shown (components/workspace-app.tsx) – or
// ahead, when the pointer rests on the tab (components/sidebar-tab-preload.ts,
// its list as well); the filters chosen here last for this visit.
import { useState, type ReactNode } from "react";
import { SIDEBAR_TASK_FILTERS, type MyTasksFilters } from "@/lib/my-tasks-filter";
import { MyTasks } from "./my-tasks";
import { useT } from "./i18n";
import { CountBadge } from "./ui-kit";
import { ListSkeleton } from "./skeleton";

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
    <div className="sidebar-tasks-head">
      <h2 className="sidebar-tasks-title">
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
    <div className="sidebar-tasks">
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
