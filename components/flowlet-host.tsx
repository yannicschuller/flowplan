"use client";
// A Flowlet on a dashboard, in a database view and on a whiteboard (#1318,
// docs/specs/flowlets.md "Surfaces"): the frame, bridge, approval and data
// sources of components/flowlet-block.ts with the page as its host, loaded
// only once it is seen. Which Flowlet it is comes from the page's list
// (/api/plugins?page=…), which answers for nobody without an account.
//
// A whiteboard may hold many: there a frame that is out of sight for a
// while is taken away again, and only MAX_BOARD_FRAMES run at a time.
import { useEffect, useRef, useState } from "react";
import { WarningCircle } from "@phosphor-icons/react";
import { MAX_SURFACE_DATA, type FlowletSurface } from "@/lib/flowlet-manifest";
import { viewBindings, type FlowletPlacement } from "@/lib/flowlet-surfaces";
import { mountFlowlet, type FlowletMenuState } from "./flowlet-block";
import { forgetPagePlugins, pagePlugins } from "./plugin-block";
import { useT } from "./i18n";

export const MAX_BOARD_FRAMES = 12;
const OFFSCREEN_MS = 10_000;
const SAVE_MS = 600;

// The frames that run on whiteboards, and who waits for one to end.
const running = new Set<object>();
const waiting = new Set<() => void>();
function release(slot: object) {
  if (running.delete(slot)) for (const retry of [...waiting]) retry();
}

// What was saved last while the page's own copy is still the older one: a
// frame that starts again (another view and back) gets the newer state.
const saved = new Map<string, { from: string; to: string }>();

type Status = "idle" | "loading" | "ready" | "missing" | "waiting";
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
  // filtered as the reader does. In a record it is that record alone.
  view?: { databaseId: string; viewId?: string; recordId?: string; state: () => Record<string, unknown> };
  // The records or the reader's search changed: subscriptions ask again.
  revision?: unknown;
  onSave: (patch: { data?: string; bindings?: string }) => Promise<unknown> | void;
  // The host's card is the frame and its heading has the actions.
  onMenu?: (menu: FlowletMenuState | null) => void;
}) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null),
    box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [round, setRound] = useState(0);
  const latest = useRef({ placement, onSave, view, onMenu });
  latest.current = { placement, onSave, view, onMenu };
  const handle = useRef<ReturnType<typeof mountFlowlet> | null>(null);
  // The state written since the last save, and saves on their way.
  const pending = useRef<string | null>(null),
    saving = useRef(0),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The bindings the running frame has: only others start it again.
  const shownBindings = useRef(placement.bindings);
  const save = (patch: { data?: string; bindings?: string }) => {
    saving.current++;
    void Promise.resolve(latest.current.onSave(patch))
      .catch(() => {})
      .finally(() => saving.current--);
  };
  const key = `${pageId}|${blockId}|${placement.pluginId}`;
  const flush = useRef(() => {});
  flush.current = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current === null) return;
    const data = pending.current;
    pending.current = null;
    const from = latest.current.placement.data;
    if (from !== data) saved.set(key, { from, to: data });
    save({ data });
  };

  const unload = surface === "whiteboard";
  useEffect(() => {
    const element = root.current;
    if (!element) return;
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
  useEffect(() => {
    const element = box.current;
    if (!element || !seen) return;
    const slot = {};
    let live = true;
    const start = async () => {
      if (unload) {
        if (running.size >= MAX_BOARD_FRAMES) {
          waiting.add(retry);
          return setStatus("waiting");
        }
        running.add(slot);
      }
      setStatus("loading");
      const plugin = (await pagePlugins(pageId)).find((p) => p.id === pluginId && p.kind === "bundle" && p.blocks.some((b) => b.type === blockType));
      if (!live) return;
      if (!plugin) {
        release(slot);
        return setStatus("missing");
      }
      setStatus("ready");
      const now = latest.current;
      const source = plugin.blocks.find((b) => b.type === blockType)!.dataSources?.[0];
      shownBindings.current = now.placement.bindings;
      handle.current = mountFlowlet(element, {
        plugin,
        blockType,
        label: now.placement.label,
        data: saved.get(key)?.from === now.placement.data ? saved.get(key)!.to : now.placement.data,
        bindings: now.view ? viewBindings(now.placement.bindings, source, now.view.databaseId, now.view.viewId) : now.placement.bindings,
        editable,
        pageId,
        surface,
        // Live messages: only among those who may read the record.
        rowId: now.view?.recordId,
        fill,
        ...(now.onMenu ? { onMenu: (menu) => latest.current.onMenu?.(menu) } : {}),
        block: () => blockId,
        maxData: MAX_SURFACE_DATA,
        ...(now.view && source ? { viewSource: { source, recordId: now.view.recordId, state: () => latest.current.view?.state() ?? {} } } : {}),
        onData: (data) => {
          pending.current = data;
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => flush.current(), SAVE_MS);
        },
        onBindings: (bindings) => {
          shownBindings.current = bindings;
          save({ bindings });
        },
        // After an approval: the Flowlet's approval afresh.
        reload: () => {
          forgetPagePlugins(pageId);
          setRound((n) => n + 1);
        },
      });
    };
    const retry = () => {
      if (running.size >= MAX_BOARD_FRAMES) return;
      waiting.delete(retry);
      void start();
    };
    void start();
    return () => {
      live = false;
      waiting.delete(retry);
      flush.current();
      handle.current?.destroy();
      handle.current = null;
      release(slot);
      setStatus("idle");
    };
  }, [seen, pageId, pluginId, blockType, editable, surface, fill, unload, blockId, key, round]);
  // Changed elsewhere meanwhile: the frame gets the new state, unless its
  // own change waits to be saved or is on its way.
  const copy = useRef(placement.data);
  useEffect(() => {
    if (copy.current !== placement.data) saved.delete(key);
    copy.current = placement.data;
    if (pending.current === null && !saving.current) handle.current?.update(placement.data);
  }, [placement.data, key]);
  useEffect(() => {
    if (!handle.current || shownBindings.current === placement.bindings) return;
    shownBindings.current = placement.bindings;
    setRound((n) => n + 1);
  }, [placement.bindings]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else handle.current?.refresh();
  }, [revision]);
  useEffect(() => {
    const leave = () => flush.current();
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, []);
  const name = placement.label || "Flowlet";
  return (
    <div ref={root} className={`flowlet-host is-${surface}${fill ? " is-fill" : ""}`} data-status={status}>
      {/* Nothing in a record: the view says what is wrong. */}
      {status === "missing" && surface !== "record" ? (
        <p className="flowlet-host-note" role="status">
          <WarningCircle size={16} aria-hidden />
          <span>
            <strong>{name}</strong>{" "}
            {t(
              "Dieses Flowlet ist nicht verfügbar – es wurde entfernt, ausgeschaltet oder gesperrt. Seine Einstellungen bleiben, bis es zurück ist.",
              "This Flowlet is not available – it was removed, switched off or blocked. Its settings stay until it is back.",
            )}
          </span>
        </p>
      ) : (
        status !== "ready" && surface !== "record" && (
          <p className="flowlet-host-note">
            <span>
              <strong>{name}</strong>{" "}
              {status === "waiting" ? t("Wird geladen, sobald ein anderes Flowlet aus dem Bild ist.", "Loads once another Flowlet is out of sight.") : t("Wird geladen …", "Loading …")}
            </span>
          </p>
        )
      )}
      <div ref={box} className="flowlet-host-frame" hidden={status !== "ready"} />
    </div>
  );
}
