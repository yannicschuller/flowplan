"use client";
// Dashboard pages: a grid of tiles (lib/dashboard-schema.ts) with data the
// server computes per person (lib/dashboard.ts). Editors switch to edit
// mode to add, configure, resize and reorder tiles (drag or menu); viewers
// only read.
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { loadView } from "@/components/load-view";
import { ViewBoundary } from "@/components/view-fallback";
import {
  ArrowDown,
  ArrowUp,
  ArrowsOutLineHorizontal,
  Bell,
  CheckSquare,
  DotsSixVertical,
  DotsThree,
  Fire,
  PencilSimple,
  Plus,
  Sparkle,
  Trash,
} from "@phosphor-icons/react";
import { useT } from "./i18n";
import { NumberInput } from "./number-field";
import { LoadState } from "./load-state";
import { useMasonry } from "./use-masonry";
import { ApiError, Modal, PageIcon, api } from "./ui";
import { showUndo } from "./toast";
import { useWorkspaceChanges } from "./use-workspace-changes";
import { Select } from "./select";
import { TagSymbol } from "./tag-symbol";
import { TileLookFields, lookFromDraft, type LookDraft } from "./tile-look-fields";
import { FlowletMenu } from "./flowlet-menu";
import type { FlowletMenuState } from "./flowlet-block";
import { FlowletSelect, newPlacement, useSurfaceBlocks } from "./flowlet-picker";
import { ContextMenu, type ContextMenuItem } from "./context-menu";
import { useAiAvailability, useAiBlockedHint } from "./ai-context";
import { currentStreak, localDay } from "./journal-view";
import { localToday } from "@/lib/task-due";
import { dueDay } from "@/lib/task-order";
import { deviceZone } from "@/lib/person-day";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { ChartMeasures, type ChartMeasure } from "./chart-measures";
import { LinksFields, LinksTile } from "./dashboard-links";
import { compactLook, tileColor } from "@/lib/tile-look";
import { chartGroupField, chartNumberField } from "@/lib/database-chart";
import { pageLocationHash } from "@/lib/page-location";
import { tileTypes, tileSizes, type Tile, type TileLink, type TileSize, type TileType } from "@/lib/dashboard-schema";
import type { DashboardSources } from "@/lib/dashboard";
import type { DatabaseData } from "./database-view";
import type { Field, Page, Role, Row, User, View } from "@/lib/types";
import { shownPageIcon } from "@/lib/page-link-icons";

const DatabaseView = dynamic(() => loadView(() => import("./database-view")), { ssr: false });
const FlowletHost = dynamic(() => loadView(() => import("./flowlet-host").then((m) => ({ default: m.FlowletHost }))), { ssr: false });
const DatabaseChart = dynamic(() => loadView(() => import("./database-chart")), { ssr: false });
// "Mit KI erstellen" (#1277): loaded when opened.
const DashboardAiDialog = dynamic(() => loadView(() => import("./dashboard-ai").then((m) => m.DashboardAiDialog)), { ssr: false });

export type DashboardPayload = {
  tiles: Tile[];
  data: Record<string, TileData>;
  sources?: DashboardSources;
};
type Unavailable = { available: false };
type TileData =
  | Unavailable
  | ({ available: true } & Partial<{
      title: string;
      view: string | View;
      viewName: string;
      role: Role | null;
      formatted: string;
      value: number | null;
      source: string;
      field: string;
      records: number;
      target: number | null;
      targetText: string;
      progress: number | null;
      fields: Field[];
      rows: Row[];
      related: Record<string, Row[]>;
      schemas: Record<string, Field[]>;
      sprints: { id: string; name: string }[];
      journalId: string;
      days: { id: string; date: string; written: boolean; excerpt: string }[];
      tasks: { pageId: string; rowId: string | null; index: number; text: string; due: string | null; dueAt?: string | null; title: string; icon: string }[];
      pages: { id: string; title: string; icon: string; kind: string; updated_at: string }[];
      unread: number;
      html: string;
      // Links to pages this person may not read (editors only).
      hidden: number;
    }>);

const newId = () => Math.random().toString(36).slice(2, 10);

