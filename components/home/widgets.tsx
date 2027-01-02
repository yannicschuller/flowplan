"use client";
// The widgets of the start page as they show (components/home/home.tsx).
// Widgets from the bootstrap (pages, favourites, inbox …) render at once;
// the others get their data from POST /api/home/data (lib/home-widgets.ts),
// already limited to what the person may see. The editing tools live in
// components/home/home-editor.tsx and load only when needed.
import { oneDayPerJournal } from "@/lib/journal-nav";
import { createContext, lazy, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { loadView } from "../load-view";
import { widgetTaskFilters } from "@/lib/home-task-filters";
import {
  ArrowUpRight,
  Check,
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
import { counted } from "@/lib/counted";
import { useT } from "../i18n";
import { moduleShownIn, QUICK_ACTION_MODULE } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { settingsHash } from "@/lib/settings-sections";
import { WidgetSkeleton } from "../skeleton";
import { LoadFailed, LoadState, SearchFailed } from "../load-state";
import { PageMarks } from "../page-marks";
import { api, PageIcon } from "../ui";
import { Sparkline } from "../sparkline";
import { BarChart, ChartTable } from "../charts";
import { formatNumber } from "@/lib/field-format";
import { LOCALE_TAG, WEEK_START } from "@/lib/locale-tag";
import { useWeekNumbers } from "@/lib/week-numbers-pref-client";
import { WeekNumberCell, WeekNumberHead } from "../week-number";
import { serverMessage } from "@/lib/server-message";
import { notificationLine } from "@/lib/notification-display";
import { formatDateValueHere, meetingWhenHere } from "@/lib/clock-date";
import { notificationUrl, parsePageLocation, type PageLocation } from "@/lib/page-location";
import { shownPageIcon } from "@/lib/page-link-icons";
import { dueLabel, dueState } from "@/lib/task-due";
import { TickBox, canTick, useTicks, type TickTask } from "../calendar-tick";
import { useCaptureTargets } from "../capture-target";
import { useExternalEvent, type ExternalEventItem } from "../external-event-open";
import { Select } from "../select";
import type { Bootstrap, Page, PageKind } from "@/lib/types";
import type { Locale } from "@/lib/i18n";
import { MAX_FLOWLET_WIDGET_DATA, RECENT_MAX, type ActivityPeriod, type HomeWidget, type WidgetConfig } from "@/lib/home-layout-schema";
import type { ActivityFigure, MyActivity } from "@/lib/my-activity";
import { calendarSwatch } from "@/lib/calendar-color";
import { taskTicked } from "@/lib/task-done-sound-client";
import type { TimeTarget } from "@/lib/time-targets";
import { FlowletMenu } from "../flowlet-menu";
import type { FlowletMenuState } from "../flowlet-block";
import { widgetIcon, widgetName } from "./meta";
import { opensKeyboard } from "../dialog-focus";
import { focusSoon, useInlineForm } from "../focus-after";
import { cardValueText } from "../card-value";
import { contextOf, isEmptyValue } from "@/lib/page-properties";
import { clockTime, dayHeading, greeting, localZone, longDate, relativeTime, trackedTime } from "./format";
import { moveFocus } from "@/lib/date-grid";
import { dayComplete, monthOfDay, shownDay, stepMonth } from "@/lib/home-month";
import { entryTime, monthGrid, weekdayOrder } from "@/lib/sidebar-month";
import "@/app/home-month-row.css";

// ---- What the widgets get from the start page ----

export type WidgetResult = { id: string; kind: string; ok: true; data: Record<string, any> } | { id: string; kind: string; ok: false; status: number; error: string };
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
  // The last request for them failed (a widget without data says so).
  dataError: unknown;
  openPage: (id: string, target?: PageLocation) => void;
  addPage: (kind?: PageKind) => void;
  openCapture: () => void;
  go: (screen: "inbox" | "tasks") => void;
  mutate: (body: Record<string, unknown>) => Promise<unknown>;
  notify: (message: string) => void;
  notifyError: (error: unknown) => void;
  // A widget action (lib/home-widgets.ts); the data reloads afterwards.
  // Its answer, or null when it failed (the error is shown).
  action: (body: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  // Fetches the widgets' data again.
  reload: () => void;
  // The same for a widget whose own result failed.
  retry: (widgetId: string) => void;
  saveNote: (widgetId: string, text: string) => void;
  // A setting changed on the widget itself (lib/home-layout.ts saveHomeConfig).
  saveConfig: (widgetId: string, config: Record<string, unknown>) => void;
};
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
      <div className="home-widget-body" inert={env.editing}>
        {children ?? <WidgetBody widget={widget} />}
      </div>
    </section>
  );
}

