"use client";
// The start page: a grid of widgets each person arranges for themselves
// ("Anpassen"), per workspace or as their default for all of them
// (lib/home-layout.ts). The grid has one column on phones, two on tablets
// and three or four on wide screens; each column stacks upward, so short
// widgets next to a tall one leave no gap (#218, components/use-masonry.ts). Editing loads on demand
// (components/home/home-editor.tsx).
import dynamic from "next/dynamic";
import { loadView } from "@/components/load-view";
import { ViewBoundary } from "@/components/view-fallback";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SlidersHorizontal } from "@phosphor-icons/react";
import { useLocale, useT } from "../i18n";
import { api } from "../ui";
import { CALENDAR_CHANGED_EVENT } from "../calendar-wizard-event";
import { RECORD_OVER_CHANGED } from "../record-over";
import type { Bootstrap, Page, PageKind } from "@/lib/types";
import type { PageLocation } from "@/lib/page-location";
import type { HomeState } from "@/lib/home-layout";
import { ownSettingSave } from "@/lib/own-setting-saves";
import { appCache } from "@/lib/swr-cache";
import { forgetHome, homeRequest, keepHome, keptHome } from "@/lib/home-kept";
import { asksForData, type HomeLayout } from "@/lib/home-layout-schema";
import { HomeEnvContext, WidgetBody, WidgetFrame, widgetHidden, type HomeEnv, type WidgetResult } from "./widgets";
import { localDay, localZone } from "./format";
import { headerStyle } from "./look";
import { ScreenHeading } from "../screen-heading";
import { HOME_WIDGET_MODULE, moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { useMasonry } from "../use-masonry";
import { openRecordOver } from "../record-over";

const HomeEditor = dynamic(() => loadView(() => import("./home-editor")), { ssr: false });

export type HomeProps = {
  boot: Bootstrap;
  pages: Page[];
  clock: number | null;
  canCreate: boolean;
  // Asked to open the editor (command palette "Customise home page").
  customize: number;
  openPage: (id: string, target?: PageLocation) => void;
  addPage: (kind?: PageKind) => void;
  openCapture: () => void;
  go: (screen: "inbox" | "tasks") => void;
  mutate: (body: Record<string, unknown>) => Promise<unknown>;
  notify: (message: string) => void;
  notifyError: (error: unknown) => void;
  onHome: (home: HomeState) => void;
  footnote?: ReactNode;
};

export default function HomeScreen(props: HomeProps) {
  const { boot, clock, notifyError } = props;
  const t = useT();
  const locale = useLocale();
  const hiddenModules = useHiddenModules();
  const workspaceId = boot.workspace.id;
  const saved = boot.home?.layout;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<HomeLayout | null>(null);
  const layout = (editing && draft) || saved;
  // The day changes at midnight with the clock.
  const today = useMemo(() => localDay(clock === null ? new Date() : new Date(clock)), [clock]);

  // ---- Data of the server widgets ----
  // Why the last request failed: shown where a widget has nothing yet.
  const [dataError, setDataError] = useState<unknown>(null);
  const [version, setVersion] = useState(0);
  const serverWidgets = useMemo(
    () => (layout?.widgets || []).filter((w) => asksForData(w) && (w.kind !== "instance" || boot.user.isAdmin)),
    [layout, boot.user.isAdmin],
  );
  const request = JSON.stringify(serverWidgets.map((w) => ({ id: w.id, kind: w.kind, config: w.config })));
  // Back on the start page: what the widgets showed last, until the fresh
  // data is there (lib/home-kept.ts).
  const kept = () => keptHome<WidgetResult>(appCache(), { workspaceId, today, zone: localZone() }, JSON.parse(request), boot.pages);
  const [data, setData] = useState<Record<string, WidgetResult | undefined>>(kept);
  const bootNow = useRef(boot);
  bootNow.current = boot;
  const lastLoad = useRef(0);
  useEffect(() => {
    const widgets = JSON.parse(request) as { id: string; kind: string; config: unknown }[];
    if (!widgets.length) return;
    let current = true;
    // While editing, settings change quickly: wait a moment.
    const timer = setTimeout(
      () => {
        lastLoad.current = Date.now();
        setDataError(null);
        const place = { workspaceId, today, zone: localZone() };
        const run = homeRequest();
        api<{ widgets: WidgetResult[] }>("/api/home/data", { ...place, widgets })
          .then((result) => {
            // Also when one has left the start page meanwhile.
            if (bootNow.current.workspace.id === workspaceId) keepHome(appCache(), run, place, widgets, result.widgets, bootNow.current.pages);
            if (!current) return;
            setData((prior) => {
              const next = { ...prior };
              for (const w of result.widgets) next[w.id] = w;
              return next;
            });
          })
          .catch((e) => {
            // Offline or failed: what was shown stays.
            if (current) setDataError(e);
          });
      },
      editing ? 350 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [request, workspaceId, today, version, editing]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  // One that failed shows its placeholder while it is tried again.
  const retry = useCallback(
    (id: string) => {
      setData((prior) => ({ ...prior, [id]: undefined }));
      reload();
    },
    [reload],
  );
  // A calendar connected or changed, a task ticked off in the agenda (#1924),
  // a record changed over this page (#2075).
  useEffect(() => {
    const events = [CALENDAR_CHANGED_EVENT, RECORD_OVER_CHANGED];
    for (const name of events) window.addEventListener(name, reload);
    return () => events.forEach((name) => window.removeEventListener(name, reload));
  }, [reload]);
  // Back on the start page or the tab: fresh data, at most every 20 s.
  useEffect(() => {
    if (Date.now() - lastLoad.current > 20_000) reload();
  }, [boot, reload]);
  useEffect(() => {
    const visible = () => document.visibilityState === "visible" && Date.now() - lastLoad.current > 20_000 && reload();
    document.addEventListener("visibilitychange", visible);
    const timer = setInterval(() => document.visibilityState === "visible" && reload(), 5 * 60_000);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      clearInterval(timer);
    };
  }, [reload]);

  const action = useCallback(
    async (body: Record<string, unknown>) => {
      forgetHome(appCache(), workspaceId);
      try {
        const result = await api<Record<string, unknown>>("/api/home/action", body);
        reload();
        return result ?? {};
      } catch (e) {
        notifyError(e);
        return null;
      }
    },
    [reload, notifyError, workspaceId],
  );
  const { onHome } = props;
  const saveNote = useCallback(
    (widgetId: string, text: string) => {
      ownSettingSave(api("/api/command", { action: "home.note", workspaceId, widgetId, text })).catch(notifyError);
      // Kept in the layout here too, so leaving and coming back shows it.
      if (boot.home)
        onHome({
          ...boot.home,
          layout: { ...boot.home.layout, widgets: boot.home.layout.widgets.map((w) => (w.id === widgetId && w.kind === "notes" ? { ...w, config: { ...w.config, text } } : w)) },
        });
    },
    [workspaceId, boot.home, onHome, notifyError],
  );

  const saveConfig = useCallback(
    (widgetId: string, config: Record<string, unknown>) => {
      ownSettingSave(api("/api/command", { action: "home.config", workspaceId, widgetId, config })).catch(notifyError);
      // In the layout right away: the widget's data follows its settings.
      if (boot.home)
        onHome({
          ...boot.home,
          layout: { ...boot.home.layout, widgets: boot.home.layout.widgets.map((w) => (w.id === widgetId ? ({ ...w, config: { ...w.config, ...config } } as typeof w) : w)) },
        });
    },
    [workspaceId, boot.home, onHome, notifyError],
  );

  // ---- Editing ----
  const start = useCallback(() => {
    if (!saved) return;
    setDraft(structuredClone(saved));
    setEditing(true);
  }, [saved]);
  const lastSignal = useRef(props.customize);
  useEffect(() => {
    if (props.customize === lastSignal.current) return;
    lastSignal.current = props.customize;
    start();
  }, [props.customize, start]);
  // Another workspace: leave the editor.
  const shownFor = useRef(workspaceId);
  useEffect(() => {
    if (shownFor.current === workspaceId) return;
    shownFor.current = workspaceId;
    setEditing(false);
    setDraft(null);
    setData(kept());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- kept() is what was kept when the workspace changes, not later
  }, [workspaceId]);
  const customizeButton = useRef<HTMLButtonElement>(null);
  // Short widgets next to a tall one fill the gap below them (#218).
  const gridRef = useMasonry();
  const finish = useCallback((home?: HomeState) => {
    if (home) onHome(home);
    setEditing(false);
    setDraft(null);
    requestAnimationFrame(() => customizeButton.current?.focus());
  }, [onHome]);

  const env: HomeEnv = {
    boot,
    pages: props.pages,
    clock,
    today,
    locale,
    canCreate: props.canCreate,
    editing,
    data,
    dataError,
    // A record shows over the start page where its database opens records in
    // the middle (#2075); a place inside it (a task's line) goes there.
    openPage: (id, target) => {
      if (target?.rowId && Object.keys(target).length === 2 && openRecordOver({ pageId: id, rowId: target.rowId })) return;
      props.openPage(id, target);
    },
    addPage: props.addPage,
    openCapture: props.openCapture,
    go: props.go,
    mutate: props.mutate,
    notify: props.notify,
    notifyError,
    action,
    reload,
    retry,
    saveNote,
    saveConfig,
  };
  if (!layout) return null;
  const look = layout.appearance;
  const cover = headerStyle(look.header);
  const hasGreeting = layout.widgets.some((w) => w.kind === "greeting");
  return (
    <HomeEnvContext.Provider value={env}>
      <div className={`home-screen bg-${look.background}`}>
        <div className={`home-content density-${look.density} width-${look.width}${editing ? " editing" : ""}`}>
          {editing && draft ? (
            <ViewBoundary>
            <ScreenHeading title={t("Startseite", "Home")} />
            <HomeEditor
              draft={draft}
              setDraft={setDraft}
              state={boot.home!}
              workspace={boot.workspace}
              isAdmin={boot.user.isAdmin}
              pages={props.pages}
              spaces={boot.spaces}
              properties={boot.taxonomy?.properties ?? []}
              navigation={boot.navigation}
              onDone={finish}
              onError={notifyError}
            />
            </ViewBoundary>
          ) : (
            <>
              <div className="home-top">
                <button ref={customizeButton} type="button" className="button compact home-customize" onClick={start} disabled={clock === null}>
                  <SlidersHorizontal size={16} aria-hidden />
                  {t("Anpassen", "Customise")}
                </button>
              </div>
              {(cover || look.icon) && (
                <div className={`home-header${cover ? " with-cover" : ""}`}>
                  {cover && <div className="home-cover" style={cover} aria-hidden />}
                  {look.icon && (
                    <span className="home-icon" aria-hidden>
                      {look.icon}
                    </span>
                  )}
                </div>
              )}
              {!hasGreeting && <h1 className="sr-only">{t("Startseite", "Home")}</h1>}
              <div className="home-grid-wrap">
                <div className="home-grid" ref={gridRef}>
                  {layout.widgets
                    // Widgets of a switched-off feature (#378) wait in the
                    // layout. One of a place the workspace hides in the
                    // sidebar (#564) still shows: it was placed on purpose
                    // (#1005).
                    .filter((w) => !widgetHidden(w, env) && moduleShownIn(hiddenModules, HOME_WIDGET_MODULE[w.kind]))
                    .map((w) => (
                      <WidgetFrame key={w.id} widget={w}>
                        <WidgetBody widget={w} />
                      </WidgetFrame>
                    ))}
                </div>
              </div>
              {props.footnote}
            </>
          )}
        </div>
      </div>
    </HomeEnvContext.Provider>
  );
}