export default function DashboardView({
  pageId,
  dashboard,
  editable,
  userId,
  members,
  pages,
  onRefresh,
  onError,
}: {
  pageId: string;
  dashboard: DashboardPayload;
  editable: boolean;
  userId: string;
  members: User[];
  pages: Page[];
  onRefresh: () => Promise<unknown>;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [tiles, setTiles] = useState<Tile[]>(dashboard.tiles);
  const [editing, setEditing] = useState(false),
    [configuring, setConfiguring] = useState<Tile | null>(null),
    [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null),
    [dragged, setDragged] = useState<string | null>(null),
    [saving, setSaving] = useState(false),
    [aiOpen, setAiOpen] = useState(false),
    // The actions of the Flowlets that run, by tile (#1730).
    [flowletMenus, setFlowletMenus] = useState<Record<string, FlowletMenuState | null>>({});
  // "Mit KI erstellen" (#1277): only where the feature "dashboards" is on
  // for this person; disabled with a hint when the AI may not read the page.
  const ai = useAiAvailability("dashboards", pageId);
  const aiBlocked = useAiBlockedHint();
  // The server's tiles win whenever they change (reload, someone else saved).
  useEffect(() => setTiles(dashboard.tiles), [dashboard.tiles]);
  const typeNames: Record<TileType, string> = {
    view: t("Datenbankansicht", "Database view"),
    number: t("Kennzahl", "Metric"),
    chart: t("Diagramm", "Chart"),
    journal: t("Journal-Serie", "Journal streak"),
    tasks: t("Meine fälligen Aufgaben", "My due tasks"),
    recent: t("Zuletzt geändert", "Recently changed"),
    text: t("Text", "Text"),
    links: t("Seitenlinks", "Page links"),
    flowlet: "Flowlet",
  };
  const sizeNames: Record<TileSize, string> = {
    small: t("Klein", "Small"),
    medium: t("Mittel", "Medium"),
    large: t("Groß", "Large"),
    full: t("Volle Breite", "Full width"),
  };
  // What is there by now, for the undo of an earlier change.
  const latest = useRef(tiles);
  useEffect(() => {
    latest.current = tiles;
  }, [tiles]);
  async function save(next: Tile[]) {
    const previous = latest.current;
    setTiles(next);
    setSaving(true);
    try {
      await api("/api/command", { action: "dashboard.save", pageId, tiles: next });
      await onRefresh();
      return true;
    } catch (error) {
      setTiles(previous);
      onError((error as Error).message);
      return false;
    } finally {
      setSaving(false);
    }
  }
  // Tiles that go, with everything set up in them, are offered back: a
  // removed one among those there by then.
  async function removeTile(tile: Tile) {
    const at = tiles.indexOf(tile);
    const name = tile.title || defaultTitle(tile, dashboard.data[tile.id], typeNames);
    if (await save(tiles.filter((x) => x.id !== tile.id))) showUndo(t(`Kachel „${name}“ entfernt.`, `Tile “${name}” removed.`), () => save([...latest.current.slice(0, at), tile, ...latest.current.slice(at)]));
  }
  async function replaceTiles(next: Tile[]) {
    const previous = tiles;
    if ((await save(next)) && previous.length) showUndo(t("Kacheln ersetzt.", "Tiles replaced."), () => save(previous));
  }
  const move = (from: number, to: number) => {
    if (to < 0 || to >= tiles.length || from === to) return;
    const next = [...tiles];
    const [tile] = next.splice(from, 1);
    next.splice(to, 0, tile);
    void save(next);
  };
  const canEdit = editable && editing;
  const titleOf = (tile: Tile) => tile.title || defaultTitle(tile, dashboard?.data[tile.id], typeNames);
  // Short tiles next to a tall one fill the gap below them (#218).
  const gridRef = useMasonry();
  const menuTile = menu && tiles.find((tile) => tile.id === menu.id);
  const menuIndex = menuTile ? tiles.indexOf(menuTile) : -1;
  return (
    <div className="dashboard">
      {editable && (
        <div className="dashboard-toolbar">
          {ai !== "hidden" && tiles.length > 0 && (
            <button
              type="button"
              className="button compact"
              disabled={ai === "blocked" || saving}
              title={ai === "blocked" ? aiBlocked : undefined}
              onClick={() => setAiOpen(true)}
            >
              <Sparkle size={14} aria-hidden="true" /> {t("Mit KI erstellen", "Create with AI")}
            </button>
          )}
          {editing && (
            <button
              type="button"
              className="button compact"
              onClick={() => setConfiguring({ id: newId(), type: "text", size: "medium", title: "", text: "" })}
            >
              <Plus size={14} /> {t("Kachel hinzufügen", "Add tile")}
            </button>
          )}
          <button
            type="button"
            className={`button compact${editing ? " primary" : ""}`}
            disabled={saving}
            onClick={() => setEditing(!editing)}
          >
            {editing ? t("Fertig", "Done") : <><PencilSimple size={14} /> {t("Bearbeiten", "Edit")}</>}
          </button>
        </div>
      )}
      {!tiles.length && (
        <div className="dashboard-empty">
          <p>{t("Dieses Dashboard hat noch keine Kacheln.", "This dashboard has no tiles yet.")}</p>
          {editable && (
            <div className="dashboard-empty-actions">
              <button
                type="button"
                className="button primary"
                onClick={() => {
                  setEditing(true);
                  setConfiguring({ id: newId(), type: "text", size: "medium", title: "", text: "" });
                }}
              >
                <Plus size={14} /> {t("Erste Kachel hinzufügen", "Add the first tile")}
              </button>
              {ai !== "hidden" && (
                <button
                  type="button"
                  className="button"
                  disabled={ai === "blocked"}
                  title={ai === "blocked" ? aiBlocked : undefined}
                  onClick={() => setAiOpen(true)}
                >
                  <Sparkle size={14} aria-hidden="true" /> {t("Mit KI erstellen", "Create with AI")}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <div className={`dashboard-grid${canEdit ? " editing" : ""}`} ref={gridRef}>
        {tiles.map((tile, index) => (
          <section
            key={tile.id}
            className={`dashboard-tile size-${tile.size} type-${tile.type}${lookClass(tile, dashboard.data[tile.id])}${dragged === tile.id ? " dragging" : ""}`}
            aria-label={tile.title || typeNames[tile.type]}
            draggable={canEdit}
            onDragStart={(e) => {
              if (!canEdit) return;
              setDragged(tile.id);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", tile.id);
            }}
            onDragEnd={() => setDragged(null)}
            onDragOver={(e) => {
              if (canEdit && dragged && dragged !== tile.id) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const from = tiles.findIndex((x) => x.id === dragged);
              setDragged(null);
              if (from >= 0) move(from, index);
            }}
          >
            <header className="dashboard-tile-header">
              {canEdit && <DotsSixVertical size={16} className="dashboard-grip" aria-hidden="true" />}
              {tile.type === "number" && tile.look?.icon && <TagSymbol icon={tile.look.icon} size={18} />}
              <h2>{titleOf(tile)}</h2>
              {tile.type === "flowlet" && !canEdit && <FlowletMenu menu={flowletMenus[tile.id] ?? null} />}
              {canEdit && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t(`Kachel-Menü: ${titleOf(tile)}`, `Tile menu: ${titleOf(tile)}`)}
                  aria-haspopup="menu"
                  aria-expanded={menu?.id === tile.id}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setMenu({ id: tile.id, x: rect.left, y: rect.bottom + 4 });
                  }}
                >
                  <DotsThree size={18} />
                </button>
              )}
            </header>
            <div className="dashboard-tile-body">
              {/* One tile that fails leaves the others standing (#47). */}
              <ViewBoundary>
                <TileBody
                  pageId={pageId}
                  editable={editable}
                  tile={tile}
                  data={dashboard.data[tile.id]}
                  userId={userId}
                  members={members}
                  pages={pages}
                  onError={onError}
                  onFlowletMenu={(menu) => setFlowletMenus((all) => ({ ...all, [tile.id]: menu }))}
                />
              </ViewBoundary>
            </div>
          </section>
        ))}
      </div>
      {menu && menuTile && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={t("Kachel-Menü", "Tile menu")}
          onClose={() => setMenu(null)}
          items={[
            { icon: <PencilSimple size={16} />, label: t("Einstellen …", "Configure …"), run: () => setConfiguring(menuTile) },
            "separator",
            ...tileSizes.map(
              (size): ContextMenuItem => ({
                icon: <ArrowsOutLineHorizontal size={16} />,
                label: sizeNames[size],
                checked: menuTile.size === size,
                run: () => menuTile.size !== size && void save(tiles.map((x) => (x.id === menuTile.id ? { ...x, size } : x))),
              }),
            ),
            "separator",
            { icon: <ArrowUp size={16} />, label: t("Nach vorne", "Move earlier"), disabled: menuIndex <= 0, run: () => move(menuIndex, menuIndex - 1) },
            { icon: <ArrowDown size={16} />, label: t("Nach hinten", "Move later"), disabled: menuIndex >= tiles.length - 1, run: () => move(menuIndex, menuIndex + 1) },
            "separator",
            { icon: <Trash size={16} />, label: t("Entfernen", "Remove"), danger: true, run: () => void removeTile(menuTile) },
          ]}
        />
      )}
      {aiOpen && (
        <DashboardAiDialog
          pageId={pageId}
          current={tiles}
          sources={dashboard.sources || { databases: [], journals: [] }}
          typeNames={typeNames}
          sizeNames={sizeNames}
          onClose={() => setAiOpen(false)}
          onError={onError}
          onApply={(next) => {
            setAiOpen(false);
            void replaceTiles(next);
          }}
        />
      )}
      {configuring && (
        <TileEditor
          pageId={pageId}
          initial={configuring}
          hiddenLinks={hiddenLinks(dashboard.data[configuring.id])}
          isNew={!tiles.some((x) => x.id === configuring.id)}
          sources={dashboard.sources || { databases: [], journals: [] }}
          pages={pages}
          typeNames={typeNames}
          sizeNames={sizeNames}
          onClose={() => setConfiguring(null)}
          onSave={(tile) => {
            setConfiguring(null);
            const exists = tiles.some((x) => x.id === tile.id);
            void save(exists ? tiles.map((x) => (x.id === tile.id ? tile : x)) : [...tiles, tile]);
          }}
        />
      )}
    </div>
  );
}

// A number too wide for its tile is written smaller, never cut off. Follows
// the tile's width and the font once it is there.
function fitValue(value: HTMLElement | null) {
  const box = value?.parentElement;
  if (!value || !box) return;
  const fit = () => {
    value.style.fontSize = "";
    const need = value.scrollWidth,
      have = value.clientWidth;
    if (have > 0 && need > have) value.style.fontSize = `${Math.floor(parseFloat(getComputedStyle(value).fontSize) * (have / need) * 10) / 10}px`;
  };
  fit();
  if (typeof ResizeObserver === "undefined") return;
  // Watching the width only: the fitted size changes the height.
  let width = box.clientWidth;
  const observer = new ResizeObserver(() => {
    if (box.clientWidth === width) return;
    width = box.clientWidth;
    fit();
  });
  observer.observe(box);
  let gone = false;
  void document.fonts?.ready.then(() => !gone && fit());
  return () => {
    gone = true;
    observer.disconnect();
  };
}

const hiddenLinks = (data: TileData | undefined) => (data?.available && data.hidden) || 0;

// The colour of a metric tile (#1809): its own or the one its value asks for.
function lookClass(tile: Tile, data: TileData | undefined) {
  if (tile.type !== "number" || !data?.available) return "";
  const color = tileColor(tile.look, data.value);
  return color ? ` colored opt-${color}` : "";
}

function defaultTitle(tile: Tile, data: TileData | undefined, names: Record<TileType, string>) {
  if (data?.available && data.title && (tile.type === "view" || tile.type === "chart" || tile.type === "journal"))
    return tile.type === "view" && data.viewName ? `${data.title} · ${data.viewName}` : data.title;
  if (tile.type === "flowlet" && tile.label) return tile.label;
  return names[tile.type];
}

function Unavailable() {
  const t = useT();
  return <p className="dashboard-muted">{t("Nicht verfügbar – keine Berechtigung oder Quelle entfernt.", "Not available – no permission or the source was removed.")}</p>;
}

function TileBody({
  pageId,
  editable,
  tile,
  data,
  userId,
  members,
  pages,
  onError,
  onFlowletMenu,
}: {
  pageId: string;
  editable: boolean;
  tile: Tile;
  data: TileData | undefined;
  userId: string;
  members: User[];
  pages: Page[];
  onError: (message: string) => void;
  onFlowletMenu: (menu: FlowletMenuState | null) => void;
}) {
  const t = useT();
  if (!data || !data.available) return <Unavailable />;
  switch (tile.type) {
    // Its state and its data sources are saved apart from the tiles, so a
    // save of the dashboard never undoes them (lib/dashboard.ts).
    case "flowlet":
      return (
        <FlowletHost
          pageId={pageId}
          blockId={tile.id}
          placement={tile}
          surface="dashboard"
          onMenu={onFlowletMenu}
          editable={editable}
          onSave={async (patch) => {
            try {
              await api("/api/command", { action: "dashboard.flowlet", pageId, tileId: tile.id, ...patch });
            } catch (error) {
              onError((error as Error).message);
            }
          }}
        />
      );
    case "text":
      return data.html ? (
        <div className="dashboard-text" dangerouslySetInnerHTML={{ __html: data.html }} />
      ) : (
        <p className="dashboard-muted">{t("Noch kein Text.", "No text yet.")}</p>
      );
    case "number": {
      const from = [data.source, data.view as string, data.field].filter(Boolean).join(" · ");
      return (
        <div className="dashboard-number">
          {/* The records that were counted: the tile's view with its filters (#1826). */}
          <a key={data.formatted} className="dashboard-value" ref={fitValue} href={`/${pageLocationHash({ pageId: tile.source, viewId: data.view ? tile.view : undefined })}`}>
            {data.formatted}
          </a>
          {tile.target !== null && (
            <>
              <div
                className="dashboard-progress"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round((data.progress || 0) * 100)}
              >
                <span style={{ width: `${(data.progress || 0) * 100}%` }} />
              </div>
              <small>
                {t("Ziel", "Target")}: {data.targetText ?? tile.target.toLocaleString(LOCALE_TAG)} · {Math.round((data.progress || 0) * 100)} %
              </small>
            </>
          )}
          {!tile.look?.hideSource && <small className="dashboard-muted" title={from}>{from}</small>}
        </div>
      );
    }
    case "chart":
      return data.view && data.fields && data.rows ? (
        <div className="dashboard-chart">
          <DatabaseChart
            view={data.view as View}
            version={0}
            fields={data.fields}
            rows={data.rows}
            related={data.related || {}}
            members={members}
            schemas={data.schemas}
            sprints={data.sprints}
            editable={false}
            valuesFolded
            onSave={async () => undefined}
            onOpenRow={(row) => {
              location.hash = `page=${tile.source}&row=${row}`;
            }}
          />
        </div>
      ) : (
        <Unavailable />
      );
    case "journal":
      return <JournalTile tile={tile} data={data} />;
    case "tasks": {
      const today = localToday();
      // A date with a time: the day it falls on here.
      const zone = deviceZone() ?? "UTC";
      const due = (data.tasks || []).map((task) => (task.dueAt ? { ...task, due: dueDay(task.dueAt, zone) } : task)).filter((task) => task.due && task.due <= today);
      if (!due.length) return <p className="dashboard-muted">{t("Nichts fällig – alles erledigt.", "Nothing due – all done.")}</p>;
      return (
        <ul className="dashboard-list">
          {due.slice(0, 12).map((task) => (
            <li key={`${task.pageId}-${task.rowId}-${task.index}`}>
              <CheckSquare size={16} aria-hidden="true" />
              <a href={task.rowId ? `/#page=${task.pageId}&row=${task.rowId}` : `/#page=${task.pageId}`}>
                {task.text || t("Ohne Text", "No text")}
              </a>
              <small className={task.due! < today ? "dashboard-overdue" : "dashboard-muted"}>
                {task.due! < today ? t("Überfällig", "Overdue") : t("Heute", "Today")} · {task.title}
              </small>
            </li>
          ))}
          {due.length > 12 && (
            <li>
              <a href="/#tasks">{t("Alle Aufgaben", "All tasks")} ({due.length})</a>
            </li>
          )}
        </ul>
      );
    }
    case "recent":
      return (
        <>
          <a className="dashboard-inbox" href="/#inbox">
            <Bell size={16} aria-hidden="true" />
            {data.unread
              ? data.unread === 1 ? t("1 ungelesene Benachrichtigung", "1 unread notification") : t(`${data.unread} ungelesene Benachrichtigungen`, `${data.unread} unread notifications`)
              : t("Posteingang gelesen", "Inbox read")}
          </a>
          <ul className="dashboard-list">
            {(data.pages || []).map((page) => (
              <li key={page.id}>
                <PageIcon name={shownPageIcon(page.icon, page.kind)} size={16} />
                <a href={`/#page=${page.id}`}>{page.title || t("Ohne Titel", "Untitled")}</a>
                <small className="dashboard-muted">{shortDate(page.updated_at)}</small>
              </li>
            ))}
          </ul>
        </>
      );
    case "links":
      return <LinksTile links={tile.links} shown={data.pages || []} hidden={data.hidden} pages={pages} editing={editable} />;
    case "view":
      return <ViewTile tile={tile} data={data} userId={userId} members={members} pages={pages} onError={onError} />;
  }
}

function shortDate(value: string) {
  const date = new Date(value.includes("T") ? value : value.replace(" ", "T") + "Z");
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat(LOCALE_TAG, { day: "numeric", month: "short" }).format(date);
}

function JournalTile({ tile, data }: { tile: Extract<Tile, { type: "journal" }>; data: TileData }) {
  const t = useT();
  if (!data.available) return <Unavailable />;
  const today = localDay();
  const days = data.days || [];
  const streak = currentStreak(new Set(days.filter((d) => d.written).map((d) => d.date)), today);
  const entry = days.find((d) => d.date === today);
  return (
    <div className="dashboard-journal">
      <div className="dashboard-number">
        <span className="dashboard-value">
          <Fire size={26} weight="fill" aria-hidden="true" /> {streak}
        </span>
        <small className="dashboard-muted">{streak === 1 ? t("Tag in Folge", "day in a row") : t("Tage in Folge", "days in a row")}</small>
      </div>
      {entry ? (
        <a className="dashboard-entry" href={`/#page=${entry.id}`}>
          <strong>{t("Heutiger Eintrag", "Today's entry")}</strong>
          <span>{entry.excerpt || t("Noch leer – jetzt schreiben", "Still empty – write now")}</span>
        </a>
      ) : (
        <a className="button compact" href={`/#page=${tile.source}`}>
          {t("Heute schreiben", "Write today")}
        </a>
      )}
    </div>
  );
}

// A view of a database: loaded like the page itself (the server checks
// access and hides private records), showing only the chosen view.
function ViewTile({
  tile,
  data,
  userId,
  members,
  pages,
  onError,
}: {
  tile: Extract<Tile, { type: "view" }>;
  data: TileData;
  userId: string;
  members: User[];
  pages: Page[];
  onError: (message: string) => void;
}) {
  const t = useT();
  const [source, setSource] = useState<(DatabaseData & { page: Page; role: Role }) | null>(null),
    [failed, setFailed] = useState<unknown>(null);
  const alive = useRef(true);
  async function load() {
    try {
      const next = await api<DatabaseData & { page: Page; role: Role }>(`/api/pages/${tile.source}`);
      if (!alive.current) return;
      setSource(next);
      setFailed(null);
    } catch (error) {
      // Offline or the server restarting: what is shown stays.
      if (alive.current && (!source || (error instanceof ApiError && [403, 404, 423].includes(error.status)))) setFailed(error);
    }
  }
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tile.source]);
  // Records, properties and views changed elsewhere.
  useWorkspaceChanges(() => void load(), [tile.source]);
  if (!data.available || (failed instanceof ApiError && [403, 404, 423].includes(failed.status))) return <Unavailable />;
  if (failed !== null || !source || !source.database)
    return (
      <LoadState size="sm" error={failed} onRetry={() => void load()}>
        <p className="dashboard-muted">{t("Ansicht wird geöffnet …", "Opening view …")}</p>
      </LoadState>
    );
  const chosen = source.database.views.filter((v) => v.id === (data.view || tile.view) && v.type !== "form");
  const views = chosen.length ? chosen : source.database.views.filter((v) => v.type !== "form").slice(0, 1);
  return (
    <div className="dashboard-view-embed">
      <DatabaseView
        key={`${tile.source}-${views[0]?.id}`}
        data={{ ...source, database: { ...source.database, views } }}
        page={source.page}
        userId={userId}
        members={members}
        pages={pages}
        editable={tile.interactive && source.role !== "viewer" && !source.page.locked}
        viewEditable={false}
        allowFieldChanges={false}
        mutate={async (body) => {
          const result = await api("/api/command", body);
          await load();
          return result;
        }}
        onRefresh={load}
        onError={onError}
      />
    </div>
  );
}

