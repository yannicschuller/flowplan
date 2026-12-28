"use client";
// The query block's results and settings (#808), loaded only on pages with
// such a block (modules/documents/ui/query-block-node.tsx; read-only views mount it
// with mountQueryBlock). The results come from GET /api/query-block for
// whoever looks – each reader sees only what they may read – and are fetched
// again when the workspace's live signal says pages or the tree changed
// (debounced), when the settings change and after a task was ticked off.
// The settings are declarative (modules/document-model/query-block.ts): a collection or the
// collections' filter builder, list/table/cards, sort, group and limit;
// or the tasks filter.
import { z } from "zod";
import { useSubscription } from "@/modules/ui/ui/effects";
import { documentError, documentFailed, useDocumentScope } from "./document-action";
import { DatePart } from "@/modules/ui/ui/date-part";
import { displayDate } from "@/modules/shared/display-date";
import { useCallback, useEffectEvent, useRef, useState, useMemo } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { createRoot } from "react-dom/client";
import { ArrowsClockwise, CheckSquare, FunnelSimple, GearSix } from "@phosphor-icons/react";
import { LocaleProvider, useT } from "@/modules/i18n/ui/i18n";
import { api, PageIcon } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { GroupEditor, type FilterBoot } from "@/modules/database-model/ui/collection-editor";
import { typeName } from "@/modules/database-model/ui/collection-type-name";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { pageLocationHash } from "@/modules/ui/page-location";
import { LOCALE_TAG, PAGE_LOCALE } from "@/modules/i18n/locale-tag";
import { builderCanShow, fromBuilder, parseQuery, queryText, toBuilder, type BuilderGroup } from "@/modules/database-model/collection-query";
import {
  QUERY_BLOCK_MAX,
  QUERY_BUILTIN_COLUMNS,
  QUERY_COLUMNS_MAX,
  QUERY_LIMITS,
  defaultQueryConfig,
  isPropKey,
  normalizeQueryConfig,
  propName,
  serializeQueryConfig,
  type QueryBlockConfig,
  type QueryTaskFilter,
} from "@/modules/document-model/query-block";
import type { QueryBlockResult, QueryGroup, QueryItem, QueryTask } from "@/modules/documents/query-block-server";

type T = ReturnType<typeof useT>;
type Options = FilterBoot & {
  collections: { id: string; name: string; icon: string }[];
  pages: { id: string; title: string; icon: string }[];
};

const zone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
// Refreshes after a live signal come at most this often.
const LIVE_DELAY_MS = 800,
  LIVE_GAP_MS = 4000;

export default function QueryBlockView(props: Parameters<typeof PageQuery>[0]) {
  return <PageQuery key={props.pageId} {...props} />;
}

