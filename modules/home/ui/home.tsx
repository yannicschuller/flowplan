"use client";
// The start page: a grid of widgets each person arranges for themselves
// ("Anpassen"), per workspace or as their default for all of them
// (modules/home/home-layout.ts). The grid has one column on phones, two on tablets
// and three or four on wide screens; each column stacks upward, so short
// widgets next to a tall one leave no gap (#218, modules/home/ui/use-masonry.ts). Editing loads on demand
// (modules/home/ui/home-editor.tsx).
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useInterval } from "@/modules/ui/ui/browser-effects";
import dynamic from "@/modules/ui/ui/lazy-view";
import { ViewBoundary, loadView } from "@/modules/ui/ui/view-fallback";
import { useCallback, useRef, useState, type ReactNode, useMemo } from "react";
import { SlidersHorizontal } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { api, reportError } from "@/modules/ui/ui/ui";
import type { Bootstrap, Page, PageKind } from "@/modules/shared/types";
import type { PageLocation } from "@/modules/ui/page-location";
import type { HomeState } from "@/modules/home/home-layout";
import { ownSettingSave } from "@/modules/ui/own-setting-saves";
import { isServerKind, type HomeLayout } from "@/modules/shared/home-layout-schema";
import { HomeEnvContext, WidgetBody, WidgetFrame, widgetHidden, type HomeEnv, type WidgetResult } from "./widgets";
import { localDay, localZone } from "@/modules/ui/ui/format";
import { headerStyle } from "./look";
import { HOME_WIDGET_MODULE, moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { useMasonry } from "./use-masonry";

const HomeEditor = dynamic(() => loadView(() => import("./home-editor")), { ssr: false });

export type HomeProps = {
  boot: Bootstrap;
  pages: Page[];
  clock: number | null;
  canCreate: boolean;
  // Asked to open the editor (command palette "Customize home page").
  customize: number;
  openPage: (id: string, target?: PageLocation) => void;
  addPage: (kind?: PageKind) => void;
  openCapture: () => void;
  go: (screen: "inbox" | "tasks") => void;
  mutate: HomeEnv["mutate"];
  notify: (message: string) => void;
  notifyError: HomeEnv["notifyError"];
  onHome: (home: HomeState) => void;
  footnote?: ReactNode;
};

export default function HomeScreen(props: HomeProps) {
  const scope = JSON.stringify([props.boot.user.id, props.boot.workspace.id]);
  const currentRef = useLiveRef(scope);
  const { onHome } = props;
  const update = (home: HomeState) => {
    if (currentRef.current === null || currentRef.current === scope) onHome(home);
  };
  return <WorkspaceHome key={scope} {...props} onHome={update} />;
}

function WorkspaceHome(props: HomeProps) {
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
  const today = localDay(clock === null ? new Date() : new Date(clock));

  // ---- Data of the server widgets ----
  const [data, setData] = useState<Record<string, WidgetResult | undefined>>({});
  const [version, setVersion] = useState(0);
  const serverWidgets = useMemo(() => (layout?.widgets || []).filter((w) => isServerKind(w.kind) && (w.kind !== "instance" || boot.user.isAdmin)), [layout, boot.user.isAdmin]);
  const request = JSON.stringify(serverWidgets.map((w) => ({ id: w.id, kind: w.kind, config: w.config })));
  const lastLoad = useRef(0);
  const load = useCallback(async (signal: AbortSignal) => {
    if (request === "[]") return [];
    lastLoad.current = Date.now();
    const widgets: { id: string; kind: string; config: object }[] = JSON.parse(request);
    const result = await api<{ widgets: WidgetResult[] }>("/api/home/data", { workspaceId, today, zone: localZone(), widgets }, {}, signal);
    return result.widgets;
  }, [request, workspaceId, today]);
  useAbortableTask(load, {
    delay: editing ? 350 : 0,
    reload: version,
    onSuccess: (widgets) => {
      if (!widgets.length) return;
      setData((prior) => {
        const next = { ...prior };
        for (const w of widgets) next[w.id] = w;
        return next;
      });
    },
    onError: (error) => reportError(error, { background: true }),
  });
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  // Back on the start page or the tab: fresh data, at most every 20 s.
  useSubscription(() => {
    const refreshIfStale = () => {
      if (Date.now() - lastLoad.current > 20_000) reload();
    };
    if (boot.home) refreshIfStale();
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshIfStale();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [boot, reload]);
  useInterval(() => {
    if (document.visibilityState === "visible") reload();
  }, 5 * 60_000);

  const action: HomeEnv["action"] = async (body) => {
    const result = await api("/api/home/action", body);
    reload();
    return result ?? {};
  };
  const { onHome } = props;
  const saveNote = (widgetId: string, text: string) => {
    ownSettingSave(api("/api/command", { action: "home.note", workspaceId, widgetId, text })).catch(notifyError);
    // Kept in the layout here too, so leaving and coming back shows it.
    if (boot.home)
      onHome({
        ...boot.home,
        layout: { ...boot.home.layout, widgets: boot.home.layout.widgets.map((w) => (w.id === widgetId && w.kind === "notes" ? { ...w, config: { ...w.config, text } } : w)) },
      });
  };

  const saveConfig: HomeEnv["saveConfig"] = (widgetId, config) => {
    ownSettingSave(api("/api/command", { action: "home.config", workspaceId, widgetId, config })).catch(notifyError);
    const apply = (layout: HomeLayout): HomeLayout => ({
      ...layout,
      widgets: layout.widgets.map((w) => {
        if (w.id !== widgetId) return w;
        if (w.kind === "tasks" && "mine" in config) return { ...w, config: { ...w.config, mine: config.mine } };
        if (w.kind === "myActivity" && "period" in config) return { ...w, config: { ...w.config, period: config.period } };
        if (w.kind === "flowlet" && ("data" in config || "bindings" in config)) return { ...w, config: { ...w.config, ...config } };
        return w;
      }),
    });
    // In the layout right away: the widget's data follows its settings.
    if (boot.home) onHome({ ...boot.home, layout: apply(boot.home.layout) });
    // A Flowlet saves its last change as it leaves for "Anpassen": the draft,
    // copied just before, would put the old state back.
    setDraft((prior) => prior && apply(prior));
  };

  // ---- Editing ----
  const start = () => {
    if (!saved) return;
    setDraft(structuredClone(saved));
    setEditing(true);
  };
  const [lastSignal, setLastSignal] = useState(props.customize);
  if (props.customize !== lastSignal) {
    setLastSignal(props.customize);
    start();
  }
  const customizeButton = useRef<HTMLButtonElement>(null);
  // Short widgets next to a tall one fill the gap below them (#218).
  const gridRef = useMasonry();
  const finish = (home?: HomeState) => {
    if (home) onHome(home);
    setEditing(false);
    setDraft(null);
    requestAnimationFrame(() => customizeButton.current?.focus());
  };

  const env: HomeEnv = {
    boot,
    pages: props.pages,
    clock,
    today,
    locale,
    canCreate: props.canCreate,
    editing,
    data,
    openPage: props.openPage,
    addPage: props.addPage,
    openCapture: props.openCapture,
    go: props.go,
    mutate: props.mutate,
    notify: props.notify,
    notifyError,
    action,
    reload,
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
            <HomeEditor
              draft={draft}
              setDraft={setDraft}
              state={boot.home!}
              workspace={boot.workspace}
              isAdmin={boot.user.isAdmin}
              pages={props.pages}
              spaces={boot.spaces}
              navigation={boot.navigation}
              onDone={finish}
              onError={notifyError}
            />
            </ViewBoundary>
          ) : (
            <>
              <div className="home-top flex justify-end relative z-2">
                <button ref={customizeButton} type="button" className="button compact home-customize" onClick={start} disabled={clock === null}>
                  <SlidersHorizontal size={16} aria-hidden />
                  {t("Anpassen", "Customize")}
                </button>
              </div>
              {(cover || look.icon) && (
                <div className={`home-header relative mb-fixed-26${cover ? " with-cover" : ""}`}>
                  {cover && <div className="home-cover" style={cover} aria-hidden />}
                  {look.icon && (
                    <span className="home-icon inline-flex items-center justify-center [line-height:1]" aria-hidden>
                      {look.icon}
                    </span>
                  )}
                </div>
              )}
              {!hasGreeting && <h1 className="sr-only">{t("Startseite", "Home")}</h1>}
              <div className="home-grid-wrap @container">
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
