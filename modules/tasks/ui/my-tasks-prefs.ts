"use client";
// The choices My tasks keeps on this device: the filters (#314), the
// workspaces and the layout (#564). Nothing loads before they are read, so
// the list is not fetched twice (or shown with the wrong filters).
import { useHydrated } from "@tanstack/react-router";
import { util } from "zod";
import { useState } from "react";
import { DUE_RANGES } from "@/modules/shared/due-range";
import { MY_TASKS_DEFAULTS, type MyTasksFilters } from "@/modules/tasks/my-tasks-filter";

export type Scope = "here" | "all";
export type Layout = "list" | "board";
const FILTERS_KEY = "flowplan.myTasks.filters";
// Before #314 only "Alle / Aus Dokumenten & Datenbanken / Eigene" was kept;
// "Eigene" carries over.
const OLD_FILTER_KEY = "flowplan.myTasks.filter";
const SCOPE_KEY = "flowplan.myTasks.scope";
const LAYOUT_KEY = "flowplan.myTasks.layout";
const WORKSPACES_KEY = "flowplan.myTasks.workspaces";

// localStorage is missing or refuses (private mode, quota): the defaults.
const stored = <T extends string>(key: string, options: readonly T[], fallback: T): T => {
  try {
    const value = localStorage.getItem(key);
    return options.find((option) => option === value) ?? fallback;
  } catch {
    return fallback;
  }
};
const keep = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};
function storedWorkspaces(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(WORKSPACES_KEY) || "[]");
    return Array.isArray(value) ? value.filter((v): v is string => util.getParsedType(v) === "string").slice(0, 200) : [];
  } catch {
    return [];
  }
}
function storedFilters(): MyTasksFilters {
  try {
    const raw = localStorage.getItem(FILTERS_KEY);
    if (raw) {
      const value: unknown = JSON.parse(raw);
      if (!util.isObject(value)) return MY_TASKS_DEFAULTS;
      return {
        source: value.source === "documents" || value.source === "databases" ? value.source : "all",
        person: value.person === "all" || value.person === "own" ? value.person : "mine",
        range: DUE_RANGES.find((range) => range === value.range) ?? "any",
        done: value.done === true,
      };
    }
    if (localStorage.getItem(OLD_FILTER_KEY) === "own") return { ...MY_TASKS_DEFAULTS, person: "own" };
  } catch {}
  return MY_TASKS_DEFAULTS;
}

// `compact`: the start page's widget (#1029) – this workspace, as a list, its
// own filters (kept in its settings): nothing is read from or kept on the device.
export function useDeviceChoices(compact = false) {
  const ready = useHydrated();
  const [loaded, setLoaded] = useState(false);
  const readDevice = ready && !compact;
  const [filters, setFiltersState] = useState<MyTasksFilters>(MY_TASKS_DEFAULTS);
  const [scope, setScopeState] = useState<Scope>("here");
  const [layout, setLayoutState] = useState<Layout>("list");
  // The workspace chips of "Alle Arbeitsbereiche": none chosen means all.
  const [chosen, setChosen] = useState<string[]>([]);
  if (loaded !== readDevice) {
    setLoaded(readDevice);
    if (readDevice) {
      setFiltersState(storedFilters());
      setScopeState(stored<Scope>(SCOPE_KEY, ["here", "all"], "here"));
      setLayoutState(stored<Layout>(LAYOUT_KEY, ["list", "board"], "list"));
      setChosen(storedWorkspaces());
    }
  }
  const setFilters = (patch: Partial<MyTasksFilters>) =>
    setFiltersState((current) => {
      const next = { ...current, ...patch };
      keep(FILTERS_KEY, JSON.stringify(next));
      return next;
    });
  const setScope = (next: Scope) => {
    keep(SCOPE_KEY, next);
    setScopeState(next);
  };
  const setLayout = (next: Layout) => {
    keep(LAYOUT_KEY, next);
    setLayoutState(next);
  };
  const toggleWorkspace = (id: string | null) =>
    setChosen((current) => {
      const next = id === null ? [] : current.includes(id) ? current.filter((w) => w !== id) : [...current, id];
      keep(WORKSPACES_KEY, JSON.stringify(next));
      return next;
    });
  return { ready, filters, setFilters, scope, setScope, layout, setLayout, chosen, toggleWorkspace };
}
