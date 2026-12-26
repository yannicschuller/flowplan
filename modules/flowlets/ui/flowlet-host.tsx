"use client";
// A Flowlet on a dashboard, in a database view and on a whiteboard (#1318,
// docs/specs/flowlets.md "Surfaces"): the frame, bridge, approval and data
// sources of modules/flowlets/ui/flowlet-block.ts with the page as its host, loaded
// only once it is seen. Which Flowlet it is comes from the page's list
// (/api/plugins?page=…), which answers for nobody without an account.
//
// A whiteboard may hold many: there a frame that is out of sight for a
// while is taken away again, and only MAX_BOARD_FRAMES run at a time.
import { useEffectEvent, useRef, useState } from "react";
import { WarningCircle } from "@phosphor-icons/react";
import { MAX_SURFACE_DATA, type FlowletSurface } from "@/modules/shared/flowlet-manifest";
import { viewBindings, type FlowletPlacement } from "@/modules/shared/flowlet-surfaces";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { mountFlowlet, type FlowletMenuState, type FlowletViewState } from "./flowlet-block";
import { forgetPagePlugins, pagePlugins } from "@/modules/editor-kit/ui/plugin-block";
import { useT } from "@/modules/i18n/ui/i18n";
import type { PluginInfo } from "@/modules/shared/plugin-info";

export const MAX_BOARD_FRAMES = 12;
const OFFSCREEN_MS = 10_000;
const SAVE_MS = 600;

// The frames that run on whiteboards, and who waits for one to end.
const running = new Set<symbol>();
const waiting = new Set<() => void>();
function release(slot: symbol) {
  if (running.delete(slot)) for (const retry of Array.from(waiting)) retry();
}

// What was saved last while the page's own copy is still the older one: a
// frame that starts again (another view and back) gets the newer state.
const saved = new Map<string, { from: string; to: string }>();

type Status = "idle" | "loading" | "ready" | "missing" | "waiting";
type Run = { name: string; limited: boolean; find: () => Promise<PluginInfo | undefined>; show: (plugin: PluginInfo) => void; onStatus: (status: Status) => void };
// One frame until the returned function runs: a `limited` one waits for a
// free place first.
function runFrame({ name, limited, find, show, onStatus }: Run) {
  const slot = Symbol(name);
  let live = true;
  const start = async () => {
    if (limited) {
      if (running.size >= MAX_BOARD_FRAMES) {
        waiting.add(retry);
        return onStatus("waiting");
      }
      running.add(slot);
    }
    onStatus("loading");
    const plugin = await find();
    if (!live) return;
    if (!plugin) {
      release(slot);
      return onStatus("missing");
    }
    onStatus("ready");
    show(plugin);
  };
  const retry = () => {
    if (running.size >= MAX_BOARD_FRAMES) return;
    waiting.delete(retry);
    start().catch(console.error);
  };
  start().catch(console.error);
  return () => {
    live = false;
    waiting.delete(retry);
    release(slot);
  };
}