function TileEditor({
  pageId,
  initial,
  hiddenLinks,
  isNew,
  sources,
  pages,
  typeNames,
  sizeNames,
  onClose,
  onSave,
}: {
  pageId: string;
  pages: Page[];
  initial: Tile;
  hiddenLinks: number;
  isNew: boolean;
  sources: DashboardSources;
  typeNames: Record<TileType, string>;
  sizeNames: Record<TileSize, string>;
  onClose: () => void;
  onSave: (tile: Tile) => void;
}) {
  const t = useT();
  // One flat draft for every type; only the fields of the chosen type are kept.
  const [draft, setDraft] = useState<Record<string, unknown>>({
    source: "",
    view: "",
    aggregate: "count",
    field: "",
    target: null,
    kind: "bar",
    xField: "",
    yField: "",
    interactive: false,
    limit: 6,
    text: "",
    links: [{ page: "", label: "" }],
    pluginId: "",
    blockType: "",
    label: "",
    bindings: "",
    data: "null",
    ...initial,
  });
  const set = (patch: Record<string, unknown>) => setDraft((d) => ({ ...d, ...patch }));
  const type = draft.type as TileType;
  const database = sources.databases.find((d) => d.id === draft.source);
  const numberFields = (database?.fields || []).filter((f) => chartNumberField(f as Field));
  const groupFields = (database?.fields || []).filter((f) => chartGroupField(f as Field));
  const needsDatabase = type === "view" || type === "number" || type === "chart";
  const flowlets = useSurfaceBlocks(pageId, "dashboard");
  const ready =
    (type !== "flowlet" || !!draft.pluginId) &&
    (needsDatabase ? !!database : true) &&
    (type !== "journal" || sources.journals.some((j) => j.id === draft.source)) &&
    (type !== "links" || hiddenLinks > 0 || (draft.links as TileLink[]).some((l) => l.page)) &&
    (type !== "number" || draft.aggregate === "count" || !!draft.field);
  // More than one series (#1812): further values or a property, not both.
  const measures = (draft.measures as ChartMeasure[] | undefined) ?? [];
  const seriesField = groupFields.some((f) => f.id === draft.seriesField && f.id !== draft.xField) ? String(draft.seriesField) : "";
  const stacks = (draft.kind === "bar" || draft.kind === "horizontal") && (draft.aggregate === "count" || draft.aggregate === "sum");
  function build(): Tile {
    const look = compactLook(lookFromDraft((draft.look as LookDraft | undefined) ?? {}));
    const base = { id: String(draft.id), size: draft.size as TileSize, title: String(draft.title || "").slice(0, 120) };
    switch (type) {
      case "view":
        return { ...base, type, source: String(draft.source), view: String(draft.view), interactive: !!draft.interactive };
      case "number":
        return {
          ...base,
          type,
          source: String(draft.source),
          view: String(draft.view),
          aggregate: draft.aggregate as "count",
          field: draft.aggregate === "count" ? "" : String(draft.field),
          target: typeof draft.target === "number" && Number.isFinite(draft.target) ? draft.target : null,
          ...(look ? { look } : {}),
        };
      case "chart":
        return {
          ...base,
          type,
          source: String(draft.source),
          view: String(draft.view),
          kind: draft.kind as "bar",
          xField: String(draft.xField),
          aggregate: draft.aggregate as "count",
          yField: draft.aggregate === "count" ? "" : String(draft.yField),
          ...(draft.kind === "donut" ? {} : measures.length ? { measures } : seriesField ? { seriesField, ...(stacks && draft.seriesMode === "stacked" ? { seriesMode: "stacked" as const } : {}) } : {}),
        };
      case "journal":
        return { ...base, type, source: String(draft.source) };
      case "tasks":
        return { ...base, type };
      case "recent":
        return { ...base, type, limit: Math.max(1, Math.min(20, Number(draft.limit) || 6)) };
      case "text":
        return { ...base, type, text: String(draft.text || "") };
      case "links":
        return { ...base, type, links: (draft.links as TileLink[]).filter((l) => l.page).map((l) => ({ page: l.page, label: l.label.trim() })) };
      case "flowlet":
        return { ...base, type, pluginId: String(draft.pluginId), blockType: String(draft.blockType), label: String(draft.label), bindings: String(draft.bindings), data: String(draft.data) };
    }
  }
  const aggregates: [string, string][] = [
    ["count", t("Anzahl Einträge", "Number of records")],
    ["sum", t("Summe", "Sum")],
    ["average", t("Mittelwert", "Average")],
    ["min", t("Minimum", "Minimum")],
    ["max", t("Maximum", "Maximum")],
  ];
  return (
    <Modal sheet open onClose={onClose} title={isNew ? t("Kachel hinzufügen", "Add tile") : t("Kachel einstellen", "Configure tile")}>
      <form
        className="dashboard-editor"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onSave(build());
        }}
      >
        <label>
          {t("Art", "Type")}
          <Select value={type} onChange={(e) => set({ type: e.target.value, source: "", view: "", field: "", xField: "", yField: "", measures: undefined, seriesField: undefined, seriesMode: undefined })}>
            {/* Flowlets only where one is made for dashboards. */}
            {tileTypes.filter((kind) => kind !== "flowlet" || type === "flowlet" || !!flowlets?.length).map((kind) => (
              <option key={kind} value={kind}>
                {typeNames[kind]}
              </option>
            ))}
          </Select>
        </label>
        <label>
          {t("Titel (optional)", "Title (optional)")}
          <input value={String(draft.title || "")} maxLength={120} onChange={(e) => set({ title: e.target.value })} />
        </label>
        <label>
          {t("Größe", "Size")}
          <Select value={String(draft.size)} onChange={(e) => set({ size: e.target.value })}>
            {tileSizes.map((size) => (
              <option key={size} value={size}>
                {sizeNames[size]}
              </option>
            ))}
          </Select>
        </label>
        {needsDatabase && (
          <>
            <label>
              {t("Datenbank", "Database")}
              <Select value={String(draft.source)} onChange={(e) => set({ source: e.target.value, view: "", field: "", xField: "", yField: "", measures: undefined, seriesField: undefined, seriesMode: undefined })}>
                <option value="">{t("Auswählen …", "Choose …")}</option>
                {sources.databases.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title || t("Ohne Titel", "Untitled")}
                  </option>
                ))}
              </Select>
            </label>
            {!sources.databases.length && (
              <p className="dashboard-muted">{t("Keine Datenbank, die du lesen kannst.", "No database you can read.")}</p>
            )}
            {database && (
              <label>
                {type === "view" ? t("Ansicht", "View") : t("Filter einer Ansicht", "Filters of a view")}
                <Select value={String(draft.view)} onChange={(e) => set({ view: e.target.value })}>
                  <option value="">{type === "view" ? t("Erste Ansicht", "First view") : t("Alle Einträge", "All records")}</option>
                  {database.views.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
          </>
        )}
        {type === "view" && (
          <label className="dashboard-check">
            <input type="checkbox" checked={!!draft.interactive} onChange={(e) => set({ interactive: e.target.checked })} />
            {t("Einträge hier bearbeitbar (sonst nur lesen)", "Records editable here (otherwise read-only)")}
          </label>
        )}
        {(type === "number" || type === "chart") && database && (
          <>
            {type === "chart" && (
              <>
                <label>
                  {t("Diagrammart", "Chart type")}
                  <Select value={String(draft.kind)} onChange={(e) => set({ kind: e.target.value })}>
                    <option value="bar">{t("Säulen", "Columns||chart")}</option>
                    <option value="horizontal">{t("Balken", "Bars")}</option>
                    <option value="line">{t("Linie", "Line")}</option>
                    <option value="donut">{t("Donut", "Donut")}</option>
                  </Select>
                </label>
                <label>
                  {t("Gruppieren nach", "Group by")}
                  <Select value={String(draft.xField)} onChange={(e) => set({ xField: e.target.value })}>
                    <option value="">{t("Automatisch", "Automatic")}</option>
                    {groupFields.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </Select>
                </label>
              </>
            )}
            <label>
              {t("Wert", "Value")}
              <Select value={String(draft.aggregate)} onChange={(e) => set({ aggregate: e.target.value })}>
                {aggregates.map(([value, label]) => (
                  <option key={value} value={value} disabled={value !== "count" && !numberFields.length}>
                    {label}
                  </option>
                ))}
              </Select>
            </label>
            {draft.aggregate !== "count" && (
              <label>
                {t("Zahl-Eigenschaft", "Number property")}
                <Select
                  value={String(type === "chart" ? draft.yField : draft.field)}
                  onChange={(e) => set(type === "chart" ? { yField: e.target.value } : { field: e.target.value })}
                >
                  <option value="">{t("Auswählen …", "Choose …")}</option>
                  {numberFields.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {type === "chart" && draft.kind !== "donut" && !seriesField && numberFields.length > 0 && (
              <div className="tile-look-field" role="group" aria-label={t("Weitere Werte", "More values")}>
                <span>{t("Weitere Werte", "More values")}</span>
                <ChartMeasures measures={measures} fields={numberFields} onChange={(next) => set({ measures: next.length ? next : undefined })} />
              </div>
            )}
            {type === "chart" && draft.kind !== "donut" && !measures.length && (
              <label>
                {t("Datenreihen", "Series")}
                <Select value={seriesField} onChange={(e) => set({ seriesField: e.target.value || undefined })}>
                  <option value="">{t("Keine (eine Reihe)", "None (one series)")}</option>
                  {groupFields
                    .filter((f) => f.id !== draft.xField)
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                </Select>
              </label>
            )}
            {type === "chart" && seriesField && !measures.length && stacks && (
              <label>
                {t("Darstellung der Reihen", "Series layout")}
                <Select value={String(draft.seriesMode || "grouped")} onChange={(e) => set({ seriesMode: e.target.value })}>
                  <option value="grouped">{t("Nebeneinander", "Side by side")}</option>
                  <option value="stacked">{t("Gestapelt", "Stacked")}</option>
                </Select>
              </label>
            )}
            {type === "number" && (
              <label>
                {t("Ziel (optional, zeigt einen Fortschrittsbalken)", "Target (optional, shows a progress bar)")}
                <input
                  type="number"
                  step="any"
                  value={typeof draft.target === "number" ? draft.target : ""}
                  onChange={(e) => set({ target: e.target.value === "" ? null : Number(e.target.value) })}
                />
              </label>
            )}
            {type === "number" && <TileLookFields look={(draft.look as LookDraft | undefined) ?? {}} onChange={(look) => set({ look })} />}
          </>
        )}
        {type === "journal" && (
          <label>
            {t("Journal", "Journal")}
            <Select value={String(draft.source)} onChange={(e) => set({ source: e.target.value })}>
              <option value="">{t("Auswählen …", "Choose …")}</option>
              {sources.journals.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title || t("Ohne Titel", "Untitled")}
                </option>
              ))}
            </Select>
          </label>
        )}
        {type === "recent" && (
          <label>
            {t("Anzahl Seiten", "Number of pages")}
            <NumberInput min={1} max={20} value={Number(draft.limit) || 6} onValue={(limit) => set({ limit })} />
          </label>
        )}
        {type === "flowlet" && (
          <label>
            Flowlet
            <FlowletSelect blocks={flowlets || []} value={{ pluginId: String(draft.pluginId), blockType: String(draft.blockType), label: String(draft.label) }} onChange={(chosen) => set(newPlacement(chosen))} />
          </label>
        )}
        {type === "links" && <LinksFields links={draft.links as TileLink[]} hidden={hiddenLinks} pages={pages.filter((p) => p.id !== pageId)} onChange={(links) => set({ links })} />}
        {type === "text" && (
          <label>
            {t("Text (Markdown)", "Text (Markdown)")}
            <textarea rows={8} maxLength={20000} value={String(draft.text || "")} onChange={(e) => set({ text: e.target.value })} />
          </label>
        )}
        <div className="dashboard-editor-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="submit" className="button primary" disabled={!ready}>
            {isNew ? t("Hinzufügen", "Add") : t("Übernehmen", "Apply")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