function PageQuery({
  pageId,
  config: stored,
  editable,
  startOpen = false,
  onChange,
}: {
  pageId: string;
  config: string;
  editable: boolean;
  startOpen?: boolean;
  onChange?: (config: string) => void;
}) {
  const t = useT();
  const config = stored ? normalizeQueryConfig(stored) : defaultQueryConfig();
  const [open, setOpen] = useState(startOpen && editable);
  const [pages, setPages] = useState(1);
  const [result, setResult] = useState<QueryBlockResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Ticked off here, until the next answer says so too.
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const request = useRef(0);
  const limit = Math.min(QUERY_BLOCK_MAX, config.limit * pages);
  const configText = useMemo(() => serializeQueryConfig(config), [config]);
  const load = async (page: string, query: string, count: number) => {
    if (!page) return;
    const mine = ++request.current;
    setLoading(true);
    const work = async () => {
      try {
        const next = await api<QueryBlockResult>(
          `/api/query-block?${new URLSearchParams({ page, config: query, tz: zone(), today: localToday(), limit: String(count) })}`,
        );
        if (mine !== request.current) return;
        setResult(next);
        setTicked({});
        setError("");
      } catch (e) {
        if (mine === request.current) setError(documentError(e));
      }
    };
    await work().finally(() => {
      if (mine === request.current) setLoading(false);
    });
  };
  const refresh = () => load(pageId, configText, limit);
  // Settings typed into: fetched after a short pause.
  useSubscription(() => {
    const timer = setTimeout(() => load(pageId, configText, limit).catch(documentFailed), 250);
    return () => {
      request.current++;
      clearTimeout(timer);
    };
  }, [pageId, configText, limit]);
  // The workspace's live signal: pages or the tree changed somewhere.
  const reloadFromSignal = useEffectEvent(refresh);
  useSubscription(() => {
    let timer: number | null = null,
      last = 0;
    const changed = () => {
      if (timer !== null) return;
      const wait = Math.max(LIVE_DELAY_MS, last + LIVE_GAP_MS - Date.now());
      timer = window.setTimeout(() => {
        timer = null;
        if (document.visibilityState === "hidden") return;
        last = Date.now();
        reloadFromSignal().catch(documentFailed);
      }, wait);
    };
    window.addEventListener("flowplan:workspace-changed", changed);
    return () => {
      window.removeEventListener("flowplan:workspace-changed", changed);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);
  const save = (next: QueryBlockConfig) => {
    setPages(1);
    onChange?.(serializeQueryConfig(next));
  };
  const current = useDocumentScope(JSON.stringify([pageId, configText, limit]));
  const tick = async (task: QueryTask, checked: boolean) => {
    setTicked((all) => ({ ...all, [task.key]: checked }));
    try {
      if (task.kind === "doc")
        await api("/api/command", { action: "task.update", pageId: task.pageId, rowId: task.rowId, index: task.index, text: task.text, checked });
      else await api("/api/home/action", { action: "task.complete", source: "row", pageId: task.pageId, rowId: task.rowId, done: checked });
    } catch (e) {
      if (!current()) return;
      setTicked((all) => {
        const rest = { ...all };
        delete rest[task.key];
        return rest;
      });
      setError(documentError(e));
      return;
    }
    if (current()) await refresh();
  };
  const heading = config.title || (config.mode === "tasks" ? t("Aufgaben-Abfrage", "Task query") : result?.mode === "items" && result.collection ? result.collection.name : t("Abfrage", "Query"));
  const total = result ? result.total : null;
  return (
    <div className="query-block-inner min-w-[0]" data-mode={config.mode} data-display={config.mode === "items" ? config.display : undefined}>
      <div className="query-block-head flex items-center gap-fixed-8 min-h-fixed-28">
        <span className="query-block-icon inline-flex text-muted-foreground" aria-hidden>
          {config.mode === "tasks" ? <CheckSquare size={16} /> : <FunnelSimple size={16} />}
        </span>
        <span className="query-block-title [font-weight:600] text-foreground wrap-anywhere">{heading}</span>
        {total !== null && result?.configured && <span className="query-block-count text-muted-foreground [font-size:var(--text-md)] whitespace-nowrap">{total === 1 ? t("1 Treffer", "1 match") : t(`${total} Treffer`, `${total} matches`)}</span>}
        <button type="button" className="icon-button query-block-refresh" aria-label={t("Neu laden", "Reload")} title={t("Neu laden", "Reload")} disabled={loading} onClick={refresh}>
          <ArrowsClockwise size={15} />
        </button>
        {editable && (
          <button
            type="button"
            className={`icon-button query-block-gear${open ? " active" : ""}`}
            aria-label={t("Abfrage einstellen", "Configure query")}
            title={t("Abfrage einstellen", "Configure query")}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            <GearSix size={15} />
          </button>
        )}
      </div>
      {open && editable && <QuerySettings key={pageId} pageId={pageId} config={config} onChange={save} onDone={() => setOpen(false)} t={t} />}
      {error && (
        <p className="query-block-error m-[theme(--spacing-fixed-6)_0] text-danger [font-size:var(--text-md)]" role="alert">
          {error}
        </p>
      )}
      <div className="query-block-results mt-fixed-6 min-w-[0]" aria-busy={loading || undefined}>
        {result && <Results config={config} result={result} ticked={ticked} onTick={tick} t={t} />}
        {!result && !error && <p className="query-block-note m-[theme(--spacing-fixed-4)_0] text-muted-foreground [font-size:var(--text-md)]">{t("Wird geladen …", "Loading …")}</p>}
      </div>
      {result?.more && limit < QUERY_BLOCK_MAX && (
        <button type="button" className="text-button query-block-more" onClick={() => setPages((p) => p + 1)}>
          {t("Mehr anzeigen", "Show more")}
        </button>
      )}
    </div>
  );
}

// ---- Results ----

const columnLabel = (key: string, t: T) =>
  isPropKey(key)
    ? propName(key)
    : (new Map([
        ["type", t("Art", "Type")],
        ["space", t("Bereich", "Space")],
        ["tags", t("Tags", "Tags")],
        ["updated", t("Geändert", "Updated")],
        ["created", t("Erstellt", "Created")],
        ["creator", t("Erstellt von", "Created by")],
      ]).get(key) ?? key);
const day = (value: string | null) => {
  if (!value) return "";
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value.replace(" ", "T") : value.length > 10 ? `${value.replace(" ", "T")}Z` : `${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) ? displayDate(date) : value;
};
function cellText(item: QueryItem, key: string, t: T) {
  if (isPropKey(key)) return item.values[propName(key)] ?? "";
  switch (key) {
    case "type":
      return item.type === "record" && item.database ? `${typeName("record", t)} · ${item.database}` : typeName(item.type, t);
    case "space":
      return item.space;
    case "tags":
      return item.tags.map((tag) => `#${tag}`).join(" ");
    case "updated":
      return day(item.updatedAt);
    case "created":
      return day(item.createdAt);
    case "creator":
      return item.creatorName;
    default:
      return "";
  }
}
function groupLabel(config: QueryBlockConfig, key: string, t: T) {
  if (config.mode === "tasks" && config.group === "due")
    return (
      new Map([
        ["overdue", t("Überfällig", "Overdue")],
        ["today", t("Heute", "Today")],
        ["upcoming", t("Demnächst", "Upcoming")],
        ["none", t("Ohne Datum", "No date")],
      ]).get(key) ?? key
    );
  if (!key) return t("Ohne", "None");
  if (config.group === "type") return typeName(key, t);
  if (config.group === "tag") return `#${key}`;
  if (config.group === "updated" || config.group === "created") {
    const date = new Date(`${key}-01T12:00:00Z`);
    return Number.isFinite(date.getTime()) ? date.toLocaleDateString(LOCALE_TAG, { month: "long", year: "numeric" }) : key;
  }
  return key;
}

function Results({
  config,
  result,
  ticked,
  onTick,
  t,
}: {
  config: QueryBlockConfig;
  result: QueryBlockResult;
  ticked: Record<string, boolean>;
  onTick: (task: QueryTask, checked: boolean) => void;
  t: T;
}) {
  if (result.mode === "items" && !result.configured)
    return <p className="query-block-note m-[theme(--spacing-fixed-4)_0] text-muted-foreground [font-size:var(--text-md)]">{t("Wähle eine Sammlung oder lege Filter fest (⚙).", "Choose a collection or set filters (⚙).")}</p>;
  if (result.mode === "items" && result.missing)
    return <p className="query-block-note m-[theme(--spacing-fixed-4)_0] text-muted-foreground [font-size:var(--text-md)]">{t("Die Sammlung gibt es nicht mehr oder sie ist nicht mit dir geteilt.", "The collection no longer exists or is not shared with you.")}</p>;
  const entries = result.mode === "items" ? result.items : result.tasks;
  const notes = (
    <>
      {result.mode === "items" && result.encryptedLeftOut && (
        <p className="query-block-note m-[theme(--spacing-fixed-4)_0] text-muted-foreground [font-size:var(--text-md)]">{t("Ende-zu-Ende-verschlüsselte Bereiche werden nicht durchsucht.", "End-to-end encrypted spaces are not searched.")}</p>
      )}
      {result.capped && <p className="query-block-note m-[theme(--spacing-fixed-4)_0] text-muted-foreground [font-size:var(--text-md)]">{t("Sehr viele Treffer – nicht alle sind sortiert. Grenze die Abfrage weiter ein.", "Very many matches – not all of them are sorted. Narrow the query down.")}</p>}
    </>
  );
  if (!entries.length)
    return (
      <>
        <p className="query-block-note m-[theme(--spacing-fixed-4)_0] text-muted-foreground [font-size:var(--text-md)]">{t("Keine Treffer.", "No matches.")}</p>
        {notes}
      </>
    );
  const groups: (QueryGroup | null)[] = result.groups.length ? result.groups : [null];
  return (
    <>
      {groups.map((group) => {
        const withinGroup = <T extends { group?: string },>(rows: T[]) => group ? rows.filter((row) => row.group === group.key) : rows;
        const tasks = result.mode === "tasks" ? withinGroup(result.tasks) : null;
        const items = result.mode === "items" ? withinGroup(result.items) : [];
        if (!(tasks ?? items).length) return null;
        const body =
          tasks ? (
            <TaskList tasks={tasks} ticked={ticked} onTick={onTick} t={t} />
          ) : (
            <ItemList config={config} items={items} t={t} />
          );
        return group ? (
          <section key={group.key || "\u0000"} className="query-group">
            <h4 className="query-group-title m-[theme(--spacing-fixed-6)_0_theme(--spacing-fixed-2)] text-secondary-text [font-size:var(--text-md)] [font-weight:600] [letter-spacing:0.01em]">
              {isPropKey(config.group) && group.key ? group.label : groupLabel(config, group.key, t)} <span className="query-group-count ml-fixed-4 text-muted-foreground [font-weight:400]">{group.count}</span>
            </h4>
            {body}
          </section>
        ) : (
          <div key="all">{body}</div>
        );
      })}
      {notes}
    </>
  );
}

const href = (item: { pageId: string; rowId?: string | null }) => pageLocationHash({ pageId: item.pageId, ...(!!item.rowId && { rowId: item.rowId }) });

function ItemLink({ item, t }: { item: QueryItem; t: T }) {
  return (
    <a className="query-item-link inline-flex items-center gap-fixed-6 min-w-[0] [text-decoration:none]" href={href(item)}>
      <span className="query-item-icon inline-flex flex-none text-muted-foreground" aria-hidden>
        <PageIcon name={shownPageIcon(item.icon, item.type === "record" ? "document" : item.type)} size={14} />
      </span>
      <span className="query-item-title wrap-anywhere">{item.title || t("Ohne Titel", "Untitled")}</span>
    </a>
  );
}

function ItemList({ config, items, t }: { config: QueryBlockConfig; items: QueryItem[]; t: T }) {
  if (config.display === "table")
    return (
      <div className="query-table-wrap overflow-x-auto max-w-full">
        <table className="query-table w-full border-collapse [font-size:var(--text-md)]">
          <thead>
            <tr>
              <th scope="col">{t("Titel", "Title")}</th>
              {config.columns.map((c) => (
                <th key={c} scope="col">
                  {columnLabel(c, t)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.key}>
                <td>
                  <ItemLink item={item} t={t} />
                </td>
                {config.columns.map((c) => (
                  <td key={c}>{cellText(item, c, t)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  if (config.display === "cards")
    return (
      <ul className="query-cards display-grid grid-cols-[repeat(auto-fill,_minmax(theme(--spacing-fixed-190),_1fr))] gap-fixed-8">
        {items.map((item) => (
          <li key={item.key} className="query-card display-grid [align-content:start] gap-fixed-3 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--surface)] min-w-[0]">
            <ItemLink item={item} t={t} />
            {config.columns.map((c) => {
              const value = cellText(item, c, t);
              return value ? (
                <span key={c} className="query-card-field text-secondary-text [font-size:var(--text-md)] wrap-anywhere">
                  <span className="query-card-label text-muted-foreground">{columnLabel(c, t)}</span> {value}
                </span>
              ) : null;
            })}
          </li>
        ))}
      </ul>
    );
  return (
    <ul className="query-list">
      {items.map((item) => {
        const details = config.columns.map((c) => cellText(item, c, t)).filter(Boolean);
        return (
          <li key={item.key}>
            <ItemLink item={item} t={t} />
            {details.length > 0 && <span className="query-item-meta text-muted-foreground [font-size:var(--text-md)] wrap-anywhere">{details.join(" · ")}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function TaskList({ tasks, ticked, onTick, t }: { tasks: QueryTask[]; ticked: Record<string, boolean>; onTick: (task: QueryTask, checked: boolean) => void; t: T }) {
  const today = localToday();
  return (
    <ul className="query-tasks">
      {tasks.map((task) => {
        const checked = ticked[task.key] ?? task.checked;
        const overdue = !checked && !!task.due && task.due < today;
        return (
          <li key={task.key} className={`query-task flex items-start gap-fixed-8 p-[theme(--spacing-fixed-4)_0] min-w-[0]${checked ? " done" : ""}`}>
            <input
              type="checkbox"
              checked={checked}
              disabled={!task.editable}
              aria-label={checked ? t(`„${task.text}“ als offen markieren`, `Mark “${task.text}” as open`) : t(`„${task.text}“ abhaken`, `Check off “${task.text}”`)}
              title={task.editable ? undefined : t("Du kannst diese Aufgabe nicht ändern.", "You cannot change this task.")}
              onChange={(e) => onTick(task, e.target.checked)}
            />
            <span className="query-task-body display-grid gap-fixed-1 min-w-[0]">
              <span className="query-task-text wrap-anywhere">{task.text || t("Ohne Titel", "Untitled")}</span>
              <span className="query-task-meta flex flex-wrap gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-10)] text-muted-foreground [font-size:var(--text-md)]">
                <a href={href(task)} className="query-task-where">
                  {task.where || t("Ohne Titel", "Untitled")}
                </a>
                {task.due && <span className={`query-task-due${overdue ? " overdue" : ""}`}>{day(task.due)}</span>}
                {task.assignees.length > 0 && <span className="query-task-people">{task.assignees.map((a) => `@${a.name}`).join(", ")}</span>}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

// ---- Settings ----

// A label that is a settings row (heading, collection, query as text) runs
// across, without the margin of the global `label` rule (app/globals.css):
// stacked, the field's flex-basis of 200px became its height (upstream too).
// The query as text takes the filter's width: shrunk to fit, its field wrapped.

function QuerySettings({ pageId, config, onChange, onDone, t }: { pageId: string; config: QueryBlockConfig; onChange: (c: QueryBlockConfig) => void; onDone: () => void; t: T }) {
  const [options, setOptions] = useState<Options | null>(null);
  const loadOptions = useCallback(() => api<Options>(`/api/query-block/options?${new URLSearchParams({ page: pageId })}`), [pageId]);
  useAbortableTask(loadOptions, {
    onSuccess: setOptions,
    onError: (error) => {
      setOptions(null);
      documentFailed(error);
    },
  });
  const set = (patch: Partial<QueryBlockConfig>) => onChange({ ...config, ...patch });
  const setTasks = (patch: Partial<QueryTaskFilter>) => onChange({ ...config, tasks: { ...config.tasks, ...patch } });
  const switchMode = (mode: "items" | "tasks") => {
    if (mode === config.mode) return;
    const fresh = defaultQueryConfig(mode);
    onChange({ ...fresh, title: config.title, limit: config.limit, query: config.query, collection: config.collection, source: config.source, tasks: config.tasks });
  };
  return (
    <div className="query-settings gap-fixed-10 [border-top:theme(--spacing-fixed-1)_solid_var(--border)] [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] [background:var(--surface)] [font-size:var(--text-md)] text-secondary-text" role="group" aria-label={t("Einstellungen der Abfrage", "Query settings")}>
      <div className="query-settings-row flex flex-wrap items-center gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] min-w-[0]">
        <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Zeigt", "Shows")}</span>
        <div className="query-segments inline-flex flex-wrap overflow-hidden">
          <button type="button" aria-pressed={config.mode === "items"} onClick={() => switchMode("items")}>
            {t("Seiten und Einträge", "Pages and records")}
          </button>
          <button type="button" aria-pressed={config.mode === "tasks"} onClick={() => switchMode("tasks")}>
            {t("Aufgaben", "Tasks")}
          </button>
        </div>
      </div>
      <label className="query-settings-row flex flex-row flex-wrap items-center mb-0 gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] min-w-[0]">
        <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Überschrift", "Heading")}</span>
        <HeadingInput value={config.title} placeholder={config.mode === "tasks" ? t("Aufgaben-Abfrage", "Task query") : t("Abfrage", "Query")} onChange={(title) => set({ title })} />
      </label>
      {config.mode === "items" ? <ItemSettings config={config} options={options} set={set} t={t} /> : <TaskSettings config={config} options={options} setTasks={setTasks} t={t} />}
      <div className="query-settings-row flex flex-wrap items-center gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] min-w-[0]">
        <label className="query-settings-field display-grid gap-fixed-3 min-w-[0]">
          <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Sortieren nach", "Sort by")}</span>
          <Select value={config.sort} onChange={(e) => set({ sort: e.target.value })}>
            {(config.mode === "items"
              ? [
                  ["updated", t("Geändert", "Updated")],
                  ["created", t("Erstellt", "Created")],
                  ["title", t("Titel", "Title")],
                  ...config.columns.filter(isPropKey).map((c) => [c, propName(c)]),
                ]
              : [
                  ["due", t("Fälligkeit", "Due date")],
                  ["page", t("Seite", "Page")],
                ]
            ).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        <label className="query-settings-field display-grid gap-fixed-3 min-w-[0]">
          <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Richtung", "Direction")}</span>
          <Select value={config.dir} onChange={(e) => set({ dir: z.enum(["asc", "desc"]).parse(e.target.value) })}>
            <option value="asc">{t("Aufsteigend", "Ascending")}</option>
            <option value="desc">{t("Absteigend", "Descending")}</option>
          </Select>
        </label>
        <label className="query-settings-field display-grid gap-fixed-3 min-w-[0]">
          <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Gruppieren nach", "Group by")}</span>
          <Select value={config.group} onChange={(e) => set({ group: e.target.value })}>
            {(config.mode === "items"
              ? [
                  ["none", t("Nicht gruppieren", "No grouping")],
                  ["tag", t("Tag", "Tag")],
                  ["space", t("Bereich", "Space")],
                  ["type", t("Art", "Type")],
                  ["updated", t("Monat der Änderung", "Month updated")],
                  ["created", t("Monat der Erstellung", "Month created")],
                  ...config.columns.filter(isPropKey).map((c) => [c, propName(c)]),
                ]
              : [
                  ["none", t("Nicht gruppieren", "No grouping")],
                  ["due", t("Fälligkeit", "Due date")],
                  ["page", t("Seite", "Page")],
                  ["space", t("Bereich", "Space")],
                  ["assignee", t("Person", "Person")],
                ]
            ).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        <label className="query-settings-field display-grid gap-fixed-3 min-w-[0]">
          <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Anzahl", "Show")}</span>
          <Select value={String(config.limit)} onChange={(e) => set({ limit: z.literal([10, 25, 50]).parse(Number(e.target.value)) })}>
            {QUERY_LIMITS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <div className="query-settings-actions flex justify-end">
        <button type="button" className="button compact" onClick={onDone}>
          {t("Fertig", "Done")}
        </button>
      </div>
    </div>
  );
}

function ItemSettings({ config, options, set, t }: { config: QueryBlockConfig; options: Options | null; set: (patch: Partial<QueryBlockConfig>) => void; t: T }) {
  const [text, setText] = useState(config.query);
  const [tree, setTree] = useState<BuilderGroup>(() => toBuilder(parseQuery(config.query).node));
  const [asText, setAsText] = useState(() => !builderCanShow(config.query));
  const [extra, setExtra] = useState("");
  const editTree = (next: BuilderGroup) => {
    setTree(next);
    const query = queryText(fromBuilder(next));
    setText(query);
    set({ query });
  };
  const toggleColumn = (key: string, on: boolean) => {
    const columns = on ? [...config.columns.filter((c) => c !== key), key].slice(0, QUERY_COLUMNS_MAX) : config.columns.filter((c) => c !== key);
    set({ columns });
  };
  const properties = [...new Set((options?.taxonomy?.properties ?? []).map((p) => p.name))];
  const propColumns = [...new Set([...properties, ...config.columns.filter(isPropKey).map(propName)])];
  return (
    <>
      <div className="query-settings-row flex flex-wrap items-center gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] min-w-[0]">
        <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Quelle", "Source")}</span>
        <div className="query-segments inline-flex flex-wrap overflow-hidden">
          <button type="button" aria-pressed={config.source === "filter"} onClick={() => set({ source: "filter" })}>
            {t("Filter", "Filters")}
          </button>
          <button type="button" aria-pressed={config.source === "collection"} onClick={() => set({ source: "collection" })}>
            {t("Sammlung", "Collection")}
          </button>
        </div>
      </div>
      {config.source === "collection" ? (
        <label className="query-settings-row flex flex-row flex-wrap items-center mb-0 gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] min-w-[0]">
          <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Sammlung", "Collection")}</span>
          <Select value={config.collection} onChange={(e) => set({ collection: e.target.value })}>
            <option value="">{options && !options.collections.length ? t("Noch keine Sammlungen", "No collections yet") : t("Sammlung wählen …", "Choose a collection …")}</option>
            {(options?.collections ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.icon ? `${c.icon} ${c.name}` : c.name}
              </option>
            ))}
          </Select>
        </label>
      ) : (
        <div className="query-filter display-grid gap-fixed-6 justify-items-start min-w-[0]">
          {!asText && options ? (
            <GroupEditor boot={options} group={tree} depth={0} onChange={editTree} empty={t("Noch keine Bedingung: Füge mindestens eine hinzu, dann zeigt der Block Treffer.", "No condition yet: add at least one and the block shows matches.")} t={t} />
          ) : (
            <label className="query-settings-row flex flex-row flex-wrap items-center mb-0 w-full gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] min-w-[0]">
              <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Abfrage", "Query")}</span>
              <input
                className="query-input"
                value={text}
                maxLength={1000}
                spellCheck={false}
                placeholder={'#Projekt -#Erledigt updated:-7d'}
                onChange={(e) => {
                  setText(e.target.value);
                  set({ query: e.target.value });
                }}
              />
            </label>
          )}
          <button
            type="button"
            className="text-button"
            onClick={() => {
              if (asText && builderCanShow(text)) setTree(toBuilder(parseQuery(text).node));
              setAsText((a) => !a || !builderCanShow(text));
            }}
          >
            {asText ? t("Als Filter bearbeiten", "Edit as filters") : t("Als Text bearbeiten", "Edit as text")}
          </button>
        </div>
      )}
      <div className="query-settings-row flex flex-wrap items-center gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] min-w-[0]">
        <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Darstellung", "Display")}</span>
        <div className="query-segments inline-flex flex-wrap overflow-hidden">
          {(
            [
              ["list", t("Liste", "List")],
              ["table", t("Tabelle", "Table")],
              ["cards", t("Karten", "Cards")],
            ] as const
          ).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={config.display === value} onClick={() => set({ display: value })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <fieldset className="query-columns flex flex-wrap gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-12)] m-[0] p-[0] [border:0] min-w-[0]">
        <legend className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{config.display === "table" ? t("Spalten", "Columns") : t("Angaben", "Details")}</legend>
        {QUERY_BUILTIN_COLUMNS.map((key) => (
          <label key={key} className="checkbox-label mb-0">
            <input type="checkbox" checked={config.columns.includes(key)} onChange={(e) => toggleColumn(key, e.target.checked)} />
            {columnLabel(key, t)}
          </label>
        ))}
        {propColumns.map((name) => (
          <label key={name} className="checkbox-label mb-0">
            <input type="checkbox" checked={config.columns.includes(`prop:${name}`)} onChange={(e) => toggleColumn(`prop:${name}`, e.target.checked)} />
            {name}
          </label>
        ))}
        <form
          className="query-column-add flex gap-fixed-6 flex-[1_1_100%] min-w-[0] mt-fixed-8"
          onSubmit={(e) => {
            e.preventDefault();
            if (extra.trim()) toggleColumn(`prop:${extra.trim()}`, true);
            setExtra("");
          }}
        >
          <input className="query-input" value={extra} maxLength={120} placeholder={t("Eigenschaft eines Eintrags …", "Property of a record …")} aria-label={t("Eigenschaft als Spalte hinzufügen", "Add a property as a column")} onChange={(e) => setExtra(e.target.value)} />
          <button type="submit" className="button compact" disabled={!extra.trim()}>
            {t("Hinzufügen", "Add")}
          </button>
        </form>
      </fieldset>
    </>
  );
}

function TaskSettings({ config, options, setTasks, t }: { config: QueryBlockConfig; options: Options | null; setTasks: (patch: Partial<QueryTaskFilter>) => void; t: T }) {
  const f = config.tasks;
  const members = (options?.members ?? []).filter((m) => m.id !== options?.user.id);
  const tags = [...new Set((options?.taxonomy?.tags ?? []).map((tag) => tag.name))];
  return (
    <div className="query-settings-row flex flex-wrap items-center gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] min-w-[0]">
      <label className="query-settings-field display-grid gap-fixed-3 min-w-[0]">
        <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Status", "Status")}</span>
        <Select value={f.status} onChange={(e) => setTasks({ status: z.enum(["all", "done", "open"]).parse(e.target.value) })}>
          <option value="open">{t("Offen", "Open||task status")}</option>
          <option value="done">{t("Erledigt", "Done||state")}</option>
          <option value="all">{t("Alle", "All")}</option>
        </Select>
      </label>
      <label className="query-settings-field display-grid gap-fixed-3 min-w-[0]">
        <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Fällig", "Due")}</span>
        <Select value={f.due} onChange={(e) => setTasks({ due: z.enum(["any", "dated", "overdue", "range", "today", "undated", "week"]).parse(e.target.value) })}>
          <option value="any">{t("Egal", "Any time")}</option>
          <option value="overdue">{t("Überfällig", "Overdue")}</option>
          <option value="today">{t("Bis heute", "By today")}</option>
          <option value="week">{t("Diese Woche (7 Tage)", "This week (7 days)")}</option>
          <option value="dated">{t("Mit Datum", "With a date")}</option>
          <option value="undated">{t("Ohne Datum", "No date")}</option>
          <option value="range">{t("Zeitraum …", "Date range …")}</option>
        </Select>
      </label>
      {f.due === "range" && (
        <>
          <label className="query-settings-field display-grid gap-fixed-3 min-w-[0]">
            <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Von", "From||range")}</span>
            <DatePart className="query-input" type="date" value={f.from} onChange={(e) => setTasks({ from: e.target.value })} />
          </label>
          <label className="query-settings-field display-grid gap-fixed-3 min-w-[0]">
            <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Bis", "To||range")}</span>
            <DatePart className="query-input" type="date" value={f.to} onChange={(e) => setTasks({ to: e.target.value })} />
          </label>
        </>
      )}
      <label className="query-settings-field display-grid gap-fixed-3 min-w-[0]">
        <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Zugewiesen an", "Assigned to")}</span>
        <Select value={f.assignee} onChange={(e) => setTasks({ assignee: e.target.value })}>
          <option value="any">{t("Alle", "Anyone")}</option>
          <option value="me">{t("Mir", "Me")}</option>
          <option value="none">{t("Niemandem", "Nobody")}</option>
          {f.assignee.length > 10 && !members.some((m) => m.id === f.assignee) && <option value={f.assignee}>{t("Eine Person", "A person")}</option>}
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="query-settings-field display-grid gap-fixed-3 min-w-[0]">
        <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Tag der Seite", "Tag of the page")}</span>
        <Select value={f.tag} onChange={(e) => setTasks({ tag: e.target.value })}>
          <option value="">{t("Egal", "Any")}</option>
          {f.tag && !tags.includes(f.tag) && <option value={f.tag}>#{f.tag}</option>}
          {tags.map((name) => (
            <option key={name} value={name}>
              #{name}
            </option>
          ))}
        </Select>
      </label>
      <label className="query-settings-field display-grid gap-fixed-3 min-w-[0]">
        <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Wo", "Where")}</span>
        <Select value={f.scope} onChange={(e) => setTasks({ scope: z.enum(["page", "space", "this", "workspace"]).parse(e.target.value), scopeId: "" })}>
          <option value="workspace">{t("Im ganzen Arbeitsbereich", "Whole workspace")}</option>
          <option value="this">{t("Diese Seite und Unterseiten", "This page and sub-pages")}</option>
          <option value="space">{t("In einem Bereich", "In a space")}</option>
          <option value="page">{t("Unter einer Seite", "Below a page")}</option>
        </Select>
      </label>
      {(f.scope === "space" || f.scope === "page") && (
        <label className="query-settings-field display-grid gap-fixed-3 min-w-[0]">
          <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{f.scope === "space" ? t("Bereich", "Space") : t("Seite", "Page")}</span>
          <Select value={f.scopeId} onChange={(e) => setTasks({ scopeId: e.target.value })}>
            <option value="">{t("Wählen …", "Choose …")}</option>
            {(f.scope === "space" ? (options?.spaces ?? []).map((s) => ({ id: s.id, title: s.name })) : (options?.pages ?? [])).map((p) => (
              <option key={p.id} value={p.id}>
                {p.title || t("Ohne Titel", "Untitled")}
              </option>
            ))}
          </Select>
        </label>
      )}
      <label className="query-settings-field display-grid gap-fixed-3 min-w-[0]">
        <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Priorität", "Priority")}</span>
        <Select value={f.priority} onChange={(e) => setTasks({ priority: z.enum(["any", "high", "low", "medium"]).parse(e.target.value) })}>
          <option value="any">{t("Egal", "Any")}</option>
          <option value="high">{t("Hoch", "High")}</option>
          <option value="medium">{t("Mittel", "Medium")}</option>
          <option value="low">{t("Niedrig", "Low")}</option>
        </Select>
      </label>
      <label className="query-settings-field display-grid gap-fixed-3 min-w-[0]">
        <span className="query-settings-label [font-size:var(--text-sm)] [font-weight:600] text-secondary-text">{t("Aus", "From||source")}</span>
        <Select value={f.sources} onChange={(e) => setTasks({ sources: z.enum(["all", "databases", "documents"]).parse(e.target.value) })}>
          <option value="all">{t("Dokumenten und Datenbanken", "Documents and databases")}</option>
          <option value="documents">{t("Nur Dokumenten", "Documents only")}</option>
          <option value="databases">{t("Nur Aufgaben-Datenbanken", "Task databases only")}</option>
        </Select>
      </label>
    </div>
  );
}

// Read-only views outside the editor (modules/documents/ui/read-only-document.tsx):
// the results for whoever looks, without settings.
export function mountQueryBlock(element: HTMLElement, pageId: string) {
  const root = createRoot(element);
  element.classList.add("query-block");
  root.render(
    <LocaleProvider locale={PAGE_LOCALE}>
      <QueryBlockView pageId={pageId} config={element.dataset.queryBlock || ""} editable={false} />
    </LocaleProvider>,
  );
  return { destroy: () => root.unmount() };
}

// The heading as typed (#1344): the saved config trims it, which would take
// the space away before the next word. What is typed stays while the field
// has the focus; the saved, trimmed value comes back on blur.
function HeadingInput({ value, placeholder, onChange }: { value: string; placeholder: string; onChange: (value: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      className="query-input"
      value={draft ?? value}
      maxLength={120}
      placeholder={placeholder}
      onFocus={() => setDraft(value)}
      onBlur={() => setDraft(null)}
      onChange={(e) => {
        setDraft(e.target.value);
        onChange(e.target.value);
      }}
    />
  );
}
