"use client";
// The widgets of the start page as they show (modules/home/ui/home.tsx).
// Widgets from the bootstrap (pages, favourites, inbox …) render at once;
// the others get their data from POST /api/home/data (modules/home/home-widgets.ts),
// already limited to what the person may see. The editing tools live in
// modules/home/ui/home-editor.tsx and load only when needed.
import { displayDate, displayWeekdayDate } from "@/modules/shared/display-date";
import { oneDayPerJournal } from "@/modules/shared/journal-nav";
import { useDocumentListener, useInterval } from "@/modules/ui/ui/browser-effects";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, createContext, createElement, lazy, Suspense, useContext, useEffectEvent, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { isNumber } from "@tiptap/core";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { elementOf } from "@/modules/ui/dom-target";
import { widgetTaskFilters } from "@/modules/tasks/home-task-filters";
import {
  ArrowUpRight,
  CheckSquare,
  ChatCircle,
  Fire,
  LockKey,
  Plus,
  FileText,
  Table,
  Tray,
  Notebook,
  PresentationChart,
  WarningCircle,
  CheckCircle,
  Stop,
  Play,
  Clock,
  CalendarBlank,
  ClockCounterClockwise,
  MagnifyingGlass,
  X,
  CaretLeft,
  CaretRight,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { moduleShownIn, QUICK_ACTION_MODULE } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { WidgetSkeleton } from "@/modules/ui/ui/skeleton";
import { api, PageIcon, type reportError } from "@/modules/ui/ui/ui";
import type { JsonValue } from "@/modules/shared/json-value";
import { Sparkline } from "@/modules/ui/ui/sparkline";
import { BarChart, ChartTable } from "@/modules/ui/ui/charts";
import { formatNumber } from "@/modules/database-model/field-format";
import { LOCALE_TAG, WEEK_START } from "@/modules/i18n/locale-tag";
import { serverMessage } from "@/modules/i18n/server-message";
import { notificationLine } from "@/modules/notifications/notification-display";
import { formatDateValueHere, meetingWhenHere } from "@/modules/ui/clock-date";
import { notificationUrl, parsePageLocation, type PageLocation } from "@/modules/ui/page-location";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { dueLabel, dueState } from "@/modules/document-model/task-due";
import { useCaptureTargets } from "@/modules/capture/ui/capture-target";
import { Select } from "@/modules/ui/ui/select";
import type { Bootstrap, Page, PageKind } from "@/modules/shared/types";
import type { Locale } from "@/modules/i18n/i18n";
import { MAX_FLOWLET_WIDGET_DATA, RECENT_MAX, type ActivityPeriod, type HomeWidget, type WidgetConfig, type ServerWidgetKind } from "@/modules/shared/home-layout-schema";
import type { ActivityFigure, MyActivity } from "@/modules/home/my-activity";
import { taskTicked } from "@/modules/notifications/task-done-sound-client";
import type { TimeTarget } from "@/modules/home/time-targets";
import type { PluginInfo } from "@/modules/shared/plugin-info";
import { FlowletMenu } from "@/modules/flowlets/ui/flowlet-menu";
import type { FlowletMenuState, mountFlowlet as mountFlowletBlock } from "@/modules/flowlets/ui/flowlet-block";
import { widgetIcon, widgetName } from "./meta";
import { clockTime, dayHeading, greeting, localZone, longDate, relativeTime, trackedTime } from "@/modules/ui/ui/format";
import { moveFocus } from "@/modules/shared/date-grid";
import { dayComplete, monthOfDay, shownDay, stepMonth } from "@/modules/home/home-month";
import { entryTime, monthGrid, weekdayOrder } from "@/modules/shared/sidebar-month";
import "@/modules/home/ui/home-month-row.css";
import { z } from "zod";

// ---- What the widgets get from the start page ----

type WidgetAccess = { unconfigured?: boolean; locked?: boolean; encrypted?: boolean; title?: string; url?: string };
type WidgetData = {
  tasks: WidgetAccess & { total?: number; items?: Task[] };
  journal: { journal: null | { id: string; name: string; excerpt: string } & (
    { locked: true; url: string } |
    { locked?: false; today: string; written: boolean; streak: number; canWrite: boolean; encrypted?: boolean }
  ) };
  calendar: {
    calendars: number;
    // The "month" display (modules/home/home-month.ts).
    month?: string; total?: number; counts?: Record<string, number>;
    items: { type: "event" | "task"; day: string | null; title: string; calendar: string; timed: boolean; start: string | null; end: string | null; url?: string; pageId?: string; rowId?: string | null; color?: string }[];
  };
  database: WidgetAccess & { view?: string; total?: number; properties?: string[]; items?: { id: string; title: string; values: string[]; url: string }[] };
  pinned: { unconfigured: true } | (WidgetAccess & {
    id: string; kind?: string; icon?: string; excerpt?: string; updatedAt?: string;
    items?: { id: string; kind?: string; title: string; icon?: string; url: string; values?: string[] }[];
  });
  focus: {
    phase: "idle" | "focus" | "break"; focusEndsAt: number | null; breakEndsAt: number | null;
    timer: { start: number; title: string; database: string; url: string; pageId?: string; rowId?: string; fieldId?: string } | null;
    suggestions?: TimeTarget[]; todaySeconds?: number; weekSeconds?: number; today: number; week: number;
  };
  habits: { habits: null | { id: string; locked?: boolean; encrypted?: boolean; name?: string; canWrite?: boolean; items?: { fieldId: string; name: string; done: boolean }[] } };
  counter: WidgetAccess & { view?: string; label?: string; formatted?: string; history?: { value: number | null }[] };
  activity: { items: { type: "page" | "record"; pageId: string; rowId?: string; title: string; page?: string; icon: string; by: string; mine: boolean; at: number }[] };
  stats: { pagesEdited: number; pagesEditedByMe: number; recordsDone: number; openTasks: number; overdueTasks: number; seconds?: number; hours: number };
  instance: { level: "ok" | "warning" | "critical"; issues: { code: string; text: string; value?: number }[] };
  myActivity: MyActivity;
  study: { decks: StudyDeckLine[]; due: number; more: number; streak: number };
};
export type WidgetResult =
  | { [K in ServerWidgetKind]: { id: string; kind: K; ok: true; data: WidgetData[K] } }[ServerWidgetKind]
  | { id: string; kind: ServerWidgetKind; ok: false; status: number; error: string };
type TimerTarget = Pick<TimeTarget, "pageId" | "rowId" | "fieldId">;
type FocusAction =
  | ({ action: "focus.start"; minutes: number; breakMinutes: number } & Partial<TimerTarget>)
  | { action: "focus.stop" | "timer.stop" }
  | ({ action: "timer.start" } & TimerTarget);
type WidgetAction =
  | FocusAction
  | ({ action: "task.complete"; done: true } & Pick<Task, "source" | "pageId" | "rowId" | "index" | "key">)
  | { action: "journal.note"; journalId: string; today: string; text: string }
  | { action: "habit.check"; pageId: string; fieldId: string; done: boolean; today: string };
type WidgetCommand =
  | { action: "notification.mark"; notificationId: string; read: true }
  | { action: "capture.record"; pageId: string; rowId: string; title: string; text: string };
export type HomeEnv = {
  boot: Bootstrap;
  // Pages of the workspace (titles of encrypted spaces decrypted).
  pages: Page[];
  clock: number | null;
  today: string;
  locale: Locale;
  canCreate: boolean;
  editing: boolean;
  data: Record<string, WidgetResult | undefined>;
  openPage: (id: string, target?: PageLocation) => void;
  addPage: (kind?: PageKind) => void;
  openCapture: () => void;
  go: (screen: "inbox" | "tasks") => void;
  mutate: (body: WidgetCommand) => Promise<object | null | undefined>;
  notify: (message: string) => void;
  notifyError: (error: Parameters<typeof reportError>[0]) => void;
  // A widget action (modules/home/home-widgets.ts); the data reloads afterwards.
  // Its answer; a failure throws (runWidgetAction shows it).
  action: (body: WidgetAction) => Promise<Record<string, JsonValue | undefined>>;
  // Fetches the widgets' data again.
  reload: () => void;
  saveNote: (widgetId: string, text: string) => void;
  // A setting changed on the widget itself (modules/home/home-layout.ts saveHomeConfig).
  saveConfig: (widgetId: string, config: Pick<WidgetConfig<"tasks">, "mine"> | Pick<WidgetConfig<"myActivity">, "period"> | FlowletPatch) => void;
};
// Its answer, or null when it failed (the error is shown).
async function runWidgetAction(env: HomeEnv, body: WidgetAction): Promise<Record<string, JsonValue | undefined> | null> {
  try {
    return await env.action(body);
  } catch (error) {
    env.notifyError(error);
    return null;
  }
}

export const HomeEnvContext = createContext<HomeEnv | null>(null);
const useEnv = () => useContext(HomeEnvContext)!;

// Opens a link of the widget API ("/#page=…&row=…").
function useOpen() {
  const env = useEnv();
  return (url: string | undefined) => {
    if (!url) return;
    const hash = url.replace(/^\//, "");
    if (hash.startsWith("#settings") || hash.startsWith("#admin")) {
      location.hash = hash;
      return;
    }
    const target = parsePageLocation(hash);
    if (target) env.openPage(target.pageId, target);
  };
}

// The name of a kind of page; kinds added later get a plain "Page".
export function kindLabel(kind: string, t: (de: string, en: string) => string) {
  switch (kind) {
    case "document":
      return t("Dokument", "Document");
    case "database":
      return t("Datenbank", "Database");
    case "whiteboard":
      return t("Whiteboard", "Whiteboard");
    case "journal":
      return t("Journal", "Journal");
    case "dashboard":
      return t("Dashboard", "Dashboard");
    default:
      return t("Seite", "Page");
  }
}

// ---- Frame ----

// Widgets drawn without a card: they open the page or are a row of cards.
export function plainWidget(widget: HomeWidget) {
  if (widget.kind === "greeting" || widget.kind === "quick") return true;
  if (widget.kind === "recent") return widget.config.style !== "list" || widget.size === "full";
  return widget.kind === "pages" && widget.size === "full";
}
// Shown only when there is something in it (outside the editor).
export function widgetHidden(widget: HomeWidget, env: HomeEnv) {
  if (env.editing) return false;
  if (widget.kind === "instance" && !env.boot.user.isAdmin) return true;
  if (widget.kind === "recent" && widget.config.mode === "viewed")
    return env.clock === null || !(env.boot.recentVisits || []).some((v) => env.pages.some((p) => p.id === v.pageId));
  if (widget.kind === "quick" && !env.canCreate) return true;
  return false;
}

export function WidgetFrame({ widget, children, tools }: { widget: HomeWidget; children?: ReactNode; tools?: ReactNode }) {
  const env = useEnv();
  const t = useT();
  const plain = plainWidget(widget);
  // The class names the start page had before it was customizable.
  const legacy = widget.kind === "recent" ? (widget.config.mode === "viewed" ? " visited-section" : " recent-section") : widget.kind === "pages" ? " workspace-pages" : "";
  return (
    <section
      className={`home-widget size-${widget.size} kind-${widget.kind}${legacy}${plain ? " plain" : " card"}${env.editing ? " editing" : ""}`}
      data-widget-id={widget.id}
      data-widget-kind={widget.kind}
      aria-labelledby={widget.kind === "greeting" ? undefined : `home-widget-${widget.id}`}
      aria-label={widget.kind === "greeting" ? widgetName(widget, t) : undefined}
    >
      {tools}
      <div className="home-widget-body @container min-w-[0]" inert={env.editing}>
        {children ?? <WidgetBody widget={widget} />}
      </div>
    </section>
  );
}

function Heading({ widget, action, children }: { widget: HomeWidget; action?: ReactNode; children?: ReactNode }) {
  const t = useT();
  return (
    <div className="section-heading flex items-center justify-between home-widget-head">
      <h2 id={`home-widget-${widget.id}`}>
        {createElement(widgetIcon(widget), { size: 18, "aria-hidden": true })}
        {widgetName(widget, t)}
      </h2>
      {children}
      {action}
    </div>
  );
}
function Empty({ children }: { children: ReactNode }) {
  return <p className="home-empty text-muted-foreground [font-size:var(--text-md)] flex items-start gap-fixed-7">{children}</p>;
}
function More({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="text-button home-more" onClick={onClick}>
      {children}
      <ArrowUpRight size={14} aria-hidden />
    </button>
  );
}
// Server data: loading, failed, protected.
function useResult(widget: HomeWidget) {
  const result = useEnv().data[widget.id];
  return result?.kind === widget.kind ? result : undefined;
}
// In the shape of a widget's list (modules/ui/ui/skeleton.tsx).
function Loading() {
  return <WidgetSkeleton />;
}
function Failed({ result }: { result: Extract<WidgetResult, { ok: false }> }) {
  const t = useT();
  return (
    <p className="home-empty text-muted-foreground [font-size:var(--text-md)] flex items-start gap-fixed-7 home-failed">
      <WarningCircle size={16} aria-hidden />
      {result.status === 404
        ? t("Nicht verfügbar – die Seite gibt es in diesem Arbeitsbereich nicht (mehr), oder du darfst sie nicht sehen.", "Not available – the page is not (or no longer) in this workspace, or you may not see it.")
        : result.status === 403
          ? t("Dafür fehlt dir die Berechtigung.", "You do not have permission for this.")
          : serverMessage(result.error)}
    </p>
  );
}
function Protected({ encrypted, onOpen }: { encrypted?: boolean; onOpen?: () => void }) {
  const t = useT();
  return (
    <p className="home-empty text-muted-foreground [font-size:var(--text-md)] flex items-start gap-fixed-7 home-protected">
      <LockKey size={16} aria-hidden />
      <span>
        {encrypted
          ? t("Ende-zu-Ende-verschlüsselt – der Inhalt erscheint nur auf der Seite selbst.", "End-to-end encrypted – the content shows only on the page itself.")
          : t("Mit PIN geschützt – öffne die Seite und gib die PIN ein.", "Protected with a PIN – open the page and enter the PIN.")}
      </span>
      {onOpen && (
        <button type="button" className="text-button" onClick={onOpen}>
          {t("Öffnen", "Open")}
        </button>
      )}
    </p>
  );
}
function Unconfigured({ children }: { children: ReactNode }) {
  return <p className="home-empty text-muted-foreground [font-size:var(--text-md)] flex items-start gap-fixed-7 home-unconfigured p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)]">{children}</p>;
}

// ---- Bodies ----

export function WidgetBody({ widget }: { widget: HomeWidget }) {
  switch (widget.kind) {
    case "greeting":
      return <GreetingWidget widget={widget} config={widget.config} />;
    case "recent":
      return <RecentWidget widget={widget} config={widget.config} />;
    case "quick":
      return <QuickWidget widget={widget} config={widget.config} />;
    case "pages":
      return <PagesWidget widget={widget} config={widget.config} />;
    case "favorites":
      return <FavoritesWidget widget={widget} config={widget.config} />;
    case "inbox":
      return <InboxWidget widget={widget} config={widget.config} />;
    case "capture":
      return <CaptureWidget widget={widget} config={widget.config} />;
    case "notes":
      return <NotesWidget widget={widget} config={widget.config} />;
    case "links":
      return <LinksWidget widget={widget} config={widget.config} />;
    case "flowlet":
      return <FlowletWidget widget={widget} config={widget.config} />;
    default:
      return <ServerWidget widget={widget} />;
  }
}

function ServerWidget({ widget }: { widget: HomeWidget }) {
  const result = useResult(widget);
  if (!result)
    return (
      <>
        <Heading widget={widget} />
        <Loading />
      </>
    );
  if (!result.ok)
    return (
      <>
        <Heading widget={widget} />
        <Failed result={result} />
      </>
    );
  switch (result.kind) {
    case "tasks":
      return widget.kind === "tasks" ? <TasksWidget widget={widget} config={widget.config} data={result.data} /> : null;
    case "journal":
      return widget.kind === "journal" ? <JournalWidget widget={widget} config={widget.config} data={result.data} /> : null;
    case "calendar":
      return widget.kind === "calendar" ? <CalendarWidget widget={widget} config={widget.config} data={result.data} /> : null;
    case "database":
      return widget.kind === "database" ? <DatabaseWidget widget={widget} config={widget.config} data={result.data} /> : null;
    case "pinned":
      return widget.kind === "pinned" ? <PinnedWidget widget={widget} config={widget.config} data={result.data} /> : null;
    case "focus":
      return widget.kind === "focus" ? <FocusWidget widget={widget} config={widget.config} data={result.data} /> : null;
    case "habits":
      return <HabitsWidget widget={widget} data={result.data} />;
    case "counter":
      return <CounterWidget widget={widget} data={result.data} />;
    case "activity":
      return <ActivityWidget widget={widget} data={result.data} />;
    case "stats":
      return <StatsWidget widget={widget} data={result.data} />;
    case "instance":
      return <InstanceWidget widget={widget} data={result.data} />;
    case "myActivity":
      return widget.kind === "myActivity" ? <MyActivityWidget widget={widget} config={widget.config} data={result.data} /> : null;
    case "study":
      return <StudyWidget widget={widget} data={result.data} />;
    default:
      return null;
  }
}

type Props<K extends HomeWidget["kind"]> = { widget: HomeWidget; config: WidgetConfig<K> };
type DataProps<K extends ServerWidgetKind> = Props<K> & { data: WidgetData[K] };

function GreetingWidget({ config }: Props<"greeting">) {
  const t = useT();
  const env = useEnv();
  return (
    <div className="home-greeting">
      {config.showDate && env.clock !== null && <span className="eyebrow">{longDate(env.clock)}</span>}
      <h1>{greeting(env.clock, t)}, {env.boot.user.name.split(" ")[0]}</h1>
      {config.showMessage && config.message && <p>{config.message}</p>}
    </div>
  );
}

function RecentWidget({ widget, config }: Props<"recent">) {
  const t = useT();
  const env = useEnv();
  const viewed = config.mode === "viewed";
  const list: { page: Page; at: string | number }[] = viewed
    ? (env.boot.recentVisits || []).flatMap((v) => {
        const page = env.pages.find((p) => p.id === v.pageId);
        return page ? [{ page, at: v.seenAt }] : [];
      })
    : // One entry per journal (its latest day), not a run of days (#49).
      oneDayPerJournal([...env.pages].sort((a, b) => b.updated_at.localeCompare(a.updated_at))).map((page) => ({ page, at: page.updated_at }));
  // Cards and the list show 12 at most, a row up to 24 (#1495).
  const shown = list.slice(0, config.style === "row" ? config.max : Math.min(config.max, RECENT_MAX));
  const when = (at: string | number) =>
    isNumber(at) ? relativeTime(new Date(at).toISOString(), env.clock, env.locale) : relativeTime(at, env.clock, env.locale);
  return (
    <>
      <Heading widget={widget}>
        {!viewed && (
          <span className="home-page-count">
            {(() => {
              // Journal days apart (#49): "120 Seiten · 340 Journaltage".
              const counts = env.boot.pageCounts;
              if (!counts) return `${env.pages.length} ${t("Seiten in deinem Arbeitsbereich", "pages in your workspace")}`;
              return counts.days
                ? t(`${counts.pages} Seiten · ${counts.days} Journaltage in deinem Arbeitsbereich`, `${counts.pages} pages · ${counts.days} journal days in your workspace`)
                : t(`${counts.pages} Seiten in deinem Arbeitsbereich`, `${counts.pages} pages in your workspace`);
            })()}
          </span>
        )}
      </Heading>
      {!shown.length && <Empty>{viewed ? t("Noch nichts geöffnet.", "Nothing opened yet.") : t("Noch keine Seiten.", "No pages yet.")}</Empty>}
      {config.style === "row" ? (
        <RecentRow label={widgetName(widget, t)} count={shown.length}>
          {shown.map(({ page: p, at }, i) => (
            <RecentCard key={p.id} page={p} index={i} note={`${viewed ? t("Angesehen", "Viewed") : t("Bearbeitet", "Edited")} ${when(at)}`} />
          ))}
        </RecentRow>
      ) : config.style === "cards" ? (
        <div className="recent-grid display-grid">
          {shown.map(({ page: p, at }, i) => (
            <RecentCard key={p.id} page={p} index={i} note={`${viewed ? t("Angesehen", "Viewed") : t("Bearbeitet", "Edited")} ${when(at)}`} />
          ))}
        </div>
      ) : (
        <div className="visited-list flex flex-wrap">
          {shown.map(({ page: p, at }) => (
            <button key={p.id} type="button" disabled={env.clock === null} data-prefetch-page={p.id} onClick={() => env.openPage(p.id)}>
              <PageIcon name={shownPageIcon(p.icon, p.kind)} size={16} />
              <span>{p.title || t("Ohne Titel", "Untitled")}</span>
              <small>{when(at)}</small>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

// A page as a card with a picture of its kind (the cards and the row).
function RecentCard({ page: p, index, note }: { page: Page; index: number; note: string }) {
  const t = useT();
  const env = useEnv();
  return (
    <button type="button" className="recent-card" disabled={env.clock === null} data-prefetch-page={p.id} onClick={() => env.openPage(p.id)}>
      <div className={`recent-illustration illustration-${index % 4}`}>
        <PageIcon name={shownPageIcon(p.icon, p.kind)} size={38} />
        {p.kind === "database" ? (
          <div className="mini-board gap-fixed-5 absolute right-fixed-10 top-fixed-35" aria-hidden>
            <i />
            <i />
            <i />
          </div>
        ) : (
          <div className="mini-document absolute h-fixed-102 p-[theme(--spacing-fixed-20)_theme(--spacing-fixed-11)]" aria-hidden>
            <i />
            <i />
            <i />
          </div>
        )}
      </div>
      <div className="recent-card-title flex items-center min-w-[0]">
        <strong>{p.title || t("Ohne Titel", "Untitled")}</strong>
      </div>
      <small>{note}</small>
    </button>
  );
}

// "Zeile" (#1495): one line of cards that scrolls sideways – by touch,
// trackpad or the two arrows at its edges, which show only while there is
// more to see on their side. The cards snap into place.
function RecentRow({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  const t = useT();
  const track = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ start: false, end: false });
  useSubscription(() => {
    const el = track.current;
    if (!el || !count) return () => {};
    const measure = () => {
      const next = { start: el.scrollLeft > 2, end: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 };
      setMore((prior) => (prior.start === next.start && prior.end === next.end ? prior : next));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const observer = globalThis.ResizeObserver === undefined ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [count]);
  const page = (direction: -1 | 1) => {
    const el = track.current;
    if (!el) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: direction * Math.max(el.clientWidth * 0.8, 160), behavior: reduce ? "auto" : "smooth" });
  };
  return (
    <div className={`recent-row${more.start ? " more-start" : ""}${more.end ? " more-end" : ""}`}>
      <div ref={track} className="recent-row-track" role="group" aria-label={label}>
        {children}
      </div>
      <button type="button" className="icon-button recent-row-arrow start" hidden={!more.start} aria-label={t("Nach links scrollen", "Scroll left")} title={t("Nach links scrollen", "Scroll left")} onClick={() => page(-1)}>
        <CaretLeft size={16} aria-hidden />
      </button>
      <button type="button" className="icon-button recent-row-arrow end" hidden={!more.end} aria-label={t("Nach rechts scrollen", "Scroll right")} title={t("Nach rechts scrollen", "Scroll right")} onClick={() => page(1)}>
        <CaretRight size={16} aria-hidden />
      </button>
    </div>
  );
}

function QuickWidget({ widget, config }: Props<"quick">) {
  const t = useT();
  const env = useEnv();
  const disabled = env.clock === null || !env.canCreate;
  const hiddenModules = useHiddenModules();
  const actions = {
    page: { icon: FileText, tone: "blue", title: t("Eine Idee festhalten", "Capture an idea"), text: t("Eine leere Seite voller Möglichkeiten", "A blank page full of possibilities"), run: () => env.addPage() },
    capture: { icon: Tray, tone: "green", title: t("Schnell erfassen", "Quick capture"), text: t("Jetzt notieren, später sortieren", "Note it now, sort it later"), run: () => env.openCapture() },
    database: { icon: Table, tone: "orange", title: t("Ein Projekt planen", "Plan a project"), text: t("Aufgaben, Termine und Überblick", "Tasks, dates and an overview"), run: () => env.addPage("database") },
    journal: { icon: Notebook, tone: "violet", title: t("Ein Journal beginnen", "Start a journal"), text: t("Jeden Tag ein paar Zeilen", "A few lines every day"), run: () => env.addPage("journal") },
    whiteboard: { icon: PresentationChart, tone: "rose", title: t("Frei skizzieren", "Sketch freely"), text: t("Ein Whiteboard für Ideen", "A whiteboard for ideas"), run: () => env.addPage("whiteboard") },
  } as const;
  return (
    <div className="quick-section">
      <h2 id={`home-widget-${widget.id}`}>{widgetName(widget, t)}</h2>
      <div className="quick-actions display-grid">
        {config.actions.filter((key) => moduleShownIn(hiddenModules, QUICK_ACTION_MODULE[key])).map((key) => {
          const a = actions[key];
          return (
            <button key={key} type="button" disabled={disabled} onClick={a.run}>
              <span className={`quick-icon rounded-[theme(--spacing-fixed-9)] flex items-center justify-center ${a.tone}`}>
                <a.icon size={25} />
              </span>
              <span>
                <strong>{a.title}</strong>
                <small>{a.text}</small>
              </span>
              <Plus size={20} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PagesWidget({ widget, config }: Props<"pages">) {
  const t = useT();
  const env = useEnv();
  const top = env.pages.filter((p) => !p.parent_id && (!config.spaceId || p.space_id === config.spaceId));
  // A workspace with tens of thousands of top-level pages (a Notion import)
  // rendered every one, on the server too: the first ones, more on request.
  const [shown, setShown] = useState(PAGES_WIDGET_STEP);
  return (
    <>
      <Heading
        widget={widget}
        action={
          env.canCreate ? (
            <button type="button" className="text-button" disabled={env.clock === null} onClick={() => env.addPage()}>
              <Plus size={16} />
              {t("Neue Seite", "New page")}
            </button>
          ) : undefined
        }
      />
      {!top.length && <Empty>{t("Hier gibt es noch keine Seiten.", "There are no pages here yet.")}</Empty>}
      {top.slice(0, shown).map((p) => (
        <button key={p.id} type="button" className="home-page-row" data-prefetch-page={p.id} onClick={() => env.openPage(p.id)}>
          <span className="page-row-icon items-center justify-center [background:var(--surface)]">
            <PageIcon name={shownPageIcon(p.icon, p.kind)} size={20} />
          </span>
          <strong>{p.title || t("Ohne Titel", "Untitled")}</strong>
          <span>{kindLabel(p.kind, t)}</span>
          <ArrowUpRight size={17} />
        </button>
      ))}
      {top.length > shown && (
        <button type="button" className="text-button" onClick={() => setShown(shown + PAGES_WIDGET_STEP)}>
          {t("Mehr anzeigen", "Show more")}
        </button>
      )}
    </>
  );
}
const PAGES_WIDGET_STEP = 50;

function FavoritesWidget({ widget, config }: Props<"favorites">) {
  const t = useT();
  const env = useEnv();
  const pages = env.pages.filter((p) => env.boot.favorites.includes(p.id));
  const rows = env.boot.favoriteRows || [];
  const total = pages.length + rows.length;
  return (
    <>
      <Heading widget={widget} />
      {!total && <Empty>{t("Markiere Seiten mit dem Stern, dann erscheinen sie hier.", "Star pages and they show up here.")}</Empty>}
      <ul className="home-list [list-style:none] m-[0] p-[0] display-grid gap-fixed-1">
        {pages.slice(0, config.max).map((p) => (
          <li key={p.id}>
            <button type="button" data-prefetch-page={p.id} onClick={() => env.openPage(p.id)}>
              <PageIcon name={shownPageIcon(p.icon, p.kind)} size={16} />
              <span>{p.title || t("Ohne Titel", "Untitled")}</span>
            </button>
          </li>
        ))}
        {rows.slice(0, Math.max(0, config.max - pages.length)).map((r) => (
          <li key={r.rowId}>
            <button type="button" onClick={() => env.openPage(r.pageId, { pageId: r.pageId, rowId: r.rowId })}>
              <PageIcon name="file" size={16} />
              <span>{r.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function InboxWidget({ widget, config }: Props<"inbox">) {
  const t = useT();
  const env = useEnv();
  const unread = env.boot.notificationsUnread ?? env.boot.notifications.filter((n) => !n.read_at).length;
  const list = env.boot.notifications.filter((n) => !config.unreadOnly || !n.read_at).slice(0, config.max);
  return (
    <>
      <Heading widget={widget} action={<More onClick={() => env.go("inbox")}>{t("Alle", "All")}</More>}>
        {unread > 0 && <span className="home-count [font-variant-numeric:tabular-nums] overflow-hidden text-ellipsis whitespace-nowrap">{t(`${unread} ungelesen`, `${unread} unread`)}</span>}
      </Heading>
      {!list.length && <Empty>{config.unreadOnly ? t("Alles gelesen.", "All read.") : t("Keine Benachrichtigungen.", "No notifications.")}</Empty>}
      <ul className="home-list [list-style:none] m-[0] p-[0] display-grid gap-fixed-1 home-inbox">
        {list.map((n) => (
          <li key={n.id} className={n.read_at ? "" : "unread"}>
            <button
              type="button"
              onClick={() => {
                if (!n.read_at) env.mutate({ action: "notification.mark", notificationId: n.id, read: true }).catch(env.notifyError);
                const url = notificationUrl(n);
                const target = parsePageLocation(url.slice(1));
                if (target) env.openPage(target.pageId, target);
                // A place of the app (an incident of the instance).
                else if (url !== "/#inbox") location.hash = url.slice(2);
                else env.go("inbox");
              }}
            >
              <ChatCircle size={16} aria-hidden />
              <span>
                {/* The dot for the eyes, the word for screen readers (#773). */}
                {!n.read_at && <span className="unread-dot inline-block w-fixed-8 h-fixed-8 mr-fixed-6 rounded-[50%] [background:var(--blue)] align-middle" aria-hidden="true" />}
                {!n.read_at && <span className="sr-only">{t("Ungelesen", "Unread")} </span>}
                {(() => {
                  // The inbox's line, short.
                  const line = notificationLine(n, t, env.boot.members, serverMessage, formatDateValueHere, meetingWhenHere);
                  return line.actor ? `${line.actor.name} ${line.title}${line.place ? ` · ${line.place}` : ""}` : line.title;
                })()}
              </span>
              <small>{relativeTime(n.created_at, env.clock, env.locale)}</small>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function CaptureWidget({ widget, config }: Props<"capture">) {
  const t = useT();
  const env = useEnv();
  const [targets] = useCaptureTargets(env.boot.workspace.id);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const target =
    (config.targetId && targets?.databases.find((d) => d.id === config.targetId)?.id) || targets?.default || targets?.databases[0]?.id || "";
  const [chosen, setChosen] = useState("");
  const database = chosen || target;
  const save = async () => {
    if (!database || !title.trim()) return;
    setBusy(true);
    try {
      const result = await env.mutate({ action: "capture.record", pageId: database, rowId: crypto.randomUUID(), title: title.trim(), text: "" });
      setTitle("");
      env.notify(result instanceof Object && "offline" in result && result.offline ? t("Erfasst – wird gesendet, sobald du online bist.", "Captured – sent once you are online.") : t("Erfasst.", "Captured."));
    } catch (e) {
      env.notifyError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Heading widget={widget} />
      {targets && !targets.databases.length ? (
        <Empty>{t("Es gibt keine Datenbank, in die du schreiben darfst.", "There is no database you may write to.")}</Empty>
      ) : (
        <form
          className="home-capture"
          onSubmit={(e) => {
            e.preventDefault();
            save().catch(env.notifyError);
          }}
        >
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("Was geht dir durch den Kopf?", "What's on your mind?")}
            aria-label={t("Neuer Eintrag", "New entry")}
            maxLength={300}
            disabled={busy}
          />
          {targets && targets.databases.length > 1 && !config.targetId && (
            <Select aria-label={t("Datenbank", "Database")} value={database} onChange={(e) => setChosen(e.target.value)}>
              {targets.databases.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title || t("Ohne Titel", "Untitled")}
                </option>
              ))}
            </Select>
          )}
          <button type="submit" className="button primary compact" disabled={busy || !title.trim() || !database}>
            {t("Erfassen", "Capture")}
          </button>
        </form>
      )}
    </>
  );
}

function NotesWidget({ widget, config }: Props<"notes">) {
  const t = useT();
  const env = useEnv();
  const [text, setText] = useState(config.text);
  const [saved, setSaved] = useState(true);
  const [sourceText, setSourceText] = useState(config.text);
  if (config.text !== sourceText) {
    setSourceText(config.text);
    if (saved) setText(config.text);
  }
  // The text typed since the last save (null: nothing pending). Saved when
  // the debounce runs out, on blur, when the tab is hidden and when the
  // widget goes away (#741: a layout or view switch without a blur lost it).
  const pending = useRef<string | null>(null);
  const flush = () => {
    const value = pending.current;
    if (value === null) return false;
    pending.current = null;
    env.saveNote(widget.id, value);
    return true;
  };
  const flushPending = useEffectEvent(flush);
  useSubscription(() => {
    const timer = saved ? undefined : setTimeout(() => {
      if (pending.current === text && flushPending()) setSaved(true);
    }, 700);
    return () => clearTimeout(timer);
  }, [text, saved]);
  useDocumentListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && flush()) setSaved(true);
  });
  useSubscription(() => {
    const hide = () => {
      if (flushPending()) setSaved(true);
    };
    window.addEventListener("pagehide", hide);
    return () => {
      window.removeEventListener("pagehide", hide);
      flushPending();
    };
  }, []);
  return (
    <>
      <Heading widget={widget}>
        <span className="home-count [font-variant-numeric:tabular-nums] overflow-hidden text-ellipsis whitespace-nowrap" aria-live="polite">
          {saved ? "" : t("Wird gespeichert …", "Saving …")}
        </span>
      </Heading>
      <textarea
        className="home-notes w-full min-h-fixed-130 [line-height:1.55]"
        disabled={env.clock === null}
        value={text}
        maxLength={4000}
        aria-label={widgetName(widget, t)}
        placeholder={t("Gedanken, Telefonnummern, die Einkaufsliste …", "Thoughts, phone numbers, the shopping list …")}
        onChange={(e) => {
          const value = e.target.value;
          setText(value);
          setSaved(false);
          pending.current = value;
        }}
        onBlur={() => {
          if (flush()) setSaved(true);
        }}
      />
    </>
  );
}

function LinksWidget({ widget, config }: Props<"links">) {
  const t = useT();
  const host = (url: string) => {
    try {
      return url.startsWith("mailto:") ? url.slice(7) : new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  };
  return (
    <>
      <Heading widget={widget} />
      {!config.links.length && <Empty>{t("Füge Links in den Einstellungen des Widgets hinzu.", "Add links in the widget's settings.")}</Empty>}
      <ul className="home-list [list-style:none] m-[0] p-[0] display-grid gap-fixed-1">
        {config.links.map((link, i) => (
          <li key={i}>
            <a href={link.url} target="_blank" rel="noopener noreferrer">
              <ArrowUpRight size={16} aria-hidden />
              <span>{link.title || host(link.url)}</span>
              {link.title && <small>{host(link.url)}</small>}
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

// A Flowlet's block (#1496): the same sandboxed frame, message bridge,
// approval and data sources as in a document (modules/flowlets/ui/flowlet-block.ts),
// with the workspace as its host instead of a page – no page title, the
// person's own rights. Its state and bindings are saved in the layout
// (home.config). Gone, switched off or blocked: a placeholder, and the
// widget keeps its settings until the Flowlet is back.
type FoundFlowlet = {
  plugin: PluginInfo;
  blockType: string;
  mountFlowlet: typeof mountFlowletBlock;
  forgetHomePlugins: (workspaceId: string) => void;
};
type FlowletPatch = Partial<Pick<WidgetConfig<"flowlet">, "data" | "bindings">>;
function FlowletWidget({ widget, config }: Props<"flowlet">) {
  const t = useT();
  const env = useEnv();
  const box = useRef<HTMLDivElement>(null);
  const [found, setFound] = useState<FoundFlowlet | "missing" | null>(null);
  const [menu, setMenu] = useState<FlowletMenuState | null>(null);
  const [round, setRound] = useState(0);
  const workspaceId = env.boot.workspace.id;
  // Like a document someone may edit: editors of the workspace – and not
  // while the start page is being arranged (the draft would overwrite it).
  const editable = env.boot.workspace.role !== "viewer" && !env.boot.workspace.guest && !env.editing;
  const handle = useRef<{ update: (data: string) => void; destroy: () => void } | null>(null);
  // The state written since the last save (null: nothing pending).
  const pending = useRef<string | null>(null);
  const save = useEffectEvent((patch: FlowletPatch) => env.saveConfig(widget.id, patch));
  const stored = useEffectEvent(() => config);
  const { pluginId, blockType } = config;
  const chosen = !!pluginId && !!blockType;
  const load = useCallback(async (): Promise<FoundFlowlet | "missing"> => {
    if (!pluginId || !blockType) return "missing";
    const [{ homePlugins, forgetHomePlugins }, { mountFlowlet }] = await Promise.all([import("@/modules/flowlets/ui/plugin-block"), import("@/modules/flowlets/ui/flowlet-block")]);
    const plugin = (await homePlugins(workspaceId)).find((p) => p.id === pluginId && p.kind === "bundle" && p.blocks.some((b) => b.type === blockType));
    return plugin ? { plugin, blockType, mountFlowlet, forgetHomePlugins } : "missing";
  }, [workspaceId, pluginId, blockType]);
  useAbortableTask(load, { reload: round, onStart: () => setFound(null), onSuccess: setFound, onError: () => setFound("missing") });
  const ready = found && found !== "missing" ? found : null;
  useSubscription(() => {
    const element = box.current;
    if (!element || !ready) return () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      clearTimeout(timer);
      const data = pending.current;
      if (data === null) return;
      pending.current = null;
      save({ data });
    };
    const now = stored();
    handle.current = ready.mountFlowlet(element, {
      plugin: ready.plugin,
      blockType: ready.blockType,
      label: now.label,
      data: now.data,
      bindings: now.bindings,
      editable,
      workspaceId,
      maxData: MAX_FLOWLET_WIDGET_DATA,
      // The widget is the frame and has the title (#1730).
      onMenu: setMenu,
      onData: (data) => {
        pending.current = data;
        clearTimeout(timer);
        timer = setTimeout(flush, 600);
      },
      onBindings: (bindings) => save({ bindings }),
      // After an approval: the Flowlet's approval afresh.
      reload: () => {
        ready.forgetHomePlugins(workspaceId);
        setRound((n) => n + 1);
      },
    });
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
      handle.current?.destroy();
      handle.current = null;
    };
  }, [workspaceId, ready, editable]);
  // Saved on another device meanwhile: the frame gets it, unless its own
  // change waits to be saved.
  useLayoutSync(() => {
    if (pending.current === null) handle.current?.update(config.data);
  }, [config.data]);
  return (
    <>
      <Heading widget={widget} action={<FlowletMenu menu={menu} />} />
      {chosen && !found && <Loading />}
      {(!chosen || found === "missing") &&
        (pluginId ? (
          <p className="home-empty text-muted-foreground [font-size:var(--text-md)] flex items-start gap-fixed-7 home-flowlet-missing">
            <WarningCircle size={16} aria-hidden />
            <span>
              {t(
                "Dieses Flowlet ist nicht verfügbar – es wurde entfernt, ausgeschaltet oder gesperrt. Das Widget behält seine Einstellungen, bis es zurück ist.",
                "This Flowlet is not available – it was removed, switched off or blocked. The widget keeps its settings until it is back.",
              )}
            </span>
          </p>
        ) : (
          <Unconfigured>{t("Wähle in den Einstellungen des Widgets ein Flowlet.", "Choose a Flowlet in the widget's settings.")}</Unconfigured>
        ))}
      <div ref={box} className="home-flowlet" hidden={!ready} />
    </>
  );
}

// ---- Server widgets ----

type Task = { source: "doc" | "row"; pageId: string; rowId: string | null; index?: number; key?: string; text: string; due: string | null; done?: boolean; page: string; icon?: string; url?: string; canEdit: boolean };
// #1029: "Meine Aufgaben" is a compact My tasks (modules/tasks/ui/my-tasks.tsx,
// loaded when the widget shows; the rows the server sent show meanwhile).
const MyTasksList = lazy(() => loadView(() => import("@/modules/tasks/ui/my-tasks").then((m) => ({ default: m.MyTasks }))));
function TasksWidget(props: DataProps<"tasks">) {
  const { widget, config, data } = props;
  const t = useT();
  const open = useOpen();
  if (config.source === "mine") return <MyTasksWidget {...props} />;
  if (data.unconfigured)
    return (
      <>
        <Heading widget={widget} />
        <Unconfigured>{t("Wähle in den Einstellungen des Widgets eine Datenbank und eine Ansicht.", "Choose a database and a view in the widget's settings.")}</Unconfigured>
      </>
    );
  if (data.locked || data.encrypted)
    return (
      <>
        <Heading widget={widget} />
        <Protected encrypted={data.encrypted} />
      </>
    );
  return (
    <>
      <Heading widget={widget} action={data.url ? <More onClick={() => open(data.url)}>{t("Öffnen", "Open")}</More> : undefined}>
        {!!data.total && data.total > 0 && <span className="home-count [font-variant-numeric:tabular-nums] overflow-hidden text-ellipsis whitespace-nowrap">{data.total}</span>}
      </Heading>
      <TaskRows items={data.items || []} empty={config.filter === "open" ? t("Keine offenen Aufgaben.", "No open tasks.") : t("Nichts fällig – schön!", "Nothing due – nice!")} />
    </>
  );
}

// The widget of "Meine Aufgaben" (#1029): My tasks' field, filter, rows and
// menu; its filters in the widget's settings (home.config), its number of
// rows, "Alle" to My tasks.
function MyTasksWidget({ widget, config, data }: DataProps<"tasks">) {
  const t = useT();
  const env = useEnv();
  const filters = widgetTaskFilters(config);
  // The start page loaded its widgets again: so does the list – unless its
  // own change or new filters asked for that (it has loaded itself then).
  const filterKey = JSON.stringify(filters);
  const [list, setList] = useState({ data, filterKey, own: false, refresh: 0 });
  if (data !== list.data || filterKey !== list.filterKey) {
    const own = list.own || filterKey !== list.filterKey;
    setList({
      data,
      filterKey,
      own: data === list.data && own,
      refresh: data !== list.data && !own ? list.refresh + 1 : list.refresh,
    });
  }
  const heading = (tools: ReactNode, count: number | null) => {
    const n = count ?? data.total ?? 0;
    return (
      <Heading
        widget={widget}
        action={
          // A div: phones hide the heading's spans (the count).
          <div className="home-tasks-tools inline-flex items-center gap-fixed-4 min-w-[0] ml-auto">
            {tools}
            <More onClick={() => env.go("tasks")}>{t("Alle", "All")}</More>
          </div>
        }
      >
        {n > 0 && <span className="home-count [font-variant-numeric:tabular-nums] overflow-hidden text-ellipsis whitespace-nowrap">{n}</span>}
      </Heading>
    );
  };
  const rows = (
    <TaskRows
      items={data.items || []}
      empty={filters.range === "today" || filters.range === "overdue" || filters.range === "week" ? t("Nichts fällig – schön!", "Nothing due – nice!") : t("Keine offenen Aufgaben.", "No open tasks.")}
    />
  );
  return (
    <Suspense
      fallback={
        <>
          {heading(null, null)}
          {rows}
        </>
      }
    >
      <MyTasksList
        workspaceId={env.boot.workspace.id}
        onOpen={(pageId, rowId) => env.openPage(pageId, { pageId, ...(!!rowId && { rowId }) })}
        onError={env.notifyError}
        onChanged={() => {
          setList((prior) => ({ ...prior, own: true }));
          env.reload();
        }}
        widget={{
          filters,
          onFilters: (next) => env.saveConfig(widget.id, { mine: next }),
          max: config.max,
          heading,
          placeholder: rows,
          refresh: list.refresh,
        }}
      />
    </Suspense>
  );
}

// The rows the server sent: a box to tick off, the text, the date.
function TaskRows({ items, empty }: { items: Task[]; empty: string }) {
  const t = useT();
  const env = useEnv();
  const open = useOpen();
  const [done, setDone] = useState<Set<string>>(new Set());
  const keyOf = (task: Task) => `${task.pageId}:${task.rowId}:${task.index ?? ""}`;
  const check = async (task: Task) => {
    const key = keyOf(task);
    // A short chime (#960, modules/notifications/task-done-sound-client.ts) – still inside the click.
    taskTicked(true);
    setDone((s) => new Set(s).add(key));
    const ok = await runWidgetAction(env, { action: "task.complete", source: task.source, pageId: task.pageId, rowId: task.rowId, ...(task.index !== undefined && { index: task.index }), ...(!!task.key && { key: task.key }), done: true });
    if (!ok)
      setDone((s) => {
        const next = new Set(s);
        next.delete(key);
        return next;
      });
  };
  if (!items.length) return <Empty>{empty}</Empty>;
  return (
    <ul className="home-list [list-style:none] m-[0] p-[0] display-grid gap-fixed-1 home-tasks">
      {items.map((task) => {
        const key = keyOf(task);
        const checked = done.has(key) || !!task.done;
        return (
          <li key={`${key}:${task.text}`} className={checked ? "checked" : ""}>
            <input
              type="checkbox"
              checked={checked}
              disabled={!task.canEdit || checked}
              aria-label={t(`${task.text} erledigt`, `${task.text} done||task`)}
              onChange={() => check(task).catch(env.notifyError)}
            />
            <button type="button" className="home-task-text" onClick={() => (task.url ? open(task.url) : env.openPage(task.pageId, { pageId: task.pageId, ...(!!task.rowId && { rowId: task.rowId }) }))}>
              <span>{task.text || t("Ohne Text", "No text")}</span>
              <small>{task.page}</small>
            </button>
            {task.due && <span className={`task-due task-due-${dueState(task.due, checked, env.today)}`}>{dueLabel(task.due, env.today)}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function JournalWidget({ widget, config, data }: DataProps<"journal">) {
  const t = useT();
  const env = useEnv();
  const open = useOpen();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const journal = data.journal;
  if (!journal)
    return (
      <>
        <Heading widget={widget} />
        <Empty>{t("Hier gibt es noch kein Journal.", "There is no journal here yet.")}</Empty>
        {env.canCreate && (
          <button type="button" className="button compact" onClick={() => env.addPage("journal")}>
            <Plus size={14} />
            {t("Journal erstellen", "Create a journal")}
          </button>
        )}
      </>
    );
  const name = journal.name || env.pages.find((p) => p.id === journal.id)?.title || "";
  if (journal.locked)
    return (
      <>
        <Heading widget={widget}>
          <span className="home-count [font-variant-numeric:tabular-nums] overflow-hidden text-ellipsis whitespace-nowrap">{name}</span>
        </Heading>
        <Protected onOpen={() => open(journal.url)} />
      </>
    );
  const write = async () => {
    if (!text.trim()) return;
    setBusy(true);
    if (await runWidgetAction(env, { action: "journal.note", journalId: journal.id, today: env.today, text })) {
      setText("");
      env.notify(t("Zum heutigen Eintrag hinzugefügt.", "Added to today's entry."));
    }
    setBusy(false);
  };
  return (
    <>
      <Heading widget={widget} action={<More onClick={() => open(journal.today)}>{journal.written ? t("Öffnen", "Open") : t("Schreiben", "Write")}</More>}>
        {name && <span className="home-count [font-variant-numeric:tabular-nums] overflow-hidden text-ellipsis whitespace-nowrap">{name}</span>}
      </Heading>
      <div className="home-journal-status flex flex-wrap gap-[theme(--spacing-fixed-6)_theme(--spacing-fixed-16)] [font-size:var(--text-md)] text-secondary-text mb-fixed-10">
        <span className={journal.written ? "written" : ""}>
          <CheckCircle size={16} weight={journal.written ? "fill" : "regular"} aria-hidden />
          {journal.written ? t("Heute geschrieben", "Written today") : t("Heute noch nichts geschrieben", "Nothing written today yet")}
        </span>
        {journal.streak > 0 && (
          <span className="home-streak">
            <Fire size={16} aria-hidden />
            {journal.streak === 1 ? t("1 Tag in Folge", "1 day in a row") : t(`${journal.streak} Tage in Folge`, `${journal.streak} days in a row`)}
          </span>
        )}
      </div>
      {journal.encrypted ? (
        <Protected encrypted />
      ) : (
        journal.excerpt && <p className="home-excerpt [font-size:var(--text-md)] text-secondary-text [line-height:1.55] m-[0_0_theme(--spacing-fixed-10)] [display:-webkit-box] overflow-hidden">{journal.excerpt}</p>
      )}
      {config.quickWrite && journal.canWrite && !journal.encrypted && (
        <form
          className="home-quick-write"
          onSubmit={(e) => {
            e.preventDefault();
            write().catch(env.notifyError);
          }}
        >
          <textarea
            value={text}
            rows={2}
            maxLength={4000}
            onChange={(e) => setText(e.target.value)}
            placeholder={t("Ein paar Zeilen für heute …", "A few lines for today …")}
            aria-label={t("Zum heutigen Eintrag hinzufügen", "Add to today's entry")}
            disabled={busy}
          />
          <button type="submit" className="button compact" disabled={busy || !text.trim()}>
            {t("Hinzufügen", "Add")}
          </button>
        </form>
      )}
    </>
  );
}

type AgendaItem = WidgetData["calendar"]["items"][number];
// One entry of the agenda, opened as the list opens it: its record, or the
// task's page (and record).
function AgendaEntry({ item: i }: { item: AgendaItem }) {
  const t = useT();
  const env = useEnv();
  const open = useOpen();
  // An entry over midnight shows its end on the day it ends, as in the
  // sidebar's calendar.
  const timed = i.timed && i.start;
  const at = timed ? entryTime({ start: Date.parse(timed), end: Date.parse(i.end || timed) }, String(i.day)) : null;
  const clock = at && clockTime(new Date(at.ms).toISOString());
  const time = !timed ? t("Ganztägig", "All day") : !at ? "…" : at.at === "end" ? t(`bis ${clock}`, `until ${clock}||time`) : clock;
  return (
    <li>
      <button type="button" onClick={() => (i.url ? open(i.url) : i.pageId && env.openPage(i.pageId, { pageId: i.pageId, ...(!!i.rowId && { rowId: i.rowId }) }))}>
        {i.type === "task" ? <CheckSquare size={16} aria-hidden /> : <span className="home-agenda-time">{time}</span>}
        <span>{i.title}</span>
        {/* A device calendar's own colour (#1737) as a dot by its name. */}
        <small className={i.color ? "home-agenda-calendar" : undefined} style={i.color ? ({ "--swatch": i.color } satisfies CSSProperties & { "--swatch": string }) : undefined}>
          {i.calendar}
        </small>
      </button>
    </li>
  );
}
function noCalendarHint(t: (de: string, en: string) => string) {
  return t("Noch kein Kalender: eine Datenbank mit Kalenderansicht oder ein verbundener Kalender erscheint hier.", "No calendar yet: a database with a calendar view or a connected calendar shows up here.");
}

function CalendarWidget({ widget, config, data }: DataProps<"calendar">) {
  const t = useT();
  const env = useEnv();
  if (config.display === "month") return <CalendarMonth widget={widget} config={config} data={data} />;
  const items = data.items || [];
  const days = [...new Set(items.map((i) => String(i.day)))];
  return (
    <>
      <Heading widget={widget} />
      {!items.length && <Empty>{data.calendars ? t("Keine Termine in diesem Zeitraum.", "No events in this period.") : noCalendarHint(t)}</Empty>}
      {days.map((day) => (
        <div key={day} className="home-agenda-day">
          <h3>{dayHeading(day, env.today, t)}</h3>
          <ul className="home-list [list-style:none] m-[0] p-[0] display-grid gap-fixed-1">
            {items
              .filter((i) => i.day === day)
              .map((i, n) => (
                <AgendaEntry key={`${i.title}:${n}`} item={i} />
              ))}
          </ul>
        </div>
      ))}
    </>
  );
}

// "Monat" (#1495): the month as a grid – the weeks start as the language's
// calendars do (modules/i18n/i18n.ts weekStart), today stands out, a dot marks a day
// with entries – paged by a month, and below it the entries of the day
// picked (today at first). The grid is the sidebar calendar's
// (modules/shared/sidebar-month.ts), its keys those of the date pickers: the arrows
// move by a day or a week (into the next month as well), Page Up/Down by a
// month, Home/End to the week's ends, Enter picks. The start page's request
// brings the month of today; another month, and a day whose entries did
// not all fit in the answer (modules/home/home-month.ts), the widget asks for
// itself – the same request, the same sources and permissions.
type MonthAnswer = WidgetData["calendar"];
type MonthCache = { source: MonthAnswer; months: Partial<Record<string, MonthAnswer | "failed">>; days: Partial<Record<string, AgendaItem[] | "failed">> };
function CalendarMonth({ widget, config, data }: DataProps<"calendar">) {
  const t = useT();
  const env = useEnv();
  const { today } = env;
  const workspaceId = env.boot.workspace.id;
  const home = monthOfDay(today);
  const [month, setMonth] = useState(home);
  const [picked, setPicked] = useState<string | null>(null);
  const [focusDay, setFocusDay] = useState<string | null>(null);
  const focusAfter = useRef(false);
  const grid = useRef<HTMLTableElement>(null);
  // Months and days the widget asked for itself, for the start page's
  // answer they came with: a new one (reloaded) asks again.
  const [cache, setCache] = useState<MonthCache>({ source: data, months: {}, days: {} });
  const fresh: MonthCache = cache.source === data ? cache : { source: data, months: {}, days: {} };
  const remember = (source: MonthAnswer, patch: (c: MonthCache) => Partial<MonthCache>) => {
    if (source !== data) return;
    setCache((c) => {
      const base = c.source === source ? c : { source, months: {}, days: {} };
      return { ...base, ...patch(base) };
    });
  };
  const ask = useCallback(async (patch: Partial<WidgetConfig<"calendar">>, day: string, signal: AbortSignal) => {
    const answer = await api<{ widgets: WidgetResult[] }>("/api/home/data", {
      workspaceId,
      today: day,
      zone: localZone(),
      widgets: [{ id: widget.id, kind: "calendar", config: { ...config, ...patch } }],
    }, {}, signal);
    const result = answer.widgets[0];
    if (!result?.ok || result.kind !== "calendar") throw new Error("failed");
    return result.data;
  }, [workspaceId, widget.id, config]);
  const first = data.month ?? home;
  const answer = month === first ? data : fresh.months[month];
  const wanted = month !== first && !fresh.months[month] ? month : null;
  const loadMonth = useCallback(async (signal: AbortSignal) => {
    if (!wanted) return null;
    const found = await ask({ month: wanted }, today, signal).catch(() => "failed" as const);
    return { source: data, month: wanted, found };
  }, [wanted, ask, today, data]);
  useAbortableTask(loadMonth, {
    onSuccess: (read) => {
      if (read) remember(read.source, (c) => ({ months: { ...c.months, [read.month]: read.found } }));
    },
    onError: () => {},
  });
  useLayoutSync(() => {
    if (!focusAfter.current || !focusDay || monthOfDay(focusDay) !== month) return;
    focusAfter.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-date="${focusDay}"]`)?.focus();
  }, [month, focusDay]);

  const loaded = answer && answer !== "failed" ? answer : null;
  const counts = loaded?.counts ?? {};
  const day = shownDay(month, picked, today);
  const items = loaded?.items ?? [];
  const complete = !!day && dayComplete(day, items, counts);
  const fetchDay = day && loaded && !complete && !fresh.days[day] ? day : null;
  const loadDay = useCallback(async (signal: AbortSignal) => {
    if (!fetchDay) return null;
    const found = await ask({ display: "list", range: "today", max: 10, month: undefined }, fetchDay, signal)
      .then((list) => list.items.filter((i) => i.day === fetchDay))
      .catch(() => "failed" as const);
    return { source: data, day: fetchDay, found };
  }, [fetchDay, ask, data]);
  useAbortableTask(loadDay, {
    onSuccess: (read) => {
      if (read) remember(read.source, (c) => ({ days: { ...c.days, [read.day]: read.found } }));
    },
    onError: () => {},
  });
  const own = day ? fresh.days[day] : undefined;
  const dayItems: AgendaItem[] | null = !day || !loaded ? null : complete ? items.filter((i) => i.day === day) : own && own !== "failed" ? own : null;
  const failed = answer === "failed" || own === "failed";

  const weeks = monthGrid(Number(month.slice(0, 4)), Number(month.slice(5, 7)), WEEK_START).weeks;
  const monthDaysShown = weeks.flat().filter((d): d is string => !!d);
  const tabStop = focusDay && monthDaysShown.includes(focusDay) ? focusDay : (day ?? monthDaysShown[0]);
  const go = (to: string) => {
    setMonth(to);
    setFocusDay(null);
  };
  const keyDay = (e: ReactKeyboardEvent<HTMLElement>) => {
    const from = elementOf(e.target)?.closest<HTMLElement>("[data-date]")?.dataset.date;
    if (!from || e.altKey || e.ctrlKey || e.metaKey) return;
    const next = moveFocus(from, e.key, { weekStart: WEEK_START, shift: e.shiftKey });
    if (!next) return;
    e.preventDefault();
    setFocusDay(next);
    const same = e.currentTarget.querySelector<HTMLElement>(`[data-date="${next}"]`);
    if (same) same.focus();
    else {
      focusAfter.current = true;
      setMonth(monthOfDay(next));
    }
  };
  const monthName = new Intl.DateTimeFormat(LOCALE_TAG, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`));
  const weekday = (n: number) => new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "narrow", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, 7 + n)));
  const weekdayLong = (n: number) => new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, 7 + n)));
  const dayLabel = (d: string) => new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
  const entries = (n: number) => (n === 1 ? t(", 1 Termin", ", 1 event") : t(`, ${n} Termine`, `, ${n} events`));
  const nothing = !!loaded && !loaded.calendars && !loaded.total;
  const headId = `home-month-${widget.id}`;
  return (
    <>
      <Heading widget={widget} />
      <div className="home-month">
        <div className="home-month-head">
          <h3 id={headId} aria-live="polite">
            {monthName}
          </h3>
          {month !== home && (
            <button type="button" className="text-button home-month-today" onClick={() => {
                go(home);
                setPicked(null);
              }}>
              {t("Heute", "Today")}
            </button>
          )}
          <button type="button" className="icon-button" aria-label={t("Vorheriger Monat", "Previous month")} title={t("Vorheriger Monat", "Previous month")} onClick={() => go(stepMonth(month, -1))}>
            <CaretLeft size={14} aria-hidden />
          </button>
          <button type="button" className="icon-button" aria-label={t("Nächster Monat", "Next month")} title={t("Nächster Monat", "Next month")} onClick={() => go(stepMonth(month, 1))}>
            <CaretRight size={14} aria-hidden />
          </button>
        </div>
        <table ref={grid} className={`home-month-grid${loaded ? "" : " loading"}`} aria-labelledby={headId} onKeyDown={keyDay}>
          <thead>
            <tr>
              {weekdayOrder(WEEK_START).map((n) => (
                <th key={n} scope="col" abbr={weekdayLong(n)}>
                  {weekday(n)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((row, w) => (
              <tr key={w}>
                {row.map((d, n) => {
                  if (!d) return <td key={n} />;
                  const count = counts[d] ?? 0;
                  return (
                    <td key={n} className={`${d === env.today ? "today" : ""}${count ? " marked" : ""}${d === day ? " picked" : ""}`}>
                      <button
                        type="button"
                        className="home-month-day"
                        data-date={d}
                        tabIndex={d === tabStop ? 0 : -1}
                        onFocus={() => setFocusDay(d)}
                        aria-label={`${dayLabel(d)}${count ? entries(count) : ""}`}
                        aria-current={d === env.today ? "date" : undefined}
                        aria-pressed={d === day}
                        onClick={() => setPicked(d)}
                      >
                        <span>{Number(d.slice(8))}</span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {nothing ? (
        <Empty>{noCalendarHint(t)}</Empty>
      ) : (
        <div className="home-agenda-day home-month-list" aria-live="polite">
          {day && <h3>{dayHeading(day, env.today, t)}</h3>}
          {failed ? (
            <Empty>{t("Der Kalender konnte nicht geladen werden.", "The calendar could not be loaded.")}</Empty>
          ) : !day ? (
            <Empty>{t("Wähle einen Tag, um seine Termine zu sehen.", "Pick a day to see its events.")}</Empty>
          ) : !dayItems ? (
            <Loading />
          ) : !dayItems.length ? (
            <Empty>{t("An diesem Tag keine Termine.", "No events on this day.")}</Empty>
          ) : (
            <ul className="home-list [list-style:none] m-[0] p-[0] display-grid gap-fixed-1">
              {dayItems.map((i, n) => (
                <AgendaEntry key={`${i.title}:${n}`} item={i} />
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

function DatabaseWidget({ widget, config, data }: DataProps<"database">) {
  const t = useT();
  const env = useEnv();
  const open = useOpen();
  if (data.unconfigured)
    return (
      <>
        <Heading widget={widget} />
        <Unconfigured>{t("Wähle in den Einstellungen des Widgets eine Datenbank.", "Choose a database in the widget's settings.")}</Unconfigured>
      </>
    );
  const title = config.title || data.title || env.pages.find((p) => p.id === config.pageId)?.title || widgetName(widget, t);
  const head = (
    <div className="section-heading flex items-center justify-between home-widget-head">
      <h2 id={`home-widget-${widget.id}`}>
        <Table size={18} aria-hidden />
        {title}
      </h2>
      {data.view && <span className="home-count [font-variant-numeric:tabular-nums] overflow-hidden text-ellipsis whitespace-nowrap">{data.view}</span>}
      {data.url && <More onClick={() => open(data.url)}>{t("Öffnen", "Open")}</More>}
    </div>
  );
  if (data.locked || data.encrypted)
    return (
      <>
        {head}
        <Protected encrypted={data.encrypted} />
      </>
    );
  const items = data.items || [];
  const properties = data.properties || [];
  return (
    <>
      {head}
      {!items.length && <Empty>{t("Keine Einträge in dieser Ansicht.", "No records in this view.")}</Empty>}
      {config.style === "table" && items.length > 0 ? (
        <div className="home-table-wrap overflow-x-auto">
          <table className="home-table w-full border-collapse [font-size:var(--text-md)]">
            <thead>
              <tr>
                <th scope="col">{t("Name", "Name")}</th>
                {properties.map((p) => (
                  <th scope="col" key={p}>
                    {p}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.id}>
                  <td>
                    <button type="button" className="text-button" onClick={() => open(row.url)}>
                      {row.title}
                    </button>
                  </td>
                  {properties.map((p, i) => (
                    <td key={p}>{row.values[i]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : config.style === "board" && items.length > 0 ? (
        <div className="home-board flex gap-fixed-10 overflow-x-auto pb-fixed-4" role="list">
          {[...new Set(items.map((r) => r.values[0] || ""))].map((group) => (
            <div key={group} className="home-board-column flex-[0_0_theme(--spacing-fixed-168)] [background:var(--surface)] rounded-[theme(--spacing-fixed-8)] p-fixed-8 display-grid gap-fixed-6 [align-content:start]" role="listitem">
              <h3>{group || (properties[0] ? t("Ohne Wert", "No value") : t("Einträge", "Records"))}</h3>
              {items
                .filter((r) => (r.values[0] || "") === group)
                .map((row) => (
                  <button key={row.id} type="button" className="home-board-card justify-start text-left p-[theme(--spacing-fixed-7)_theme(--spacing-fixed-8)]" onClick={() => open(row.url)}>
                    {row.title}
                  </button>
                ))}
            </div>
          ))}
        </div>
      ) : (
        <ul className="home-list [list-style:none] m-[0] p-[0] display-grid gap-fixed-1">
          {items.map((row) => (
            <li key={row.id}>
              <button type="button" onClick={() => open(row.url)}>
                <span>{row.title}</span>
                {row.values.filter(Boolean).length > 0 && <small>{row.values.filter(Boolean).join(" · ")}</small>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!!data.total && data.total > items.length && <p className="home-foot [font-size:var(--text-sm)] text-muted-foreground m-[theme(--spacing-fixed-8)_0_0]">{t(`${data.total - items.length} weitere`, `${data.total - items.length} more`)}</p>}
    </>
  );
}

function PinnedWidget({ widget, config, data }: DataProps<"pinned">) {
  const t = useT();
  const env = useEnv();
  const open = useOpen();
  if (data.unconfigured)
    return (
      <>
        <Heading widget={widget} />
        <Unconfigured>{t("Wähle in den Einstellungen des Widgets eine Seite.", "Choose a page in the widget's settings.")}</Unconfigured>
      </>
    );
  const page = env.pages.find((p) => p.id === data.id);
  const title = config.title || page?.title || data.title || t("Ohne Titel", "Untitled");
  const icon = shownPageIcon(page?.icon || data.icon, page?.kind || data.kind);
  const items = data.items || [];
  return (
    <>
      <div className="section-heading flex items-center justify-between home-widget-head">
        <h2 id={`home-widget-${widget.id}`}>
          <PageIcon name={icon} size={18} />
          {title}
        </h2>
        <More onClick={() => env.openPage(data.id)}>{t("Öffnen", "Open")}</More>
      </div>
      {data.locked || data.encrypted ? (
        <Protected encrypted={data.encrypted} />
      ) : (
        <>
          {data.excerpt && <p className="home-excerpt [font-size:var(--text-md)] text-secondary-text [line-height:1.55] m-[0_0_theme(--spacing-fixed-10)] [display:-webkit-box] overflow-hidden">{data.excerpt}</p>}
          {items.length > 0 && (
            <ul className="home-list [list-style:none] m-[0] p-[0] display-grid gap-fixed-1">
              {items.map((item) => (
                <li key={item.id}>
                  <button type="button" onClick={() => open(item.url)}>
                    <PageIcon name={shownPageIcon(item.icon, item.kind)} size={16} />
                    <span>{item.title}</span>
                    {item.values && item.values.filter(Boolean).length > 0 && <small>{item.values.filter(Boolean).join(" · ")}</small>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!data.excerpt && !items.length && config.preview && <Empty>{t("Diese Seite ist noch leer.", "This page is still empty.")}</Empty>}
          {data.updatedAt && <p className="home-foot [font-size:var(--text-sm)] text-muted-foreground m-[theme(--spacing-fixed-8)_0_0]">{t("Bearbeitet", "Edited")} {relativeTime(data.updatedAt, env.clock, env.locale)}</p>}
        </>
      )}
    </>
  );
}

// mm:ss until a moment, ticking every second while shown.
function useCountdown(until: number | null, active: boolean, reload: HomeEnv["reload"]) {
  const [now, setNow] = useState(() => Date.now());
  const left = until ? Math.max(0, until - now) : 0;
  const ticking = !!until;
  const refreshEndedPhase = active && left === 0 ? reload : null;
  useSubscription(() => {
    refreshEndedPhase?.();
    const timer = ticking ? setInterval(() => setNow(Date.now()), 1000) : undefined;
    return () => clearInterval(timer);
  }, [ticking, refreshEndedPhase]);
  if (!until) return { left, text: "" };
  const m = Math.floor(left / 60000),
    s = Math.floor((left % 60000) / 1000);
  return { left, text: `${m}:${String(s).padStart(2, "0")}` };
}
function useElapsed(since: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useInterval(() => setNow(Date.now()), since ? 1000 : null);
  if (!since) return "";
  const total = Math.max(0, Math.floor((now - since) / 1000));
  const h = Math.floor(total / 3600),
    m = Math.floor((total % 3600) / 60),
    s = total % 60;
  return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(s).padStart(2, "0")}`;
}
function FocusWidget({ widget, config, data }: DataProps<"focus">) {
  const t = useT();
  const env = useEnv();
  const open = useOpen();
  const [busy, setBusy] = useState(false);
  const phase = data.phase;
  const countdown = useCountdown(phase === "focus" ? data.focusEndsAt : phase === "break" ? data.breakEndsAt : null, phase !== "idle", env.reload);
  const timer = data.timer;
  const elapsed = useElapsed(timer?.start ?? null);
  const suggestions: TimeTarget[] = Array.isArray(data.suggestions) ? data.suggestions : [];
  const [picking, setPicking] = useState(false);
  const run = async (body: FocusAction) => {
    setBusy(true);
    const ok = await runWidgetAction(env, body);
    setBusy(false);
    return ok;
  };
  // A focus session books to the record whose timer runs (#966): its time
  // is recorded there and the timer stops with the focus time.
  const linked = timer?.title && timer.pageId && timer.rowId && timer.fieldId ? { pageId: timer.pageId, rowId: timer.rowId, fieldId: timer.fieldId } : null;
  // One running timer per person: starting here stops the one before.
  const track = async (target: TimeTarget) => {
    const before = timer?.title && timer.rowId !== target.rowId ? timer.title : "";
    const result = await run({ action: "timer.start", pageId: target.pageId, rowId: target.rowId, fieldId: target.fieldId });
    if (!result) return;
    setPicking(false);
    // The timer's notices (modules/ui/ui/row-timer.tsx) load with the first
    // start, not with every signed-in page that carries the start page.
    const { offerUndoStart, timerChanged } = await import("@/modules/ui/ui/row-timer");
    timerChanged();
    const text = before
      ? t(`Zeit läuft jetzt auf „${target.title}“ – „${before}“ gestoppt.`, `Now tracking “${target.title}” – “${before}” stopped.`)
      : t(`Zeit läuft auf „${target.title}“.`, `Tracking “${target.title}”.`);
    // #1107: "Rückgängig" like a view's ▶️ or the record's Start (#1030):
    // the new timer goes and the one it stopped runs on.
    const entryId = z.string().safeParse(result.entryId).data;
    if (entryId) offerUndoStart(t, { pageId: target.pageId, entryId, title: target.title, text }, env.reload);
    else env.notify(text);
  };
  return (
    <>
      <Heading widget={widget} />
      <div className={`home-focus phase-${phase}`}>
        {phase === "idle" ? (
          <div className="home-focus-start flex flex-wrap gap-fixed-8">
            {[...new Set([config.minutes, 25, 50])].slice(0, 3).map((minutes) => (
              <button key={minutes} type="button" className="button compact" disabled={busy} onClick={() => run({ action: "focus.start", minutes, breakMinutes: 5, ...linked }).catch(env.notifyError)}>
                <Play size={14} aria-hidden />
                {t(`${minutes} Min.`, `${minutes} min`)}
              </button>
            ))}
          </div>
        ) : (
          <div className="home-focus-running flex items-center gap-fixed-12 flex-wrap">
            <span className="home-focus-phase [font-size:var(--text-sm)] uppercase text-muted-foreground [font-weight:600]">{phase === "focus" ? t("Fokus", "Focus") : t("Pause", "Break")}</span>
            <strong className="home-focus-clock [font-size:var(--text-display-28)] [font-weight:600] [font-variant-numeric:tabular-nums]" aria-live="off">
              {countdown.text}
            </strong>
            <button type="button" className="button compact" disabled={busy} onClick={() => run({ action: "focus.stop" }).catch(env.notifyError)}>
              <Stop size={14} aria-hidden />
              {t("Beenden", "Stop")}
            </button>
          </div>
        )}
        {timer && (
          <div className="home-timer flex items-center gap-fixed-8 mt-fixed-10 p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-8)] rounded-[theme(--spacing-fixed-8)] [background:var(--surface)] [font-size:var(--text-md)] [font-variant-numeric:tabular-nums]">
            <button type="button" className="text-button" onClick={() => open(timer.url)}>
              {timer.title || t("Zeiterfassung", "Time tracking")}
            </button>
            <span>{elapsed}</span>
            <button type="button" className="icon-button" aria-label={t("Zeiterfassung stoppen", "Stop time tracking")} disabled={busy} onClick={() => run({ action: "timer.stop" }).catch(env.notifyError)}>
              <Stop size={14} />
            </button>
          </div>
        )}
        {phase === "idle" && linked && (
          <p className="home-track-note muted small">{t(`Fokuszeit wird auf „${timer!.title}“ gebucht.`, `Focus time is booked to “${timer!.title}”.`)}</p>
        )}
        <TrackTime suggestions={suggestions} busy={busy} picking={picking} setPicking={setPicking} onTrack={(target) => track(target).catch(env.notifyError)} />
        <p className="home-foot [font-size:var(--text-sm)] text-muted-foreground m-[theme(--spacing-fixed-8)_0_0]">
          {t("Heute", "Today")} {trackedTime(data.todaySeconds, data.today)} · {t("Diese Woche", "This week")} {trackedTime(data.weekSeconds, data.week)}
        </p>
      </div>
    </>
  );
}

// "Worauf buchen?" (#966): up to three suggestions as chips – scheduled
// now, next today, tracked recently – and a search over the records of
// databases with time tracking the person may track on (modules/home/time-targets.ts).
function TrackTime({
  suggestions,
  busy,
  picking,
  setPicking,
  onTrack,
}: {
  suggestions: TimeTarget[];
  busy: boolean;
  picking: boolean;
  setPicking: (open: boolean) => void;
  onTrack: (target: TimeTarget) => void;
}) {
  const t = useT();
  const reasonText = (s: TimeTarget) =>
    s.reason === "now" ? t("Jetzt", "Now") : s.reason === "next" ? (s.startMs ? clockTime(new Date(s.startMs).toISOString()) : t("Heute", "Today")) : t("Zuletzt", "Recent");
  const ReasonIcon = (s: TimeTarget) => (s.reason === "now" ? Clock : s.reason === "next" ? CalendarBlank : ClockCounterClockwise);
  return (
    <div className="home-track flex flex-col gap-fixed-6 mt-fixed-10">
      {suggestions.length > 0 && (
        <ul className="home-track-chips flex flex-wrap gap-fixed-6 m-[0] p-[0] [list-style:none]" aria-label={t("Vorschläge zum Buchen", "Suggestions to track")}>
          {suggestions.map((s) => {
            const Icon = ReasonIcon(s);
            return (
              <li key={s.rowId}>
                <button
                  type="button"
                  className="home-track-chip inline-flex items-center gap-fixed-5 max-w-full min-h-fixed-28 p-[theme(--spacing-fixed-3)_theme(--spacing-fixed-10)]"
                  disabled={busy}
                  title={`${s.title} · ${s.database}`}
                  aria-label={t(`Zeit erfassen auf „${s.title}“ (${s.database}, ${reasonText(s)})`, `Track time on “${s.title}” (${s.database}, ${reasonText(s)})`)}
                  onClick={() => onTrack(s)}
                >
                  <Icon size={13} aria-hidden />
                  <span className="home-track-reason [font-variant-numeric:tabular-nums] whitespace-nowrap">{reasonText(s)}</span>
                  <span className="home-track-title min-w-[0] overflow-hidden text-ellipsis whitespace-nowrap">{s.title}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {picking ? (
        <TrackSearch busy={busy} onTrack={onTrack} onClose={() => setPicking(false)} />
      ) : (
        <button type="button" className="text-button home-track-open" onClick={() => setPicking(true)}>
          <MagnifyingGlass size={13} aria-hidden />
          {t("Worauf buchen?", "Track time on…")}
        </button>
      )}
    </div>
  );
}

function TrackSearch({ busy, onTrack, onClose }: { busy: boolean; onTrack: (target: TimeTarget) => void; onClose: () => void }) {
  const t = useT();
  const env = useEnv();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<TimeTarget[] | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const focusInput = (node: HTMLInputElement | null) => {
    input.current = node;
    node?.focus();
  };
  const list = useRef<HTMLUListElement>(null);
  const workspaceId = env.boot.workspace.id;
  const q = query.trim();
  const search = useCallback(async (signal: AbortSignal) => {
    if (!q) return null;
    const params = new URLSearchParams({ workspace: workspaceId, kind: "time", q });
    const result = await api<{ targets: TimeTarget[] }>(`/api/home/options?${params}`, undefined, {}, signal);
    return result.targets;
  }, [q, workspaceId]);
  useAbortableTask(search, {
    delay: q ? 250 : undefined,
    onStart: () => setResults(null),
    onSuccess: setResults,
    onError: () => setResults([]),
  });
  const buttons = () => [...(list.current?.querySelectorAll("button") ?? [])];
  return (
    <div
      className="home-track-search flex flex-col gap-fixed-4"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          const all = buttons();
          if (!all.length) return;
          e.preventDefault();
          const at = all.findIndex((button) => button === document.activeElement);
          const next = e.key === "ArrowDown" ? Math.min(all.length - 1, at + 1) : at - 1;
          if (next < 0) input.current?.focus();
          else all[next].focus();
        }
      }}
    >
      <div className="home-track-field flex items-center gap-fixed-6 p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-4)_theme(--spacing-fixed-2)_theme(--spacing-fixed-8)] [background:var(--bg)]">
        <MagnifyingGlass size={14} aria-hidden />
        <input
          ref={focusInput}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("Eintrag suchen …", "Search records …")}
          aria-label={t("Eintrag zum Buchen suchen", "Search a record to track time on")}
          autoComplete="off"
          spellCheck={false}
        />
        <button type="button" className="icon-button" aria-label={t("Suche schließen", "Close the search")} onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      {results !== null &&
        (results.length ? (
          <ul ref={list} className="home-track-results m-[0] p-[0] [list-style:none] max-h-fixed-200 overflow-y-auto" aria-label={t("Gefundene Einträge", "Records found")}>
            {results.map((r) => (
              <li key={r.rowId}>
                <button type="button" disabled={busy} onClick={() => onTrack(r)}>
                  <span className="home-track-title min-w-[0] overflow-hidden text-ellipsis whitespace-nowrap">{r.title}</span>
                  <small>{r.database}</small>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small" role="status">
            {t("Nichts gefunden – nur Einträge aus Datenbanken mit Zeiterfassung, die du bearbeiten darfst.", "Nothing found – only records of databases with time tracking that you may edit.")}
          </p>
        ))}
    </div>
  );
}

function HabitsWidget({ widget, data }: { widget: HomeWidget; data: WidgetData["habits"] }) {
  const t = useT();
  const env = useEnv();
  const habits = data.habits;
  const [pending, setPending] = useState<Record<string, boolean>>({});
  if (!habits)
    return (
      <>
        <Heading widget={widget} />
        <Unconfigured>{t("Erstelle eine Datenbank mit einem Datum und Checkboxen – jede Spalte ist eine Gewohnheit.", "Create a database with a date and checkboxes – each one is a habit.")}</Unconfigured>
      </>
    );
  if (habits.locked || habits.encrypted)
    return (
      <>
        <Heading widget={widget} />
        <Protected encrypted={habits.encrypted} />
      </>
    );
  const items: { fieldId: string; name: string; done: boolean }[] = habits.items || [];
  const done = items.filter((i) => pending[i.fieldId] ?? i.done).length;
  return (
    <>
      <Heading widget={widget}>
        <span className="home-count [font-variant-numeric:tabular-nums] overflow-hidden text-ellipsis whitespace-nowrap">
          {done}/{items.length}
        </span>
      </Heading>
      <div className="home-progress h-fixed-6 rounded-[theme(--spacing-fixed-3)] [background:var(--surface)] overflow-hidden mb-fixed-8" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done} aria-label={habits.name}>
        <i style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} />
      </div>
      <ul className="home-list [list-style:none] m-[0] p-[0] display-grid gap-fixed-1 home-habits">
        {items.map((item) => {
          const checked = pending[item.fieldId] ?? item.done;
          return (
            <li key={item.fieldId}>
              <label>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!habits.canWrite}
                  onChange={async (e) => {
                    const value = e.target.checked;
                    setPending((p) => ({ ...p, [item.fieldId]: value }));
                    const ok = await runWidgetAction(env, { action: "habit.check", pageId: habits.id, fieldId: item.fieldId, done: value, today: env.today });
                    if (!ok)
                      setPending((p) => {
                        const next = { ...p };
                        delete next[item.fieldId];
                        return next;
                      });
                  }}
                />
                {item.name}
              </label>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function CounterWidget({ widget, data }: { widget: HomeWidget; data: WidgetData["counter"] }) {
  const t = useT();
  const open = useOpen();
  if (data.unconfigured)
    return (
      <>
        <Heading widget={widget} />
        <Unconfigured>{t("Wähle in den Einstellungen des Widgets eine Datenbank.", "Choose a database in the widget's settings.")}</Unconfigured>
      </>
    );
  if (data.locked || data.encrypted)
    return (
      <>
        <Heading widget={widget} />
        <Protected encrypted={data.encrypted} />
      </>
    );
  const own = widget.config.title;
  const history = data.history || [];
  return (
    <>
      <div className="section-heading flex items-center justify-between home-widget-head">
        <h2 id={`home-widget-${widget.id}`}>{own || data.title || widgetName(widget, t)}</h2>
        {data.url && <More onClick={() => open(data.url)}>{t("Öffnen", "Open")}</More>}
      </div>
      <p className="home-metric flex items-baseline gap-fixed-10 flex-wrap m-[0_0_theme(--spacing-fixed-6)]">
        <strong>{data.formatted}</strong>
        <span>
          {data.label}
          {data.view ? ` · ${data.view}` : ""}
        </span>
      </p>
      {history.length > 1 && <Sparkline values={history.map((h) => h.value)} label={t("Verlauf der letzten 14 Tage", "History of the last 14 days")} height={36} />}
    </>
  );
}

function ActivityWidget({ widget, data }: { widget: HomeWidget; data: WidgetData["activity"] }) {
  const t = useT();
  const env = useEnv();
  const items = data.items || [];
  return (
    <>
      <Heading widget={widget} />
      {!items.length && <Empty>{t("Noch keine Änderungen.", "No changes yet.")}</Empty>}
      <ul className="home-list [list-style:none] m-[0] p-[0] display-grid gap-fixed-1 home-activity">
        {items.map((item, i) => {
          // Titles of encrypted spaces come decrypted from the sidebar.
          const title = item.type === "page" ? env.pages.find((p) => p.id === item.pageId)?.title || item.title : item.title;
          const who = item.mine ? t("Du", "You") : item.by || t("Jemand", "Someone");
          return (
            <li key={`${item.pageId}:${item.rowId}:${i}`}>
              <button type="button" onClick={() => env.openPage(item.pageId, { pageId: item.pageId, ...(!!item.rowId && { rowId: item.rowId }) })}>
                <PageIcon name={item.type === "record" ? "file" : item.icon} size={16} />
                <span>
                  <strong>{title}</strong>
                  <small>
                    {item.type === "record" ? t(`${who} · in ${item.page}`, `${who} · in ${item.page}`) : who}
                  </small>
                </span>
                <small>{relativeTime(new Date(item.at).toISOString(), env.clock, env.locale)}</small>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function StatsWidget({ widget, data }: { widget: HomeWidget; data: WidgetData["stats"] }) {
  const t = useT();
  const tiles = [
    { value: data.pagesEdited, label: t("Seiten bearbeitet", "Pages edited") },
    { value: data.pagesEditedByMe, label: t("davon von dir", "by you") },
    { value: data.recordsDone, label: t("Einträge erledigt", "Records completed") },
    { value: data.openTasks, label: data.overdueTasks ? t(`offene Aufgaben (${data.overdueTasks} überfällig)`, `open tasks (${data.overdueTasks} overdue)`) : t("offene Aufgaben", "open tasks") },
    { value: trackedTime(data.seconds, data.hours), label: t("Zeit erfasst", "Time tracked") },
  ];
  return (
    <>
      <Heading widget={widget} />
      <dl className="home-stats display-grid grid-cols-[repeat(auto-fill,_minmax(theme(--spacing-fixed-120),_1fr))] gap-fixed-10 m-[0]">
        {tiles.map((tile) => (
          <div key={tile.label}>
            <dt>{tile.label}</dt>
            <dd>{tile.value ?? 0}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function InstanceWidget({ widget, data }: { widget: HomeWidget; data: WidgetData["instance"] }) {
  const t = useT();
  const issues = data.issues || [];
  return (
    <>
      <Heading widget={widget} action={<More onClick={() => (location.hash = settingsHash({ area: "admin" }))}>{t("Einstellungen: Instanz", "Settings: instance")}</More>} />
      <p className={`home-instance level-${data.level}`}>
        {data.level === "ok" ? <CheckCircle size={18} weight="fill" aria-hidden /> : <WarningCircle size={18} weight="fill" aria-hidden />}
        {data.level === "ok" ? t("Alles in Ordnung", "All good") : data.level === "critical" ? t("Kritisch", "Critical") : t("Warnung", "Warning")}
      </p>
      {issues.length > 0 && (
        <ul className="home-list [list-style:none] m-[0] p-[0] display-grid gap-fixed-1">
          {issues.map((issue) => (
            <li key={issue.code}>
              <span>
                {issue.text}
                {issue.value !== undefined ? ` (${issue.value})` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// "Fällige Karten" (docs/specs/flashcards.md §10.1): what is left today per
// deck – new, in learning steps, due – the person's own, with the streak
// and "Lernen", which opens the screen #study.
type StudyDeckLine = { pageId: string; title: string; icon: string; new: number; learning: number; review: number };
function StudyWidget({ widget, data }: { widget: HomeWidget; data: WidgetData["study"] }) {
  const t = useT();
  const decks = data.decks || [];
  const due = Number(data.due || 0);
  const streak = Number(data.streak || 0);
  if (!decks.length)
    return (
      <>
        <Heading widget={widget} />
        <Unconfigured>
          {t("Noch keine Lernkarten: Erstelle eine Datenbank der Art „Lernkarten“ oder füge einer Datenbank die Ansicht „Lernen“ hinzu.", "No flashcards yet: create a database of the kind “Flashcards” or add the view “Study” to a database.")}
        </Unconfigured>
      </>
    );
  return (
    <>
      <Heading widget={widget}>
        {streak > 0 && (
          <span className="home-count [font-variant-numeric:tabular-nums] overflow-hidden text-ellipsis whitespace-nowrap home-study-streak" title={t(`${streak} Lerntage in Folge`, `${streak} study days in a row`)}>
            {t(`Serie ${streak}`, `Streak ${streak}`)}
          </span>
        )}
      </Heading>
      <p className="home-study-total m-[theme(--spacing-fixed-2)_0_theme(--spacing-fixed-6)] text-secondary-text">
        <strong>{formatNumber(due)}</strong> {due === 1 ? t("Karte fällig", "card due") : t("Karten fällig", "cards due")}
      </p>
      <ul className="home-list [list-style:none] m-[0] p-[0] display-grid gap-fixed-1 home-study-decks">
        {decks.map((d) => (
          <li key={d.pageId}>
            <a href={`/#page=${d.pageId}`}>
              <PageIcon name={shownPageIcon(d.icon, "database")} size={15} />
              <span className="home-study-title">{d.title || t("Ohne Titel", "Untitled")}</span>
              <small>{t(`${d.new} neu · ${d.learning + d.review} fällig`, `${d.new} new · ${d.learning + d.review} due`)}</small>
            </a>
          </li>
        ))}
      </ul>
      {Number(data.more) > 0 && <p className="muted">{t(`und ${data.more} weitere Stapel`, `and ${data.more} more decks`)}</p>}
      <a className={`button compact home-study-start${due ? " primary" : ""}`} href="/#study">
        {due === 0 ? t("Für heute geschafft", "Done for today") : t("Lernen", "Study")}
      </a>
    </>
  );
}

// The person's own pages created and edited (modules/home/my-activity.ts): the
// number, the change against the same stretch of the period before and a
// small chart per day (per month for a year). The period is chosen here
// and kept in the widget's settings.
function MyActivityWidget({ widget, config, data }: DataProps<"myActivity">) {
  const t = useT();
  const env = useEnv();
  const [period, setPeriod] = useState<ActivityPeriod>(config.period);
  const [sourcePeriod, setSourcePeriod] = useState(config.period);
  if (config.period !== sourcePeriod) {
    setSourcePeriod(config.period);
    setPeriod(config.period);
  }
  const choose = (next: ActivityPeriod) => {
    if (next === period) return;
    setPeriod(next);
    env.saveConfig(widget.id, { period: next });
  };
  const names: [ActivityPeriod, string][] = [
    ["week", t("Woche", "Week")],
    ["month", t("Monat", "Month")],
    ["year", t("Jahr", "Year")],
  ];
  const result = data;
  const current = result.period === period;
  const before = period === "week" ? t("ggü. Vorwoche", "vs. last week") : period === "month" ? t("ggü. Vormonat", "vs. last month") : t("ggü. Vorjahr", "vs. last year");
  const empty = current && !result.created.total && !result.edited.total && !result.created.previous && !result.edited.previous;
  const utc = (day: string) => new Date(`${day.length === 7 ? `${day}-01` : day}T00:00:00Z`);
  const label = (bucket: string) =>
    result.unit === "month"
      ? utc(bucket).toLocaleDateString(LOCALE_TAG, { month: "short", timeZone: "UTC" })
      : period === "week"
        ? utc(bucket).toLocaleDateString(LOCALE_TAG, { weekday: "short", timeZone: "UTC" })
        : String(Number(bucket.slice(8)));
  const tip = (bucket: string) =>
    result.unit === "month"
      ? utc(bucket).toLocaleDateString(LOCALE_TAG, { month: "long", year: "numeric", timeZone: "UTC" })
      : displayWeekdayDate(utc(bucket), LOCALE_TAG, "long", "UTC");
  const day = (value: string) => displayDate(utc(value), "UTC");
  const span = current ? `${day(result.from)} – ${day(result.to)}` : "";
  const figures: { key: "created" | "edited"; label: string; color: number }[] = [
    { key: "created", label: t("Seiten erstellt", "Pages created"), color: 0 },
    { key: "edited", label: t("Seiten bearbeitet", "Pages edited"), color: 1 },
  ];
  const change = (f: ActivityFigure) => {
    const delta = f.total - f.previous;
    return `${delta > 0 ? "+" : delta < 0 ? "−" : "±"}${formatNumber(Math.abs(delta))} ${before}`;
  };
  return (
    <>
      <Heading widget={widget}>
        <div className="segmented home-mine-period" role="radiogroup" aria-label={t("Zeitraum", "Period")}>
          {names.map(([value, name]) => (
            <label key={value} data-active={period === value}>
              <input type="radio" name={`home-period-${widget.id}`} checked={period === value} onChange={() => choose(value)} />
              {name}
            </label>
          ))}
        </div>
      </Heading>
      {!current ? (
        <Loading />
      ) : empty ? (
        <Empty>{t("Noch nichts in diesem Zeitraum. Sobald du Seiten erstellst oder bearbeitest, erscheinen sie hier.", "Nothing in this period yet. Once you create or edit pages, they show up here.")}</Empty>
      ) : (
        <>
          <div className="home-mine display-grid gap-fixed-10">
            {figures.map(({ key, label: name, color }) => {
              const f = result[key];
              return (
                <section key={key} className="home-mine-figure min-w-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)_theme(--spacing-fixed-6)] rounded-[theme(--spacing-fixed-9)] [background:var(--surface)]" aria-label={name}>
                  <h3>{name}</h3>
                  <p className="home-mine-value flex items-baseline flex-wrap gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-8)] m-[theme(--spacing-fixed-2)_0_theme(--spacing-fixed-4)]">
                    <strong>{formatNumber(f.total)}</strong>
                    <span title={t(`Vorheriger Zeitraum bis zum gleichen Tag: ${formatNumber(f.previous)}`, `Previous period up to the same day: ${formatNumber(f.previous)}`)}>{change(f)}</span>
                  </p>
                  <BarChart
                    title={`${name} – ${names.find(([v]) => v === period)![1]}`}
                    description={result.unit === "month" ? t(`Pro Monat, ${span}`, `Per month, ${span}`) : t(`Pro Tag, ${span}`, `Per day, ${span}`)}
                    labels={result.buckets.map(label)}
                    tips={result.buckets.map(tip)}
                    series={[{ key, label: name, values: f.series, color }]}
                    formatY={(n) => formatNumber(n)}
                    height={112}
                  />
                </section>
              );
            })}
          </div>
          <ChartTable
            caption={`${widgetName(widget, t)}: ${span}`}
            head={[result.unit === "month" ? t("Monat", "Month") : t("Tag", "Day"), ...figures.map((f) => f.label)]}
            rows={result.buckets.flatMap((bucket, i) => (result.created.series[i] === null ? [] : [[tip(bucket), formatNumber(result.created.series[i] || 0), formatNumber(result.edited.series[i] || 0)]]))}
          />
        </>
      )}
      <p className="home-mine-note m-[theme(--spacing-fixed-6)_0_0] [font-size:var(--text-sm)] text-muted-foreground">{t("Nur du siehst diese Zahlen.", "Only you see these numbers.")}</p>
    </>
  );
}