function Heading({ widget, action, children }: { widget: HomeWidget; action?: ReactNode; children?: ReactNode }) {
  const t = useT();
  const Icon = widgetIcon(widget);
  return (
    <div className="section-heading home-widget-head">
      <h2 id={`home-widget-${widget.id}`}>
        <Icon size={18} aria-hidden />
        {widgetName(widget, t)}
      </h2>
      {children}
      {action}
    </div>
  );
}
// A page's title with its marks (lock, key) as in the page tree (#1880),
// inside the element that holds the title: it shortens itself, they stay.
function MarkedTitle({ page, children }: { page: Page | undefined; children: ReactNode }) {
  if (!page?.locked && !page?.protected_at) return children;
  return (
    <span className="home-marked">
      <span>{children}</span>
      <PageMarks page={page} />
    </span>
  );
}
function Empty({ children }: { children: ReactNode }) {
  return <p className="home-empty">{children}</p>;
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
  return useEnv().data[widget.id];
}
// In the shape of a widget's list (components/skeleton.tsx).
function Loading() {
  return <WidgetSkeleton />;
}
function Failed({ result }: { result: Extract<WidgetResult, { ok: false }> }) {
  const t = useT();
  const { retry } = useEnv();
  const error = useMemo(() => ({ status: result.status, message: result.error }), [result]);
  // The server's trouble, not the widget's settings or rights: it can go by itself.
  if (result.status >= 500 || result.status === 429) return <LoadFailed size="sm" error={error} onRetry={() => retry(result.id)} />;
  return (
    <p className="home-empty home-failed">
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
    <p className="home-empty home-protected">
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
  return <p className="home-empty home-unconfigured">{children}</p>;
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
  const { dataError, reload } = useEnv();
  if (!result)
    return (
      <>
        <Heading widget={widget} />
        <LoadState error={dataError} onRetry={reload} size="sm">
          <Loading />
        </LoadState>
      </>
    );
  if (!result.ok)
    return (
      <>
        <Heading widget={widget} />
        <Failed result={result} />
      </>
    );
  const data = result.data;
  switch (widget.kind) {
    case "tasks":
      return <TasksWidget widget={widget} config={widget.config} data={data} />;
    case "journal":
      return <JournalWidget widget={widget} config={widget.config} data={data} />;
    case "calendar":
      return <CalendarWidget widget={widget} config={widget.config} data={data} />;
    case "database":
      return <DatabaseWidget widget={widget} config={widget.config} data={data} />;
    case "pinned":
      return <PinnedWidget widget={widget} config={widget.config} data={data} />;
    case "focus":
      return <FocusWidget widget={widget} config={widget.config} data={data} />;
    case "habits":
      return <HabitsWidget widget={widget} data={data} />;
    case "counter":
      return <CounterWidget widget={widget} data={data} />;
    case "activity":
      return <ActivityWidget widget={widget} data={data} />;
    case "stats":
      return <StatsWidget widget={widget} data={data} />;
    case "instance":
      return <InstanceWidget widget={widget} data={data} />;
    case "myActivity":
      return <MyActivityWidget widget={widget} config={widget.config} data={data} />;
    case "study":
      return <StudyWidget widget={widget} data={data} />;
    default:
      return null;
  }
}

type Props<K extends HomeWidget["kind"]> = { widget: HomeWidget; config: WidgetConfig<K> };
type DataProps<K extends HomeWidget["kind"]> = Props<K> & { data: Record<string, any> };

function GreetingWidget({ config }: Props<"greeting">) {
  const t = useT();
  const env = useEnv();
  return (
    <div className="home-greeting">
      <span className="eyebrow">{config.showDate && env.clock !== null ? longDate(env.clock).toLocaleUpperCase() : t("DEIN ARBEITSBEREICH", "YOUR WORKSPACE")}</span>
      <h1>
        {greeting(env.clock, t)}, {env.boot.user.name.split(" ")[0]}
        <span className="greeting-dot">.</span>
      </h1>
      {config.showMessage && <p>{config.message || t("Gute Ideen beginnen hier. Mach dort weiter, wo du aufgehört hast.", "Good ideas start here. Pick up where you left off.")}</p>}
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
    typeof at === "number" ? relativeTime(new Date(at).toISOString(), env.clock, env.locale) : relativeTime(at, env.clock, env.locale);
  // Whole phrases: some languages put the time first.
  const noteOf = (time: string) => (viewed ? t(`Angesehen ${time}`, `Viewed ${time}`) : t(`Bearbeitet ${time}`, `Edited ${time}`));
  return (
    <>
      <Heading widget={widget}>
        {!viewed && (
          <span className="home-page-count">
            {(() => {
              // Journal days apart (#49): "120 Seiten · 340 Journaltage".
              const counts = env.boot.pageCounts;
              const shown = counted(t, "pages", counts ? counts.pages : env.pages.length) + (counts?.days ? ` · ${counted(t, "journalDays", counts.days)}` : "");
              return t(`${shown} in deinem Arbeitsbereich`, `${shown} in your workspace`);
            })()}
          </span>
        )}
      </Heading>
      {!shown.length && <Empty>{viewed ? t("Noch nichts geöffnet.", "Nothing opened yet.") : t("Noch keine Seiten.", "No pages yet.")}</Empty>}
      {config.style === "row" ? (
        <RecentRow label={widgetName(widget, t)} count={shown.length} first={shown[0]?.page.id}>
          {shown.map(({ page: p, at }, i) => (
            <RecentCard key={p.id} page={p} index={i} note={noteOf(when(at))} />
          ))}
        </RecentRow>
      ) : config.style === "cards" ? (
        <div className="recent-grid">
          {shown.map(({ page: p, at }, i) => (
            <RecentCard key={p.id} page={p} index={i} note={noteOf(when(at))} />
          ))}
        </div>
      ) : (
        <div className="visited-list">
          {shown.map(({ page: p, at }) => (
            <button key={p.id} type="button" data-prefetch-page={p.id} onClick={() => env.openPage(p.id)}>
              <PageIcon name={shownPageIcon(p.icon, p.kind)} size={16} />
              <span>
                <MarkedTitle page={p}>{p.title || t("Ohne Titel", "Untitled")}</MarkedTitle>
              </span>
              <small>{when(at)}</small>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

// The pictures of the cards: a page of any other kind shows a sheet.
const MINI: Record<string, string> = { database: "board", folder: "folder", whiteboard: "whiteboard", journal: "journal", dashboard: "dashboard", notebook: "notebook", workflow: "workflow" };
// A page as a card with a picture of its kind (the cards and the row) (#2132).
function RecentCard({ page: p, index, note }: { page: Page; index: number; note: string }) {
  const t = useT();
  const env = useEnv();
  return (
    <button type="button" className="recent-card" data-prefetch-page={p.id} onClick={() => env.openPage(p.id)}>
      <div className={`recent-illustration illustration-${index % 4}`}>
        <PageIcon name={shownPageIcon(p.icon, p.kind)} size={38} />
        {/* Three strokes, drawn per kind (app/home-cards.css). */}
        <div className={`mini-${MINI[p.kind] ?? "document"}`} aria-hidden>
          <i />
          <i />
          <i />
        </div>
      </div>
      <div className="recent-card-title">
        <PageIcon name={shownPageIcon(p.icon, p.kind)} />
        <strong>
          <MarkedTitle page={p}>{p.title || t("Ohne Titel", "Untitled")}</MarkedTitle>
        </strong>
      </div>
      <small>{note}</small>
    </button>
  );
}

// "Zeile" (#1495): one line of cards that scrolls sideways – by touch,
// trackpad or the two arrows at its edges, which show only while there is
// more to see on their side. The cards snap into place.
function RecentRow({ label, count, first, children }: { label: string; count: number; first?: string; children: ReactNode }) {
  const t = useT();
  const track = useRef<HTMLDivElement>(null);
  const atStart = useRef(true);
  const [more, setMore] = useState({ start: false, end: false });
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const measure = () => {
      const next = { start: el.scrollLeft > 2, end: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 };
      atStart.current = !next.start;
      setMore((prior) => (prior.start === next.start && prior.end === next.end ? prior : next));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [count]);
  // A page that comes to the front is seen at once: the browser keeps the
  // card the row snapped to in its place and scrolls the new one out of sight.
  useLayoutEffect(() => {
    if (atStart.current && track.current) track.current.scrollLeft = 0;
  }, [first]);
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
      <Heading widget={widget} />
      <div className="quick-actions">
        {config.actions.filter((key) => moduleShownIn(hiddenModules, QUICK_ACTION_MODULE[key])).map((key) => {
          const a = actions[key];
          return (
            <button key={key} type="button" disabled={disabled} onClick={a.run}>
              <span className={`quick-icon ${a.tone}`}>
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
  // A page shared on its own has no place above it one may see: it is a top one.
  const seen = new Set(env.pages.map((p) => p.id));
  const top = env.pages.filter((p) => (!p.parent_id || !seen.has(p.parent_id)) && (!config.spaceId || p.space_id === config.spaceId));
  // The property chosen in the settings (#2121), one the pages here can have;
  // its values come with the widgets' data, for readable pages only.
  const def = config.propertyId ? contextOf(env.boot.taxonomy?.properties ?? [], config.spaceId).find((d) => d.id === config.propertyId) : undefined;
  const result = useResult(widget);
  const values: Record<string, unknown> = (def && result?.ok && result.data.values) || {};
  const people = (id: string) => env.boot.members.find((m) => m.id === id)?.name;
  const nameOf = (p: Page) => (
    <strong>
      <MarkedTitle page={p}>{p.title || t("Ohne Titel", "Untitled")}</MarkedTitle>
    </strong>
  );
  const rowOf = (p: Page) => {
    const text = def && !isEmptyValue(values[p.id]) ? cardValueText(def, values[p.id], people) : "";
    if (!def || !text) return nameOf(p);
    return (
      <span className="home-page-text">
        {nameOf(p)}
        {/* As on the cards of a space: a text alone, others with their name. */}
        <span className="home-page-value" title={def.name}>
          {def.type === "checkbox" && <Check size={12} aria-hidden />}
          {def.type !== "text" && def.type !== "checkbox" && `${def.name}: `}
          {text}
        </span>
      </span>
    );
  };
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
      {top.map((p) => (
        <button key={p.id} type="button" className="home-page-row" data-prefetch-page={p.id} onClick={() => env.openPage(p.id)}>
          <span className="page-row-icon">
            <PageIcon name={shownPageIcon(p.icon, p.kind)} size={20} />
          </span>
          {rowOf(p)}
          <span>{kindLabel(p.kind, t)}</span>
          <ArrowUpRight size={17} />
        </button>
      ))}
    </>
  );
}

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
      <ul className="home-list">
        {pages.slice(0, config.max).map((p) => (
          <li key={p.id}>
            <button type="button" data-prefetch-page={p.id} onClick={() => env.openPage(p.id)}>
              <PageIcon name={shownPageIcon(p.icon, p.kind)} size={16} />
              <span>
                <MarkedTitle page={p}>{p.title || t("Ohne Titel", "Untitled")}</MarkedTitle>
              </span>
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
        {unread > 0 && <span className="home-count">{t(`${unread} ungelesen`, `${unread} unread`)}</span>}
      </Heading>
      {!list.length && <Empty>{config.unreadOnly ? t("Alles gelesen.", "All read.") : t("Keine Benachrichtigungen.", "No notifications.")}</Empty>}
      <ul className="home-list home-inbox">
        {list.map((n) => (
          <li key={n.id} className={n.read_at ? "" : "unread"}>
            <button
              type="button"
              onClick={() => {
                if (!n.read_at) void env.mutate({ action: "notification.mark", notificationId: n.id, read: true }).catch(() => {});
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
                {!n.read_at && <span className="unread-dot" aria-hidden="true" />}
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
  // The text below the title (#2121): there as soon as there is a title, and
  // for as long as it holds something or is being written in.
  const [text, setText] = useState("");
  const [writing, setWriting] = useState(false);
  const textShown = !!title.trim() || !!text || writing;
  const titleField = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const target =
    (config.targetId && targets?.databases.find((d) => d.id === config.targetId)?.id) || targets?.default || targets?.databases[0]?.id || "";
  const [chosen, setChosen] = useState("");
  const database = chosen || target;
  const ready = !!title.trim() || !!text.trim();
  const save = async () => {
    if (busy || !database || !ready) return;
    const from = document.activeElement;
    setBusy(true);
    try {
      const result = (await env.mutate({ action: "capture.record", pageId: database, rowId: crypto.randomUUID(), title: title.trim(), text })) as { offline?: boolean } | null;
      setTitle("");
      setText("");
      setWriting(false);
      // On to the next idea.
      focusSoon(() => titleField.current, from ?? document.body);
      env.notify(result?.offline ? t("Erfasst – wird gesendet, sobald du online bist.", "Captured – sent once you are online.") : t("Erfasst.", "Captured."));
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
            void save();
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
            e.preventDefault();
            void save();
          }}
        >
          {/* One column: the choice and the button beside it stay where they
              are when the text field appears. */}
          <div className="home-capture-fields">
            <input
              ref={titleField}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("Was geht dir durch den Kopf?", "What's on your mind?")}
              aria-label={t("Neuer Eintrag", "New record")}
              maxLength={300}
              readOnly={busy}
            />
            {textShown && (
              <textarea
                rows={3}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onFocus={() => setWriting(true)}
                onBlur={() => setWriting(false)}
                placeholder={t("Optional – Gedanken, Link, Notiz …", "Optional – thoughts, link, note …")}
                aria-label={t("Text", "Text")}
                maxLength={20000}
                readOnly={busy}
              />
            )}
          </div>
          {targets && targets.databases.length > 1 && !config.targetId && (
            <Select aria-label={t("Datenbank", "Database")} value={database} onChange={(e) => setChosen(e.target.value)}>
              {targets.databases.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title || t("Ohne Titel", "Untitled")}
                </option>
              ))}
            </Select>
          )}
          <button type="submit" className="button primary compact" disabled={busy || !ready || !database}>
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
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typing = useRef(false);
  // The text typed since the last save (null: nothing pending). Saved when
  // the debounce runs out, on blur, when the tab is hidden and when the
  // widget goes away (#741: a layout or view switch without a blur lost it).
  const pending = useRef<string | null>(null);
  const envRef = useRef(env);
  envRef.current = env;
  const flush = useRef(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const value = pending.current;
    if (value === null) return false;
    pending.current = null;
    envRef.current.saveNote(widget.id, value);
    typing.current = false;
    return true;
  });
  // Another device saved meanwhile: shown unless typing here.
  useEffect(() => {
    if (!typing.current) setText(config.text);
  }, [config.text]);
  useEffect(() => {
    const save = flush.current;
    const hidden = () => {
      if (document.visibilityState === "hidden" && save()) setSaved(true);
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", save);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", save);
      save();
    };
  }, []);
  return (
    <>
      <Heading widget={widget}>
        <span className="home-count" aria-live="polite">
          {saved ? "" : t("Wird gespeichert …", "Saving …")}
        </span>
      </Heading>
      <textarea
        className="home-notes"
        value={text}
        maxLength={4000}
        aria-label={widgetName(widget, t)}
        placeholder={t("Gedanken, Telefonnummern, die Einkaufsliste …", "Thoughts, phone numbers, the shopping list …")}
        onChange={(e) => {
          const value = e.target.value;
          setText(value);
          setSaved(false);
          typing.current = true;
          pending.current = value;
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => {
            if (flush.current()) setSaved(true);
          }, 700);
        }}
        onBlur={() => {
          if (flush.current()) setSaved(true);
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
      <ul className="home-list">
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
// approval and data sources as in a document (components/flowlet-block.ts),
// with the workspace as its host instead of a page – no page title, the
// person's own rights. Its state and bindings are saved in the layout
// (home.config). Gone, switched off or blocked: a placeholder, and the
// widget keeps its settings until the Flowlet is back.
function FlowletWidget({ widget, config }: Props<"flowlet">) {
  const t = useT();
  const env = useEnv();
  const box = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "missing">("loading");
  const [menu, setMenu] = useState<FlowletMenuState | null>(null);
  const [round, setRound] = useState(0);
  const workspaceId = env.boot.workspace.id;
  // Like a document someone may edit: editors of the workspace – and not
  // while the start page is being arranged (the draft would overwrite it).
  const editable = env.boot.workspace.role !== "viewer" && !env.boot.workspace.guest && !env.editing;
  const latest = useRef({ config, saveConfig: env.saveConfig });
  latest.current = { config, saveConfig: env.saveConfig };
  const handle = useRef<{ update: (data: string) => void; destroy: () => void } | null>(null);
  // The state written since the last save (null: nothing pending).
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useRef(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current === null) return;
    const data = pending.current;
    pending.current = null;
    latest.current.saveConfig(widget.id, { data });
  });
  const { pluginId, blockType } = config;
  useEffect(() => {
    const element = box.current;
    if (!element || !pluginId || !blockType) {
      setStatus("missing");
      return;
    }
    let live = true;
    setStatus("loading");
    void Promise.all([import("../plugin-block"), import("../flowlet-block")]).then(async ([{ homePlugins, forgetHomePlugins }, { mountFlowlet }]) => {
      const plugin = (await homePlugins(workspaceId)).find((p) => p.id === pluginId && p.kind === "bundle" && p.blocks.some((b) => b.type === blockType));
      if (!live) return;
      if (!plugin) return setStatus("missing");
      setStatus("ready");
      const now = latest.current.config;
      handle.current = mountFlowlet(element, {
        plugin,
        blockType,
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
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => flush.current(), 600);
        },
        onBindings: (bindings) => latest.current.saveConfig(widget.id, { bindings }),
        // After an approval: the Flowlet's approval afresh.
        reload: () => {
          forgetHomePlugins(workspaceId);
          setRound((n) => n + 1);
        },
      });
    });
    return () => {
      live = false;
      flush.current();
      handle.current?.destroy();
      handle.current = null;
    };
  }, [workspaceId, pluginId, blockType, editable, round, widget.id]);
  // Saved on another device meanwhile: the frame gets it, unless its own
  // change waits to be saved.
  useEffect(() => {
    if (pending.current === null) handle.current?.update(config.data);
  }, [config.data]);
  useEffect(() => {
    const save = () => flush.current();
    window.addEventListener("pagehide", save);
    return () => window.removeEventListener("pagehide", save);
  }, []);
  return (
    <>
      <Heading widget={widget} action={<FlowletMenu menu={menu} />} />
      {status === "loading" && <Loading />}
      {status === "missing" &&
        (pluginId ? (
          <p className="home-empty home-flowlet-missing">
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
      <div ref={box} className="home-flowlet" hidden={status !== "ready"} />
    </>
  );
}

// ---- Server widgets ----

type Task = { source: "doc" | "row"; pageId: string; rowId: string | null; index?: number; key?: string; text: string; due: string | null; done?: boolean; page: string; icon?: string; url?: string; canEdit: boolean };
// #1029: "Meine Aufgaben" is a compact My tasks (components/my-tasks.tsx,
// loaded when the widget shows; the rows the server sent show meanwhile).
const MyTasksList = lazy(() => loadView(() => import("../my-tasks").then((m) => ({ default: m.MyTasks }))));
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
        {data.total > 0 && <span className="home-count">{data.total}</span>}
      </Heading>
      <TaskRows items={(data.items || []) as Task[]} empty={config.filter === "open" ? t("Keine offenen Aufgaben.", "No open tasks.") : t("Nichts fällig – schön!", "Nothing due – nice!")} />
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
  const [refresh, setRefresh] = useState(0);
  const seen = useRef(data);
  const own = useRef(false);
  const filterKey = JSON.stringify(filters);
  const lastFilters = useRef(filterKey);
  if (lastFilters.current !== filterKey) {
    lastFilters.current = filterKey;
    own.current = true;
  }
  useEffect(() => {
    if (seen.current === data) return;
    seen.current = data;
    if (own.current) own.current = false;
    else setRefresh((n) => n + 1);
  }, [data]);
  const heading = (tools: ReactNode, count: number | null) => {
    const n = count ?? data.total ?? 0;
    return (
      <Heading
        widget={widget}
        action={
          // A div: phones hide the heading's spans (the count).
          <div className="home-tasks-tools">
            {tools}
            <More onClick={() => env.go("tasks")}>{t("Alle", "All")}</More>
          </div>
        }
      >
        {n > 0 && <span className="home-count">{n}</span>}
      </Heading>
    );
  };
  const rows = (
    <TaskRows
      items={(data.items || []) as Task[]}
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
        onOpen={(pageId, rowId) => env.openPage(pageId, { pageId, ...(rowId ? { rowId } : {}) })}
        onError={env.notifyError}
        onChanged={() => {
          own.current = true;
          env.reload();
        }}
        widget={{
          filters,
          onFilters: (next) => env.saveConfig(widget.id, { mine: next }),
          max: config.max,
          heading,
          placeholder: rows,
          refresh,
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
    // A short chime (#960, lib/task-done-sound-client.ts) – still inside the click.
    taskTicked(true);
    setDone((s) => new Set(s).add(key));
    const ok = await env.action({ action: "task.complete", source: task.source, pageId: task.pageId, rowId: task.rowId, ...(task.index !== undefined ? { index: task.index } : {}), ...(task.key ? { key: task.key } : {}), done: true });
    if (!ok)
      setDone((s) => {
        const next = new Set(s);
        next.delete(key);
        return next;
      });
  };
  if (!items.length) return <Empty>{empty}</Empty>;
  return (
    <ul className="home-list home-tasks">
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
              onChange={(e) => {
                // A ticked box is done with: on to the next open one, or the one before.
                const box = e.currentTarget;
                const boxes = [...(box.closest("ul")?.querySelectorAll<HTMLInputElement>("input[type=checkbox]") ?? [])];
                const at = boxes.indexOf(box);
                focusSoon(() => [...boxes.slice(at + 1), ...boxes.slice(0, at).reverse()].find((el) => el.isConnected && !el.disabled) ?? box.nextElementSibling);
                void check(task);
              }}
            />
            <button type="button" className="home-task-text" onClick={() => (task.url ? open(task.url) : env.openPage(task.pageId, { pageId: task.pageId, ...(task.rowId ? { rowId: task.rowId } : {}) }))}>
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
  const field = useRef<HTMLTextAreaElement>(null);
  const journal = data.journal as Record<string, any> | null;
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
  const journalPage = env.pages.find((p) => p.id === journal.id);
  const name = journal.name || journalPage?.title || "";
  const named = (
    <span className="home-count">
      <MarkedTitle page={journalPage}>{name}</MarkedTitle>
    </span>
  );
  if (journal.locked)
    return (
      <>
        <Heading widget={widget}>{named}</Heading>
        <Protected onOpen={() => open(journal.url)} />
      </>
    );
  const write = async () => {
    if (!text.trim()) return;
    setBusy(true);
    if (await env.action({ action: "journal.note", journalId: journal.id, today: env.today, text })) {
      setText("");
      env.notify(t("Zum heutigen Eintrag hinzugefügt.", "Added to today's entry."));
    }
    setBusy(false);
    // Without a text the button stays off.
    focusSoon(() => (field.current && !opensKeyboard(field.current) ? field.current : null), document.body);
  };
  return (
    <>
      <Heading widget={widget} action={<More onClick={() => open(journal.today)}>{journal.written ? t("Öffnen", "Open") : t("Schreiben", "Write")}</More>}>
        {name && named}
      </Heading>
      <div className="home-journal-status">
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
        journal.excerpt && <p className="home-excerpt">{journal.excerpt}</p>
      )}
      {config.quickWrite && journal.canWrite && !journal.encrypted && (
        <form
          className="home-quick-write"
          onSubmit={(e) => {
            e.preventDefault();
            void write();
          }}
        >
          <textarea
            ref={field}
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

type AgendaItem = Record<string, any>;
// One entry of the agenda, opened as the list opens it: its record, the
// task's page (and record), or an iCal event's details (#1924). A task has a
// box to tick it off.
function AgendaEntry({ item: i, ticks, onExternal }: { item: AgendaItem; ticks: ReturnType<typeof useTicks>; onExternal: (item: ExternalEventItem) => void }) {
  const t = useT();
  const env = useEnv();
  const open = useOpen();
  const task: TickTask | null = i.type === "task" && i.pageId ? { pageId: i.pageId, rowId: i.rowId, title: i.title || t("Ohne Text", "No text"), tick: i.tick, tickRecord: i.tickRecord } : null;
  const done = !!task && ticks.isTicked(task);
  const show = () => {
    if (i.external) onExternal({ ...i.external, day: i.day, title: i.title, start: i.start, end: i.end, timed: i.timed, name: i.calendar, swatch: calendarSwatch({ name: i.calendar, color: i.color }) });
    else if (i.url) open(i.url);
    else if (i.pageId) env.openPage(i.pageId, { pageId: i.pageId, ...(i.rowId ? { rowId: i.rowId } : {}) });
  };
  // An entry over midnight shows its end on the day it ends, as in the
  // sidebar's calendar.
  const at = i.timed ? entryTime({ start: Date.parse(i.start), end: Date.parse(i.end || i.start) }, String(i.day)) : null;
  const clock = at && clockTime(new Date(at.ms).toISOString());
  const time = !i.timed ? t("Ganztägig", "All day") : !at ? "…" : at.at === "end" ? t(`bis ${clock}`, `until ${clock}||time`) : clock;
  return (
    <li className={task ? `home-agenda-task${done ? " checked" : ""}` : undefined}>
      {task && <TickBox title={task.title} checked={done} disabled={!canTick(task)} onTick={() => void ticks.tick(task)} />}
      <button type="button" onClick={show}>
        {!task && <span className="home-agenda-time">{time}</span>}
        <span>{task ? task.title : i.title}</span>
        {/* A device calendar's own colour (#1737) as a dot by its name. */}
        <small className={i.color ? "home-agenda-calendar" : undefined} style={i.color ? ({ "--swatch": i.color } as CSSProperties) : undefined}>
          {i.calendar}
        </small>
      </button>
    </li>
  );
}
// Calendars by iCal link that do not answer: said quietly below the entries.
function StaleCalendars({ names }: { names?: string[] }) {
  const t = useT();
  if (!names?.length) return null;
  return <p className="home-agenda-stale">{t(`Antwortet gerade nicht: ${names.join(", ")}`, `Not answering right now: ${names.join(", ")}`)}</p>;
}
// Links that were never read load in the background: asked again a few times.
function usePendingCalendars(pending: boolean, data: unknown) {
  const { reload } = useEnv();
  const tries = useRef(0);
  useEffect(() => {
    if (!pending) {
      tries.current = 0;
      return;
    }
    if (tries.current >= 4) return;
    const timer = window.setTimeout(() => {
      tries.current++;
      reload();
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [pending, data, reload]);
}
function noCalendarHint(t: (de: string, en: string) => string) {
  return t("Noch kein Kalender: eine Datenbank mit Kalenderansicht oder ein verbundener Kalender erscheint hier.", "No calendar yet: a database with a calendar view or a connected calendar shows up here.");
}

function CalendarWidget({ widget, config, data }: DataProps<"calendar">) {
  const t = useT();
  const env = useEnv();
  usePendingCalendars(!!data.pending, data);
  const ticks = useTicks(env.notifyError);
  const external = useExternalEvent(env.boot.workspace.id);
  if (config.display === "month") return <CalendarMonth widget={widget} config={config} data={data} />;
  const items = (data.items || []) as AgendaItem[];
  const days = [...new Set(items.map((i) => String(i.day)))];
  return (
    <>
      <Heading widget={widget} />
      {!items.length && <Empty>{data.calendars ? t("Keine Termine in diesem Zeitraum.", "No events in this period.") : noCalendarHint(t)}</Empty>}
      {days.map((day) => (
        <div key={day} className="home-agenda-day">
          <h3>{dayHeading(day, env.today, t)}</h3>
          <ul className="home-list">
            {items
              .filter((i) => i.day === day)
              .map((i, n) => (
                <AgendaEntry key={`${i.title}:${n}`} item={i} ticks={ticks} onExternal={external.open} />
              ))}
          </ul>
        </div>
      ))}
      <StaleCalendars names={data.stale} />
      {external.dialog}
    </>
  );
}

// "Monat" (#1495): the month as a grid – the weeks start as the language's
// calendars do (lib/i18n.ts weekStart), today stands out, a dot marks a day
// with entries – paged by a month, and below it the entries of the day
// picked (today at first). The grid is the sidebar calendar's
// (lib/sidebar-month.ts), its keys those of the date pickers: the arrows
// move by a day or a week (into the next month as well), Page Up/Down by a
// month, Home/End to the week's ends, Enter picks. The start page's request
// brings the month of today; another month, and a day whose entries did
// not all fit in the answer (lib/home-month.ts), the widget asks for
// itself – the same request, the same sources and permissions.
type MonthAnswer = { stale?: string[]; month?: string; calendars?: number; total?: number; items?: AgendaItem[]; counts?: Record<string, number> };
function CalendarMonth({ widget, config, data }: DataProps<"calendar">) {
  const t = useT();
  const env = useEnv();
  const ticks = useTicks(env.notifyError);
  const external = useExternalEvent(env.boot.workspace.id);
  const home = monthOfDay(env.today);
  const [month, setMonth] = useState(home);
  const [picked, setPicked] = useState<string | null>(null);
  const [focusDay, setFocusDay] = useState<string | null>(null);
  const focusAfter = useRef(false);
  const grid = useRef<HTMLTableElement>(null);
  // Months and days the widget asked for itself, for the start page's
  // answer they came with: a new one (reloaded) asks again.
  type Cache = { source: Record<string, any>; months: Record<string, MonthAnswer | "failed">; days: Record<string, AgendaItem[] | "failed"> };
  const [cache, setCache] = useState<Cache>({ source: data, months: {}, days: {} });
  const fresh: Cache = cache.source === data ? cache : { source: data, months: {}, days: {} };
  const remember = (patch: (c: Cache) => Partial<Cache>) =>
    setCache((c) => {
      const base = c.source === data ? c : { source: data, months: {}, days: {} };
      return { ...base, ...patch(base) };
    });
  const own = (configPatch: Record<string, unknown>, today: string) =>
    api<{ widgets: WidgetResult[] }>("/api/home/data", {
      workspaceId: env.boot.workspace.id,
      today,
      zone: localZone(),
      widgets: [{ id: widget.id, kind: "calendar", config: { ...config, ...configPatch } }],
    }).then((answer) => {
      const result = answer.widgets[0];
      if (!result?.ok) throw new Error("failed");
      return result.data;
    });
  const first = (data.month as string | undefined) ?? home;
  const answer: MonthAnswer | "failed" | undefined = month === first ? (data as MonthAnswer) : fresh.months[month];
  const asked = month !== first && !!fresh.months[month];
  useEffect(() => {
    if (month === first || asked) return;
    let current = true;
    own({ month }, env.today).then(
      (found) => current && remember((c) => ({ months: { ...c.months, [month]: found as MonthAnswer } })),
      () => current && remember((c) => ({ months: { ...c.months, [month]: "failed" } })),
    );
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, first, asked, data]);
  useEffect(() => {
    if (!focusAfter.current) return;
    focusAfter.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-date="${focusDay}"]`)?.focus();
  }, [month, focusDay]);

  const loaded = answer && answer !== "failed" ? answer : null;
  const counts = loaded?.counts ?? {};
  const day = shownDay(month, picked, env.today);
  const fetchDay = day && loaded && !dayComplete(day, loaded.items ?? [], counts) && !fresh.days[day] ? day : null;
  useEffect(() => {
    if (!fetchDay) return;
    let current = true;
    own({ display: "list", range: "today", max: 40, month: undefined }, fetchDay).then(
      (found) => current && remember((c) => ({ days: { ...c.days, [fetchDay]: ((found.items ?? []) as AgendaItem[]).filter((i) => i.day === fetchDay) } })),
      () => current && remember((c) => ({ days: { ...c.days, [fetchDay]: "failed" } })),
    );
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchDay, data]);
  const dayItems: AgendaItem[] | null = !day || !loaded
    ? null
    : dayComplete(day, loaded.items ?? [], counts)
      ? (loaded.items ?? []).filter((i) => i.day === day)
      : Array.isArray(fresh.days[day])
        ? (fresh.days[day] as AgendaItem[])
        : null;
  const failed = answer === "failed" || (!!day && fresh.days[day] === "failed");

  const numbered = useWeekNumbers();
  const again = () => {
    const kept = <T,>(all: Record<string, T | "failed">) => Object.fromEntries(Object.entries(all).filter(([, found]) => found !== "failed")) as Record<string, T>;
    remember((c) => ({ months: kept(c.months), days: kept(c.days) }));
  };

  const weeks = monthGrid(Number(month.slice(0, 4)), Number(month.slice(5, 7)), WEEK_START).weeks;
  const monthDaysShown = weeks.flat().filter((d): d is string => !!d);
  const tabStop = focusDay && monthDaysShown.includes(focusDay) ? focusDay : (day ?? monthDaysShown[0]);
  const go = (to: string) => {
    setMonth(to);
    setFocusDay(null);
  };
  const keyDay = (e: ReactKeyboardEvent<HTMLElement>) => {
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-date]")?.dataset.date;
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
  const dayLabel = (d: string) => new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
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
              {numbered && <WeekNumberHead className="home-month-week" />}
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
                {numbered && <WeekNumberCell day={row.find((d) => !!d)!} first={WEEK_START} className="home-month-week" />}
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
            <LoadFailed size="sm" error={null} onRetry={again} />
          ) : !day ? (
            <Empty>{t("Wähle einen Tag, um seine Termine zu sehen.", "Pick a day to see its events.")}</Empty>
          ) : !dayItems ? (
            <Loading />
          ) : !dayItems.length ? (
            <Empty>{t("An diesem Tag keine Termine.", "No events on this day.")}</Empty>
          ) : (
            <ul className="home-list">
              {dayItems.map((i, n) => (
                <AgendaEntry key={`${i.title}:${n}`} item={i} ticks={ticks} onExternal={external.open} />
              ))}
            </ul>
          )}
        </div>
      )}
      <StaleCalendars names={loaded?.stale} />
      {external.dialog}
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
  const page = env.pages.find((p) => p.id === config.pageId);
  const title = config.title || data.title || page?.title || widgetName(widget, t);
  const head = (
    <div className="section-heading home-widget-head">
      <h2 id={`home-widget-${widget.id}`}>
        <Table size={18} aria-hidden />
        {title}
        <PageMarks page={page} />
      </h2>
      {data.view && <span className="home-count">{data.view}</span>}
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
  const items = (data.items || []) as { id: string; title: string; values: string[]; url: string }[];
  const properties = (data.properties || []) as string[];
  return (
    <>
      {head}
      {!items.length && <Empty>{t("Keine Einträge in dieser Ansicht.", "No records in this view.")}</Empty>}
      {config.style === "table" && items.length > 0 ? (
        <div className="home-table-wrap">
          <table className="home-table">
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
        <div className="home-board" role="list">
          {[...new Set(items.map((r) => r.values[0] || ""))].map((group) => (
            <div key={group} className="home-board-column" role="listitem">
              <h3>{group || (properties[0] ? t("Ohne Wert", "No value") : t("Einträge", "Records"))}</h3>
              {items
                .filter((r) => (r.values[0] || "") === group)
                .map((row) => (
                  <button key={row.id} type="button" className="home-board-card" onClick={() => open(row.url)}>
                    {row.title}
                  </button>
                ))}
            </div>
          ))}
        </div>
      ) : (
        <ul className="home-list">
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
      {data.total > items.length && <p className="home-foot">{t(`${data.total - items.length} weitere`, `${data.total - items.length} more`)}</p>}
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
  const items = (data.items || []) as { id: string; kind?: string; title: string; icon?: string; url: string; values?: string[] }[];
  return (
    <>
      <div className="section-heading home-widget-head">
        <h2 id={`home-widget-${widget.id}`}>
          <PageIcon name={icon} size={18} />
          {title}
          <PageMarks page={page} />
        </h2>
        <More onClick={() => env.openPage(data.id)}>{t("Öffnen", "Open")}</More>
      </div>
      {data.locked || data.encrypted ? (
        <Protected encrypted={data.encrypted} />
      ) : (
        <>
          {data.excerpt && <p className="home-excerpt">{data.excerpt}</p>}
          {items.length > 0 && (
            <ul className="home-list">
              {items.map((item) => (
                <li key={item.id}>
                  <button type="button" onClick={() => open(item.url)}>
                    <PageIcon name={shownPageIcon(item.icon, item.kind)} size={16} />
                    <span>
                      <MarkedTitle page={env.pages.find((p) => p.id === item.id)}>{item.title}</MarkedTitle>
                    </span>
                    {item.values && item.values.filter(Boolean).length > 0 && <small>{item.values.filter(Boolean).join(" · ")}</small>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!data.excerpt && !items.length && config.preview && <Empty>{t("Diese Seite ist noch leer.", "This page is still empty.")}</Empty>}
          {data.updatedAt && <p className="home-foot">{t(`Bearbeitet ${relativeTime(data.updatedAt, env.clock, env.locale)}`, `Edited ${relativeTime(data.updatedAt, env.clock, env.locale)}`)}</p>}
        </>
      )}
    </>
  );
}

// mm:ss until a moment, ticking every second while shown.
function useCountdown(until: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until]);
  if (!until) return { left: 0, text: "" };
  const left = Math.max(0, until - now);
  const m = Math.floor(left / 60000),
    s = Math.floor((left % 60000) / 1000);
  return { left, text: `${m}:${String(s).padStart(2, "0")}` };
}
function useElapsed(since: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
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
  const phase = data.phase as "idle" | "focus" | "break";
  const countdown = useCountdown(phase === "focus" ? data.focusEndsAt : phase === "break" ? data.breakEndsAt : null);
  const timer = data.timer as { start: number; title: string; database: string; url: string; pageId?: string; rowId?: string; fieldId?: string } | null;
  const elapsed = useElapsed(timer?.start ?? null);
  const suggestions = (Array.isArray(data.suggestions) ? data.suggestions : []) as TimeTarget[];
  const [picking, setPicking] = useState(false);
  const run = async (body: Record<string, unknown>) => {
    setBusy(true);
    const ok = await env.action(body);
    setBusy(false);
    return ok;
  };
  // Start and stop take each other's place, once the new state is here.
  const box = useRef<HTMLDivElement>(null);
  const switched = useRef(false);
  const press = (body: Record<string, unknown>) => {
    switched.current = true;
    void run(body).then((ok) => {
      if (!ok) switched.current = false;
    });
  };
  const state = `${phase === "idle"} ${!!timer}`;
  useEffect(() => {
    if (switched.current) focusSoon(() => box.current?.querySelector(".home-focus-start button, .home-focus-running button"), document.body);
    switched.current = false;
  }, [state]);
  // A focus session books to the record whose timer runs (#966): its time
  // is recorded there and the timer stops with the focus time.
  const linked = timer?.title && timer.pageId && timer.rowId && timer.fieldId ? { pageId: timer.pageId, rowId: timer.rowId, fieldId: timer.fieldId } : null;
  // One running timer per person: starting here stops the one before.
  const track = async (target: TimeTarget) => {
    const before = timer?.title && timer.rowId !== target.rowId ? timer.title : "";
    const result = await run({ action: "timer.start", pageId: target.pageId, rowId: target.rowId, fieldId: target.fieldId });
    if (!result) return;
    setPicking(false);
    // The timer's notices (components/row-timer.tsx) load with the first
    // start, not with every signed-in page that carries the start page.
    const { offerUndoStart, timerChanged } = await import("../row-timer");
    timerChanged();
    const text = before
      ? t(`Zeit läuft jetzt auf „${target.title}“ – „${before}“ gestoppt.`, `Now tracking “${target.title}” – “${before}” stopped.`)
      : t(`Zeit läuft auf „${target.title}“.`, `Tracking “${target.title}”.`);
    // #1107: "Rückgängig" like a view's ▶️ or the record's Start (#1030):
    // the new timer goes and the one it stopped runs on.
    const entryId = typeof result.entryId === "string" ? result.entryId : undefined;
    if (entryId) offerUndoStart(t, { pageId: target.pageId, entryId, title: target.title, text }, env.reload);
    else env.notify(text);
  };
  // The phase ended while shown: fetch the next state.
  const ended = phase !== "idle" && countdown.left === 0;
  const { reload } = env;
  useEffect(() => {
    if (ended) reload();
  }, [ended, reload]);
  return (
    <>
      <Heading widget={widget} />
      <div ref={box} className={`home-focus phase-${phase}`}>
        {phase === "idle" ? (
          <div className="home-focus-start">
            {[...new Set([config.minutes, 25, 50])].slice(0, 3).map((minutes) => (
              <button key={minutes} type="button" className="button compact" disabled={busy} onClick={() => press({ action: "focus.start", minutes, breakMinutes: 5, ...(linked ?? {}) })}>
                <Play size={14} aria-hidden />
                {t(`${minutes} Min.`, `${minutes} min`)}
              </button>
            ))}
          </div>
        ) : (
          <div className="home-focus-running">
            <span className="home-focus-phase">{phase === "focus" ? t("Fokus", "Focus") : t("Pause", "Break")}</span>
            <strong className="home-focus-clock" aria-live="off">
              {countdown.text}
            </strong>
            <button type="button" className="button compact" disabled={busy} onClick={() => press({ action: "focus.stop" })}>
              <Stop size={14} aria-hidden />
              {t("Beenden", "Stop")}
            </button>
          </div>
        )}
        {timer && (
          <div className="home-timer">
            <button type="button" className="text-button" onClick={() => open(timer.url)}>
              {timer.title || t("Zeiterfassung", "Time tracking")}
            </button>
            <span>{elapsed}</span>
            <button type="button" className="icon-button" aria-label={t("Zeiterfassung stoppen", "Stop time tracking")} disabled={busy} onClick={() => press({ action: "timer.stop" })}>
              <Stop size={14} />
            </button>
          </div>
        )}
        {phase === "idle" && linked && (
          <p className="home-track-note muted small">{t(`Fokuszeit wird auf „${timer!.title}“ gebucht.`, `Focus time is booked to “${timer!.title}”.`)}</p>
        )}
        <TrackTime suggestions={suggestions} busy={busy} picking={picking} setPicking={setPicking} onTrack={(target) => void track(target)} />
        <p className="home-foot">
          {t("Heute", "Today")} {trackedTime(data.todaySeconds, data.today)} · {t("Diese Woche", "This week")} {trackedTime(data.weekSeconds, data.week)}
        </p>
      </div>
    </>
  );
}

// "Worauf buchen?" (#966): up to three suggestions as chips – scheduled
// now, next today, tracked recently – and a search over the records of
// databases with time tracking the person may track on (lib/time-targets.ts).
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
  const { form, opener } = useInlineForm(picking);
  const reasonText = (s: TimeTarget) =>
    s.reason === "now" ? t("Jetzt", "Now") : s.reason === "next" ? (s.startMs ? clockTime(new Date(s.startMs).toISOString()) : t("Heute", "Today")) : t("Zuletzt", "Recent");
  const ReasonIcon = (s: TimeTarget) => (s.reason === "now" ? Clock : s.reason === "next" ? CalendarBlank : ClockCounterClockwise);
  return (
    <div className="home-track" ref={form}>
      {suggestions.length > 0 && (
        <ul className="home-track-chips" aria-label={t("Vorschläge zum Buchen", "Suggestions to track")}>
          {suggestions.map((s) => {
            const Icon = ReasonIcon(s);
            return (
              <li key={s.rowId}>
                <button
                  type="button"
                  className="home-track-chip"
                  disabled={busy}
                  title={`${s.title} · ${s.database}`}
                  aria-label={t(`Zeit erfassen auf „${s.title}“ (${s.database}, ${reasonText(s)})`, `Track time on “${s.title}” (${s.database}, ${reasonText(s)})`)}
                  onClick={() => onTrack(s)}
                >
                  <Icon size={13} aria-hidden />
                  <span className="home-track-reason">{reasonText(s)}</span>
                  <span className="home-track-title">{s.title}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {picking ? (
        <TrackSearch busy={busy} onTrack={onTrack} onClose={() => setPicking(false)} />
      ) : (
        <button ref={opener} type="button" className="text-button home-track-open" onClick={() => setPicking(true)}>
          <MagnifyingGlass size={13} aria-hidden />
          {t("Worauf buchen?", "Track time on …")}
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
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const workspaceId = env.boot.workspace.id;
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const q = query.trim();
    setFailed(false);
    if (!q) {
      setResults(null);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      api<{ targets: TimeTarget[] }>(`/api/home/options?${new URLSearchParams({ workspace: workspaceId, kind: "time", q })}`)
        .then((r) => current && setResults(r.targets))
        .catch(() => {
          if (!current) return;
          setResults(null);
          setFailed(true);
        });
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, workspaceId, round]);
  const buttons = () => [...(list.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
  return (
    <div
      className="home-track-search"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          const all = buttons();
          if (!all.length) return;
          e.preventDefault();
          const at = all.indexOf(document.activeElement as HTMLButtonElement);
          const next = e.key === "ArrowDown" ? Math.min(all.length - 1, at + 1) : at - 1;
          if (next < 0) input.current?.focus();
          else all[next].focus();
        }
      }}
    >
      <div className="home-track-field">
        <MagnifyingGlass size={14} aria-hidden />
        <input
          ref={input}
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
      {failed && <SearchFailed onRetry={() => setRound((n) => n + 1)} />}
      {results !== null &&
        (results.length ? (
          <ul ref={list} className="home-track-results" aria-label={t("Gefundene Einträge", "Records found")}>
            {results.map((r) => (
              <li key={r.rowId}>
                <button type="button" disabled={busy} onClick={() => onTrack(r)}>
                  <span className="home-track-title">{r.title}</span>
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

function HabitsWidget({ widget, data }: { widget: HomeWidget; data: Record<string, any> }) {
  const t = useT();
  const env = useEnv();
  const habits = data.habits as Record<string, any> | null;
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
  const items = (habits.items || []) as { fieldId: string; name: string; done: boolean }[];
  const done = items.filter((i) => pending[i.fieldId] ?? i.done).length;
  return (
    <>
      <Heading widget={widget}>
        <span className="home-count">
          {done}/{items.length}
        </span>
      </Heading>
      <div className="home-progress" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done} aria-label={habits.name}>
        <i style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} />
      </div>
      <ul className="home-list home-habits">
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
                    const ok = await env.action({ action: "habit.check", pageId: habits.id, fieldId: item.fieldId, done: value, today: env.today });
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

function CounterWidget({ widget, data }: { widget: HomeWidget; data: Record<string, any> }) {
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
  const own = (widget.config as { title?: string }).title;
  const history = (data.history || []) as { value: number | null }[];
  return (
    <>
      <div className="section-heading home-widget-head">
        <h2 id={`home-widget-${widget.id}`}>{own || data.title || widgetName(widget, t)}</h2>
        {data.url && <More onClick={() => open(data.url)}>{t("Öffnen", "Open")}</More>}
      </div>
      <p className="home-metric">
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

function ActivityWidget({ widget, data }: { widget: HomeWidget; data: Record<string, any> }) {
  const t = useT();
  const env = useEnv();
  const items = (data.items || []) as { type: "page" | "record"; pageId: string; rowId?: string; title: string; page?: string; icon: string; by: string; mine: boolean; at: number }[];
  return (
    <>
      <Heading widget={widget} />
      {!items.length && <Empty>{t("Noch keine Änderungen.", "No changes yet.")}</Empty>}
      <ul className="home-list home-activity">
        {items.map((item, i) => {
          // Titles of encrypted spaces come decrypted from the sidebar.
          const page = item.type === "page" ? env.pages.find((p) => p.id === item.pageId) : undefined;
          const title = page?.title || item.title;
          const who = item.mine ? t("Du", "You") : item.by || t("Jemand", "Someone");
          return (
            <li key={`${item.pageId}:${item.rowId}:${i}`}>
              <button type="button" onClick={() => env.openPage(item.pageId, { pageId: item.pageId, ...(item.rowId ? { rowId: item.rowId } : {}) })}>
                <PageIcon name={item.type === "record" ? "file" : item.icon} size={16} />
                <span>
                  <strong>
                    <MarkedTitle page={page}>{title}</MarkedTitle>
                  </strong>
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

function StatsWidget({ widget, data }: { widget: HomeWidget; data: Record<string, any> }) {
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
      <dl className="home-stats">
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

function InstanceWidget({ widget, data }: { widget: HomeWidget; data: Record<string, any> }) {
  const t = useT();
  const env = useEnv();
  const issues = (data.issues || []) as { code: string; text: string; value?: number }[];
  return (
    <>
      <Heading widget={widget} action={<More onClick={() => (location.hash = settingsHash({ area: "admin" }))}>{t("Einstellungen: Instanz", "Settings: instance")}</More>} />
      <p className={`home-instance level-${data.level}`}>
        {data.level === "ok" ? <CheckCircle size={18} weight="fill" aria-hidden /> : <WarningCircle size={18} weight="fill" aria-hidden />}
        {data.level === "ok" ? t("Alles in Ordnung", "All good") : data.level === "critical" ? t("Kritisch", "Critical") : t("Warnung", "Warning")}
      </p>
      {issues.length > 0 && (
        <ul className="home-list">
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

// "Karten für heute" (docs/specs/flashcards.md §10.1): what is left today per
// deck – new, in learning steps, due – the person's own, with the streak
// and "Lernen", which opens the screen #study.
type StudyDeckLine = { pageId: string; title: string; icon: string; new: number; learning: number; review: number };
function StudyWidget({ widget, data }: { widget: HomeWidget; data: Record<string, any> }) {
  const t = useT();
  const env = useEnv();
  const decks = (data.decks || []) as StudyDeckLine[];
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
          <span className="home-count home-study-streak" title={streak === 1 ? t("1 Lerntag in Folge", "1 study day in a row") : t(`${streak} Lerntage in Folge`, `${streak} study days in a row`)}>
            {t(`Serie ${streak}`, `Streak ${streak}`)}
          </span>
        )}
      </Heading>
      <p className="home-study-total">
        <strong>{formatNumber(due)}</strong> {due === 1 ? t("Karte für heute", "card for today") : t("Karten für heute", "cards for today")}
      </p>
      <ul className="home-list home-study-decks">
        {decks.map((d) => (
          <li key={d.pageId}>
            <a href={`/#page=${d.pageId}`}>
              <PageIcon name={shownPageIcon(d.icon, "database")} size={15} />
              <span className="home-study-title">
                <MarkedTitle page={env.pages.find((p) => p.id === d.pageId)}>{d.title || t("Ohne Titel", "Untitled")}</MarkedTitle>
              </span>
              <small>{t(`${d.new} neu · ${d.learning + d.review} fällig`, `${d.new} new · ${d.learning + d.review} due`)}</small>
            </a>
          </li>
        ))}
      </ul>
      {Number(data.more) > 0 && <p className="home-foot">{Number(data.more) === 1 ? t("und 1 weiterer Stapel", "and 1 more deck") : t(`und ${data.more} weitere Stapel`, `and ${data.more} more decks`)}</p>}
      <a className={`button compact home-study-start${due ? " primary" : ""}`} href="/#study">
        {due === 0 ? t("Für heute geschafft", "Done for today") : t("Lernen", "Study")}
      </a>
    </>
  );
}

// The person's own pages created and edited (lib/my-activity.ts): the
// number, the change against the same stretch of the period before and a
// small chart per day (per month for a year). The period is chosen here
// and kept in the widget's settings.
function MyActivityWidget({ widget, config, data }: DataProps<"myActivity">) {
  const t = useT();
  const env = useEnv();
  const [period, setPeriod] = useState<ActivityPeriod>(config.period);
  useEffect(() => setPeriod(config.period), [config.period]);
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
  const result = data as MyActivity;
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
      : utc(bucket).toLocaleDateString(LOCALE_TAG, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const day = (value: string) => utc(value).toLocaleDateString(LOCALE_TAG, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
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
          <div className="home-mine">
            {figures.map(({ key, label: name, color }) => {
              const f = result[key];
              return (
                <section key={key} className="home-mine-figure" aria-label={name}>
                  <h3>{name}</h3>
                  <p className="home-mine-value">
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
      <p className="home-mine-note">{t("Nur du siehst diese Zahlen.", "Only you see these numbers.")}</p>
    </>
  );
}