export function FlowletHost({
  pageId,
  blockId,
  placement,
  surface,
  editable,
  fill = false,
  view,
  revision,
  onSave,
  onMenu,
}: {
  pageId: string;
  // The tile, view or element: people with the same one open hear each
  // other's live messages.
  blockId: string;
  placement: FlowletPlacement;
  surface: Exclude<FlowletSurface, "page" | "home">;
  editable: boolean;
  fill?: boolean;
  // A database view: the first data source is this view, searched and
  // filtered as the reader does.
  view?: { databaseId: string; viewId: string; state: () => FlowletViewState };
  // The records or the reader's search changed: subscriptions ask again.
  revision?: string;
  onSave: (patch: { data?: string; bindings?: string }) => Promise<void> | void;
  // The host's card is the frame and its heading has the actions.
  onMenu?: (menu: FlowletMenuState | null) => void;
}) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null),
    box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [round, setRound] = useState(0);
  const handle = useRef<ReturnType<typeof mountFlowlet> | null>(null);
  // The state written since the last save, and saves on their way.
  const pending = useRef<string | null>(null),
    saving = useRef(0),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The bindings the running frame has: only others start it again.
  const shownBindings = useRef(placement.bindings);
  const save = useEffectEvent(async (patch: { data?: string; bindings?: string }) => {
    saving.current++;
    try {
      await onSave(patch);
    } catch (error) {
      // The page itself says that saving failed.
      console.error("Flowlet state was not saved", error);
    }
    saving.current--;
  });
  const key = `${pageId}|${blockId}|${placement.pluginId}`;
  const flush = useEffectEvent(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current === null) return;
    const data = pending.current;
    pending.current = null;
    if (placement.data !== data) saved.set(key, { from: placement.data, to: data });
    save({ data }).catch(console.error);
  });

  const unload = surface === "whiteboard";
  useSubscription(() => {
    const element = root.current;
    if (!element) return () => {};
    let gone: ReturnType<typeof setTimeout> | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries[entries.length - 1].isIntersecting;
        if (gone) clearTimeout(gone);
        gone = null;
        if (visible) setSeen(true);
        else if (unload) gone = setTimeout(() => setSeen(false), OFFSCREEN_MS);
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      if (gone) clearTimeout(gone);
    };
  }, [unload]);

  const { pluginId, blockType } = placement;
  const viewState = useEffectEvent(() => view?.state() ?? {});
  const showMenu = useEffectEvent((menu: FlowletMenuState | null) => onMenu?.(menu));
  const mount = useEffectEvent((element: HTMLElement, plugin: PluginInfo) => {
    const source = plugin.blocks.find((b) => b.type === blockType)?.dataSources?.[0];
    const newer = saved.get(key);
    shownBindings.current = placement.bindings;
    return mountFlowlet(element, {
      plugin,
      blockType,
      label: placement.label,
      data: newer?.from === placement.data ? newer.to : placement.data,
      bindings: view ? viewBindings(placement.bindings, source, view.databaseId, view.viewId) : placement.bindings,
      editable,
      pageId,
      surface,
      fill,
      ...(!!onMenu && { onMenu: (menu: FlowletMenuState | null) => showMenu(menu) }),
      block: () => blockId,
      maxData: MAX_SURFACE_DATA,
      ...(!!view && !!source && { viewSource: { source, state: () => viewState() } }),
      onData: (data) => {
        pending.current = data;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => flush(), SAVE_MS);
      },
      onBindings: (bindings) => {
        shownBindings.current = bindings;
        save({ bindings }).catch(console.error);
      },
      // After an approval: the Flowlet's approval afresh.
      reload: () => {
        forgetPagePlugins(pageId);
        setRound((n) => n + 1);
      },
    });
  });
  useSubscription(() => {
    const element = box.current;
    if (!element || !seen) return () => {};
    const stop = runFrame({
      name: `${key}|${editable}|${surface}|${fill}|${round}`,
      limited: unload,
      find: async () => (await pagePlugins(pageId)).find((p) => p.id === pluginId && p.kind === "bundle" && p.blocks.some((b) => b.type === blockType)),
      show: (plugin) => {
        handle.current = mount(element, plugin);
      },
      onStatus: setStatus,
    });
    return () => {
      flush();
      handle.current?.destroy();
      handle.current = null;
      stop();
      setStatus("idle");
    };
  }, [seen, pageId, pluginId, blockType, editable, surface, fill, unload, key, round]);
  // Changed elsewhere meanwhile: the frame gets the new state, unless its
  // own change waits to be saved or is on its way.
  const copy = useRef(placement.data);
  useLayoutSync(() => {
    if (copy.current !== placement.data) saved.delete(key);
    copy.current = placement.data;
    if (pending.current === null && !saving.current) handle.current?.update(placement.data);
  }, [placement.data, key]);
  useLayoutSync(() => {
    if (!handle.current || shownBindings.current === placement.bindings) return;
    shownBindings.current = placement.bindings;
    setRound((n) => n + 1);
  }, [placement.bindings]);
  const shownRevision = useRef(revision);
  useLayoutSync(() => {
    if (shownRevision.current === revision) return;
    shownRevision.current = revision;
    handle.current?.refresh();
  }, [revision]);
  useSubscription(() => {
    const leave = () => flush();
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, []);
  const name = placement.label || "Flowlet";
  // A tile and a view have their title above the note.
  const named = surface === "whiteboard";
  return (
    <div ref={root} className={`flowlet-host is-${surface}${fill ? " is-fill" : ""}`} data-status={status}>
      {status === "missing" ? (
        <p className="flowlet-host-note" role="status">
          <WarningCircle size={16} aria-hidden />
          <span>
            {named && <strong>{name}: </strong>}
            {t(
              "Dieses Flowlet ist nicht verfügbar – es wurde entfernt, ausgeschaltet oder gesperrt. Seine Einstellungen bleiben, bis es zurück ist.",
              "This Flowlet is not available – it was removed, switched off or blocked. Its settings stay until it is back.",
            )}
          </span>
        </p>
      ) : (
        status !== "ready" && (
          <p className="flowlet-host-note">
            <span>
              {named && <strong>{name}: </strong>}
              {status === "waiting" ? t("Lädt, sobald ein anderes Flowlet aus dem Bild ist.", "Loads once another Flowlet is out of sight.") : t("Wird geladen …", "Loading …")}
            </span>
          </p>
        )
      )}
      <div ref={box} className="flowlet-host-frame" hidden={status !== "ready"} />
    </div>
  );
}
