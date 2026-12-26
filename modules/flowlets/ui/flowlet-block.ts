// A Flowlet's block (#1318, modules/flowlets/flowlets.ts): its active version in a
// sandboxed frame – scripts only, never the same origin – loaded from
// /ext/… with the policy the server sends along. Before it loads, the
// grants the version asks for need an approval (stored per version); a
// version asking for more waits for a new one. The frame talks protocol
// "flowplan-plugin/2" (modules/flowlets/flowlet-protocol.ts): every message is checked
// for its source (this frame's window, opaque origin "null"), its shape,
// the nonce and the grants; records go to the server with the block's
// bindings, which checks the grants and the reader's rights again.
//
// The same frame runs on the start page (#1496, modules/home/ui/widgets.tsx):
// its host is then the workspace (`workspaceId`) instead of a page – no
// page title for page.read, approval by an editor of the workspace – and
// its state is capped at `maxData` bytes, as it lives in the layout.
//
// Dashboard tiles, database views and whiteboard elements mount it through
// modules/flowlets/ui/flowlet-host.tsx: `surface` names the place to the frame,
// `fill` lets the frame take the element's size, `viewSource` binds the
// first data source to the view it stands in, `block` is the block's own id
// for live messages (modules/flowlets/ui/flowlet-live.ts).
import { z } from "zod";
import { tr, PAGE_LOCALE } from "@/modules/i18n/locale-tag";
import { serverMessage } from "@/modules/i18n/server-message";
import { blockText, byteLength, clampFrameHeight, createNonce, decodeBlockData, encodeBlockData, trustedSource } from "@/modules/shared/plugin-protocol";
import { applyStatePatch, flowletPermissionError, openableUrl, parseFlowletMessage } from "@/modules/flowlets/flowlet-protocol";
import { COMPATIBLE_FIELDS, FLOWLET_PROTOCOL, OPTIONAL_GRANTS, decodeBindings, isNetworkGrant, networkOrigin, type Bindings, type DataSource, type FlowletSurface, type RecordQuery, type recordValuesSchema } from "@/modules/shared/flowlet-manifest";
import { FLOWLET_TOKENS } from "@/modules/flowlets/flowlet-sdk";
import { guessProperties } from "@/modules/shared/flowlet-fields";
import { joinFlowletLive } from "./flowlet-live";
import { parseFlowletSnapshot, type FlowletSnapshot } from "@/modules/document-model/flowlet-snapshot";
import { openSnapshotDialog } from "./flowlet-snapshot-offer";
import { figureOf, registerTaker, storedSnapshots, type SnapshotTaker } from "./flowlet-snapshots";
import { cn } from "@/modules/ui/cn";
import { showToast } from "@/modules/ui/ui/toast";
import { confirmAsk } from "@/modules/ui/ui/confirm-dialog";
import { openFlowletEditor } from "@/modules/ui/ui/flowlet-editor-open";
import type { PluginInfo } from "@/modules/shared/plugin-info";

// What the caption under the frame offers, for a host that shows it in its
// own heading instead (modules/flowlets/ui/flowlet-menu.tsx).
export type FlowletMenuState = { name: string; actions: { id: "sources" | "edit"; label: string; run: () => void }[] };

export type FlowletMount = {
  plugin: PluginInfo;
  blockType: string;
  label: string;
  data: string;
  bindings: string;
  editable: boolean;
  pageId?: string;
  // On the start page: the workspace instead of a page (#1496).
  workspaceId?: string;
  // The record whose document this is, and the block's id in the document
  // (modules/document-model/block-ids.ts): for its still picture (modules/flowlets/flowlet-snapshots.ts).
  rowId?: string;
  blockId?: (assign?: boolean) => string;
  // The largest state the host keeps, in bytes (default: a block's 64 KB).
  maxData?: number;
  onData?: (data: string, text: string) => void;
  onBindings?: (bindings: string) => void;
  // Where the block stands (default: a page, or the start page).
  surface?: FlowletSurface;
  // The frame takes the element's height; its own size wishes are ignored.
  fill?: boolean;
  // The block's id on its page: people with the same block open hear each
  // other's live messages. May come later (a document not saved so far).
  block?: () => string | null | undefined;
  // A database view (surface "database"): this data source is always the
  // view itself; `state` is what the reader searches and filters by.
  viewSource?: { source: string; state: () => FlowletViewState };
  // A card of its own around the block (start page, dashboard, #1730): no
  // border and no caption; its actions go to the host instead. Null while
  // the frame does not run (an approval, the data sources).
  onMenu?: (menu: FlowletMenuState | null) => void;
  // The page asks for a fresh list of plugins (after an approval).
  reload?: () => void;
  // The version the block is pinned to and loads (`plugin` is that one);
  // `notice`: a line above the block, such as a pin that no longer holds.
  pinned?: string;
  notice?: string;
  // Pin the block to a version, or to none (the active one).
  onVersion?: (hash: string) => void;
  // The editor's preview of a draft (modules/flowlets/ui/flowlet-preview.ts).
  preview?: FlowletPreview;
};
// What the reader searches and filters a database view by (flowlets.ts viewStateSchema).
export type FlowletViewState = { search?: string; searchIn?: string; filters?: object };
// Answers a draft's requests instead of the server: records from samples or
// a database the author bound, and the reader and page as an example.
export type FlowletPreview = {
  records: (op: "query" | "update" | "create", source: string, extra: { query?: RecordQuery; recordId?: string; values?: z.infer<typeof recordValuesSchema> }, binding: Bindings[string] | undefined) => Promise<object>;
  context: () => { page?: { id: string; title: string }; user?: { id: string; name: string } };
  opened: () => void;
};
// The only messages a preview answers – any other, a later one of the
// protocol too, is refused and never reaches the server.
const PREVIEW_MESSAGES = new Set(["ready", "resize", "state.get", "state.set", "state.patch", "context.get", "records.query", "records.subscribe", "records.unsubscribe", "records.update", "records.create", "page.open", "url.open", "toast", "live.send"]);

const RATE = 60;
// Events for workflows a block may send per minute (the server counts too).
const EVENTS_PER_MINUTE = 10;
// Labels of the grants, for the approval and the settings.
export function grantLabel(grant: string, t: (de: string, en: string) => string = tr) {
  if (isNetworkGrant(grant)) return t(`Anfragen an ${networkOrigin(grant)}`, `Requests to ${networkOrigin(grant)}`);
  switch (grant) {
    case "records.read":
      return t("Datensätze der verknüpften Datenbanken lesen", "Read records of the bound databases");
    case "records.subscribe":
      return t("Änderungen dieser Datensätze verfolgen", "Follow changes of these records");
    case "records.update":
      return t("Datensätze ändern", "Change records");
    case "records.create":
      return t("Datensätze erstellen", "Create records");
    case "page.read":
      return t("Den Titel der Seite lesen", "Read the page's title");
    case "user.self":
      return t("Deinen Namen sehen (freiwillig)", "See your name (optional)");
    case "workflow.trigger":
      return t("Workflows mit ihren Ereignissen starten", "Start workflows with its events");
    case "snapshot":
      return t("Ein Standbild für veröffentlichte Seiten und Exporte liefern", "Provide a still picture for published pages and exports");
    case "live":
      return t("Kurze Nachrichten an andere senden, die den Block offen haben", "Send short messages to others who have the block open");
    default:
      return grant;
  }
}

function tokens() {
  const style = getComputedStyle(document.documentElement);
  const out: Record<string, string> = {};
  for (const [name, variable] of Object.entries(FLOWLET_TOKENS)) {
    const value = style.getPropertyValue(variable).trim();
    if (value && value.length <= 100) out[name] = value;
  }
  return out;
}
const appContext = () => ({
  theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
  contrast: matchMedia("(prefers-contrast: more)").matches ? "more" : "normal",
  locale: PAGE_LOCALE,
  tokens: tokens(),
});

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Phosphor's Database, Image, ClockCounterClockwise, PencilSimple, Check and
// Prohibit (this file builds plain DOM, without React).
const icon = (path: string) => `<svg viewBox="0 0 256 256" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="${path}"/></svg>`;
const ICONS = {
  sources: icon("M128,24C74.17,24,32,48.6,32,80v96c0,31.4,42.17,56,96,56s96-24.6,96-56V80C224,48.6,181.83,24,128,24Zm80,104c0,9.62-7.88,19.43-21.61,26.92C170.93,163.35,150.19,168,128,168s-42.93-4.65-58.39-13.08C55.88,147.43,48,137.62,48,128V111.36c17.06,15,46.23,24.64,80,24.64s62.94-9.68,80-24.64ZM69.61,53.08C85.07,44.65,105.81,40,128,40s42.93,4.65,58.39,13.08C200.12,60.57,208,70.38,208,80s-7.88,19.43-21.61,26.92C170.93,115.35,150.19,120,128,120s-42.93-4.65-58.39-13.08C55.88,99.43,48,89.62,48,80S55.88,60.57,69.61,53.08ZM186.39,202.92C170.93,211.35,150.19,216,128,216s-42.93-4.65-58.39-13.08C55.88,195.43,48,185.62,48,176V159.36c17.06,15,46.23,24.64,80,24.64s62.94-9.68,80-24.64V176C208,185.62,200.12,195.43,186.39,202.92Z"),
  picture: icon("M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40Zm0,16V158.75l-26.07-26.06a16,16,0,0,0-22.63,0l-20,20-44-44a16,16,0,0,0-22.62,0L40,149.37V56ZM40,172l52-52,80,80H40Zm176,28H194.63l-36-36,20-20L216,181.38V200ZM144,100a12,12,0,1,1,12,12A12,12,0,0,1,144,100Z"),
  version: icon("M136,80v43.47l36.12,21.67a8,8,0,0,1-8.24,13.72l-40-24A8,8,0,0,1,120,128V80a8,8,0,0,1,16,0Zm-8-48A95.44,95.44,0,0,0,60.08,60.15C52.81,67.51,46.35,74.59,40,82V64a8,8,0,0,0-16,0v40a8,8,0,0,0,8,8H72a8,8,0,0,0,0-16H49c7.15-8.42,14.27-16.35,22.39-24.57a80,80,0,1,1,1.66,114.75,8,8,0,1,0-11,11.64A96,96,0,1,0,128,32Z"),
  edit: icon("M227.31,73.37,182.63,28.68a16,16,0,0,0-22.63,0L36.69,152A15.86,15.86,0,0,0,32,163.31V208a16,16,0,0,0,16,16H92.69A15.86,15.86,0,0,0,104,219.31L227.31,96a16,16,0,0,0,0-22.63ZM92.69,208H48V163.31l88-88L180.69,120ZM192,108.68,147.31,64l24-24L216,84.68Z"),
  check: icon("M229.66,77.66l-128,128a8,8,0,0,1-11.32,0l-56-56a8,8,0,0,1,11.32-11.32L96,188.69,218.34,66.34a8,8,0,0,1,11.32,11.32Z"),
  blocked: icon("M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm88,104a87.56,87.56,0,0,1-20.41,56.28L71.72,60.4A88,88,0,0,1,216,128ZM40,128A87.56,87.56,0,0,1,60.41,71.72L184.28,195.6A88,88,0,0,1,40,128Z"),
};

export function mountFlowlet(element: HTMLElement, options: FlowletMount) {
  const { plugin } = options;
  const surface: FlowletSurface = options.surface || (options.pageId || !options.workspaceId ? "page" : "home");
  const context = () => ({ ...appContext(), surface });
  const block = plugin.blocks.find((b) => b.type === options.blockType)!;
  let data = options.data || "null";
  let bindings: Bindings = decodeBindings(options.bindings);
  let frame: HTMLIFrameElement | null = null;
  let listener: ((event: MessageEvent) => void) | null = null;
  let observer: MutationObserver | null = null;
  const cleanups: (() => void)[] = [];
  let nonce = createNonce();
  // When the block sent events (kept when the frame starts again).
  let events: number[] = [];
  const readOnly = !options.editable;
  const consent = plugin.consent!;
  const sources = block.dataSources || [];
  const dataSources = plugin.dataSources || {};
  element.classList.add("plugin-block", "flowlet-block");
  // A tile, a view, a widget and a board element have an edge of their own.
  const framed = !!options.preview || surface === "page";
  element.classList.toggle("is-framed", framed);
  // Where the frame runs: a page, or the start page of a workspace.
  const host = options.pageId || !options.workspaceId ? { pageId: options.pageId } : { workspaceId: options.workspaceId };
  // Records of a bound database again (set while the frame runs).
  let refetch: (pages: string[]) => void = () => {};
  const hostQuery = host.workspaceId ? `workspace=${encodeURIComponent(host.workspaceId)}` : `page=${encodeURIComponent(options.pageId || "")}`;

  // A bound source that lacks a property it needs.
  const unmapped = (key: string) =>
    options.viewSource?.source === key && Object.entries(dataSources[key]?.properties || {}).some(([prop, spec]) => spec.required && !bindings[key]?.properties[prop]);
  // ---- The still picture (#1318) ----
  // Only of a block in a document or record: tiles, views and board
  // elements have none (modules/flowlets/flowlet-snapshots.ts).
  const blockId = () => options.blockId?.() || "";
  // Printed instead of the frame (app/flowlet-snapshots.css).
  const print = options.pageId && surface === "page" ? el("div", "flowlet-print") : null;
  let gone = false;
  const fillPrint = () => {
    if (!print) return;
    print.innerHTML = figureOf(options.label || block.label, null);
    storedSnapshots(options.pageId!, options.rowId).then((list) => {
      const mine = list.find((s) => s.blockId === blockId() && s.pluginId === plugin.id && s.blockType === block.type);
      // Built on the server from the checked tree, every text escaped.
      if (mine && !gone) print.innerHTML = mine.html;
    }).catch(console.error);
  };
  const show = (node: HTMLElement) => {
    options.onMenu?.(null);
    element.replaceChildren(node, ...(print ? [print] : []));
  };
  // One request at a time; the frame answers with "snapshot.set".
  let frameReady = false;
  let asked: { resolve: (snapshot: FlowletSnapshot | null) => void; reject: (e: Error) => void } | null = null;
  let request: (() => void) | null = null;
  const take = () =>
    new Promise<FlowletSnapshot | null>((resolve, reject) => {
      asked?.reject(new Error("replaced"));
      const timer = setTimeout(() => mine.reject(new Error("timeout")), 10_000);
      const done = () => {
        clearTimeout(timer);
        if (asked === mine) asked = null;
      };
      const mine = {
        resolve: (snapshot: FlowletSnapshot | null) => (done(), resolve(snapshot)),
        reject: (e: Error) => (done(), reject(e)),
      };
      asked = mine;
      // A frame further down the page has not loaded yet: now it does.
      if (frameReady) request?.();
      else if (frame) frame.setAttribute("loading", "eager");
      else mine.reject(new Error("no-frame"));
    });
  const taker: SnapshotTaker | null =
    options.editable && options.pageId && surface === "page" && consent.approved?.includes("snapshot")
      ? { pageId: options.pageId, rowId: options.rowId, blockId: () => options.blockId?.(true) || "", pluginId: plugin.id, version: options.pinned, blockType: block.type, name: options.label || block.label, take, changed: fillPrint }
      : null;

  // The block's actions: icons that show on hover, focus and touch screens
  // (app/flowlets.css). In the preview the hint above names the button.
  const action = (name: string, symbol: string, run: () => void) => {
    const button = el("button", options.preview ? "flowlet-bind-button" : "icon-button flowlet-action", options.preview ? name : undefined);
    button.type = "button";
    if (!options.preview) {
      button.innerHTML = symbol;
      button.setAttribute("aria-label", name);
      button.title = name;
    }
    button.addEventListener("click", run);
    return button;
  };
  const sourcesAction = (): FlowletMenuState["actions"][number] | null =>
    options.editable && sources.length && consent.approved ? { id: "sources", label: tr("Datenquellen", "Data sources"), run: () => showBindings() } : null;
  const editAction = (): FlowletMenuState["actions"][number] | null =>
    options.editable && !options.preview && plugin.canEdit ? { id: "edit", label: tr("Bearbeiten", "Edit"), run: () => openFlowletEditor({ pluginId: plugin.id }) } : null;
  const menuState = (): FlowletMenuState => ({
    name: `${block.icon ? block.icon + " " : ""}${block.label === plugin.name ? plugin.name : `${block.label} · ${plugin.name}`}`,
    actions: [sourcesAction(), editAction()].filter((entry) => entry !== null),
  });
  // On a page the block carries its name; a view and a board element have
  // theirs above it already, the editor's preview its own choice, and a card
  // (onMenu) has no caption at all.
  const caption = () => {
    const row = el("div", cn("plugin-block-caption flowlet-caption text-sm text-muted-foreground"));
    if (surface === "page" && !options.preview) row.append(el("span", undefined, menuState().name));
    const bind = sourcesAction();
    if (bind) row.append(action(bind.label, ICONS.sources, bind.run));
    if (taker) {
      const still = action(tr("Standbild aktualisieren", "Refresh still picture"), ICONS.picture, () => {
        openSnapshotDialog([taker]).catch(console.error);
      });
      still.title = tr("Standbild aktualisieren (für veröffentlichte Seiten, Exporte und Ausdrucke)", "Refresh still picture (for published pages, exports and printouts)");
      row.append(still);
    }
    if (!options.preview && options.editable) {
      if (options.onVersion && options.pinned) {
        const pin = el("button", "flowlet-bind-button", tr(`Version ${plugin.version} (angeheftet)`, `Version ${plugin.version} (pinned)`));
        pin.type = "button";
        pin.addEventListener("click", () => showVersions());
        row.append(pin);
      } else if (options.onVersion) row.append(action(tr("Version", "Version"), ICONS.version, () => showVersions()));
    }
    const edit = editAction();
    if (edit) row.append(action(edit.label, ICONS.edit, edit.run));
    return row.childElementCount ? row : null;
  };

  // ---- The version this block stays on ----
  const showVersions = () => {
    const panel = el("div", "flowlet-bindings");
    panel.setAttribute("role", "group");
    panel.setAttribute("aria-label", tr("Version des Blocks", "Version of the block"));
    const row = el("label", "flowlet-binding-row");
    row.append(el("span", undefined, tr("Version", "Version")));
    const select = el("select");
    select.append(new Option(tr("Immer die aktive Version", "Always the active version"), ""));
    row.append(select);
    const hint = el("p", "flowlet-consent-text", tr("Zur Wahl stehen Versionen, deren Berechtigungen schon freigegeben sind.", "You can choose versions whose permissions are already approved."));
    const actions = el("div", "flowlet-consent-actions");
    const save = el("button", "button primary compact", tr("Übernehmen", "Apply"));
    save.type = "button";
    save.addEventListener("click", () => options.onVersion?.(select.value));
    // Until the versions are there: a choice made before would be lost, and
    // a pinned block would seem to follow the active version.
    select.disabled = save.disabled = true;
    const cancel = el("button", "button compact", tr("Abbrechen", "Cancel"));
    cancel.type = "button";
    cancel.addEventListener("click", () => start());
    actions.append(cancel, save);
    panel.append(row, hint, actions);
    fetch(`/api/flowlets/versions?plugin=${encodeURIComponent(plugin.id)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`http-${r.status}`))))
      .then(({ active, versions }: { active?: string; versions: { hash: string; version: string; note: string; pinnable: boolean }[] }) => {
        for (const v of versions)
          if (v.pinnable || v.hash === options.pinned)
            select.append(new Option([v.version, v.hash === active ? tr("aktiv", "active") : "", v.note.slice(0, 60)].filter(Boolean).join(" · "), v.hash));
        select.value = options.pinned || "";
        select.disabled = save.disabled = false;
      })
      .catch(() => showToast({ text: tr("Die Versionen konnten nicht geladen werden.", "The versions could not be loaded."), tone: "error" }));
    stop();
    show(panel);
  };

  // ---- Approval ----
  const showConsent = () => {
    const box = el("div", "flowlet-consent");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", tr("Berechtigungen freigeben", "Approve permissions"));
    box.append(el("strong", "flowlet-consent-title", `${block.icon ? block.icon + " " : ""}${plugin.name} ${plugin.version}`));
    if (plugin.publisher) box.append(el("small", "flowlet-consent-note", tr(`Aus dem Marketplace, veröffentlicht von ${plugin.publisher}`, `From the Marketplace, published by ${plugin.publisher}`)));
    if (!options.editable) {
      box.append(
        el(
          "p",
          "flowlet-consent-text",
          host.workspaceId
            ? tr("Dieses Flowlet wartet auf die Freigabe seiner Berechtigungen durch jemanden, der im Arbeitsbereich bearbeiten darf.", "This Flowlet waits for someone who may edit in the workspace to approve its permissions.")
            : tr("Dieses Flowlet wartet auf die Freigabe seiner Berechtigungen durch jemanden, der die Seite bearbeiten darf.", "This Flowlet waits for someone who may edit the page to approve its permissions."),
        ),
      );
      show(box);
      return;
    }
    const asksMore = consent.wider.length < consent.requested.length;
    box.append(
      el(
        "p",
        "flowlet-consent-text",
        asksMore
          ? tr("Die neue Version lädt, sobald du ihre weiteren Berechtigungen freigibst:", "The new version loads once you approve its additional permissions:")
          : tr("Läuft abgeschottet, nur mit den Rechten der Person, die die Seite liest. Es fragt nach:", "Runs isolated, only with the rights of the person reading the page. It asks for:"),
      ),
    );
    // No <ul>: a document's lists have a rhythm of their own.
    const list = el("div", "flowlet-consent-list");
    list.setAttribute("role", "list");
    const optional: HTMLInputElement[] = [];
    for (const grant of consent.requested) {
      const item = el("div", consent.wider.includes(grant) && asksMore ? "is-new" : undefined);
      item.setAttribute("role", "listitem");
      const blocked = isNetworkGrant(grant) && !consent.network.includes(networkOrigin(grant));
      if (OPTIONAL_GRANTS.includes(grant)) {
        const label = el("label");
        const check = el("input");
        check.type = "checkbox";
        check.value = grant;
        optional.push(check);
        label.append(check, el("span", undefined, grantLabel(grant)));
        item.append(label);
      } else {
        item.innerHTML = blocked ? ICONS.blocked : ICONS.check;
        item.append(el("span", undefined, grantLabel(grant)));
      }
      if (blocked)
        item.append(el("small", "flowlet-consent-note", tr("Von der Administration nicht freigegeben, bleibt gesperrt", "Not allowed by the administrators, stays blocked")));
      list.append(item);
    }
    box.append(list);
    const actions = el("div", "flowlet-consent-actions");
    const approve = el("button", "button primary compact", tr("Erlauben", "Allow"));
    approve.type = "button";
    approve.addEventListener("click", () => {
      approve.disabled = true;
      fetch("/api/command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "flowlet.approve", pluginId: plugin.id, hash: plugin.hash, ...host, optional: optional.filter((c) => c.checked).map((c) => c.value) }),
      })
        .then(async (response) => {
          if (!response.ok) throw new Error(serverMessage((await response.json().catch(() => ({}))).error) || tr("Freigeben fehlgeschlagen.", "Approving failed."));
          options.reload?.();
        })
        .catch((e: Error) => {
          approve.disabled = false;
          showToast({ text: e.message, tone: "error" });
        });
    });
    actions.append(approve);
    box.append(actions);
    show(box);
  };

  // ---- Bindings (the block's settings) ----
  const showBindings = () => {
    const panel = el("div", "flowlet-bindings");
    panel.setAttribute("role", "group");
    panel.setAttribute("aria-label", tr("Datenquellen verknüpfen", "Bind data sources"));
    const draft: Bindings = structuredClone(bindings);
    const fieldCache = new Map<string, Promise<{ fields: { id: string; name: string; type: string }[]; views: { id: string; name: string }[] }>>();
    const fieldsOf = (database: string) => {
      if (!fieldCache.has(database))
        fieldCache.set(
          database,
          fetch(`/api/flowlets/bindings?${hostQuery}&database=${encodeURIComponent(database)}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : { fields: [], views: [] })),
        );
      return fieldCache.get(database)!;
    };
    fetch(`/api/flowlets/bindings?${hostQuery}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { databases: [] }))
      .then(({ databases }: { databases: { id: string; title: string }[] }) => {
        for (const key of sources) {
          const source: DataSource | undefined = dataSources[key];
          if (!source) continue;
          const section = el("fieldset", "flowlet-binding");
          section.append(el("legend", undefined, source.name));
          // In a database view the view itself is the source; only which
          // property is which stays to be said.
          const fixed = options.viewSource?.source === key;
          const dbLabel = el("label", "flowlet-binding-row");
          dbLabel.append(el("span", undefined, tr("Datenbank", "Database")));
          const dbSelect = el("select");
          dbSelect.append(new Option(tr("– nicht verknüpft –", "– not bound –"), ""));
          for (const d of databases) dbSelect.append(new Option(d.title || tr("Ohne Titel", "Untitled"), d.id));
          dbSelect.value = draft[key]?.database || "";
          if (fixed && bindings[key]) {
            if (![...dbSelect.options].some((o) => o.value === bindings[key].database)) dbSelect.append(new Option("", bindings[key].database));
            dbSelect.value = bindings[key].database;
          }
          dbLabel.append(dbSelect);
          dbLabel.hidden = fixed;
          const rest = el("div");
          section.append(dbLabel, rest);
          const renderRest = async () => {
            rest.replaceChildren();
            const database = dbSelect.value;
            if (!database) {
              delete draft[key];
              return;
            }
            if (draft[key]?.database !== database) draft[key] = { database, properties: {} };
            const { fields, views } = await fieldsOf(database);
            const viewLabel = el("label", "flowlet-binding-row");
            viewLabel.append(el("span", undefined, tr("Ansicht", "View")));
            const viewSelect = el("select");
            viewSelect.append(new Option(tr("Alle Datensätze", "All records"), ""));
            for (const v of views) viewSelect.append(new Option(v.name, v.id));
            viewSelect.value = draft[key]?.view || "";
            viewSelect.addEventListener("change", () => {
              if (viewSelect.value) draft[key].view = viewSelect.value;
              else delete draft[key].view;
            });
            viewLabel.append(viewSelect);
            viewLabel.hidden = fixed;
            rest.append(viewLabel);
            for (const [prop, spec] of Object.entries(source.properties)) {
              const row = el("label", "flowlet-binding-row");
              row.append(el("span", undefined, `${spec.name}${spec.required ? " *" : ""}`));
              const select = el("select");
              select.append(new Option("–", ""));
              const fitting = fields.filter((f) => COMPATIBLE_FIELDS[spec.type].includes(f.type));
              for (const f of fitting) select.append(new Option(f.name, f.id));
              // A property of the same name is the first guess.
              select.value = draft[key].properties[prop] || guessProperties(source, fields)[prop] || "";
              if (select.value) draft[key].properties[prop] = select.value;
              select.addEventListener("change", () => {
                if (select.value) draft[key].properties[prop] = select.value;
                else delete draft[key].properties[prop];
              });
              row.append(select);
              rest.append(row);
            }
          };
          const renderSelection = () => {
            renderRest().catch((error) => console.error("Flowlet binding fields failed to load", error));
          };
          dbSelect.addEventListener("change", renderSelection);
          renderSelection();
          panel.insertBefore(section, actions);
        }
      }).catch((error) => console.error("Flowlet bindings failed to load", error));
    const actions = el("div", "flowlet-consent-actions");
    const save = el("button", "button primary compact", tr("Übernehmen", "Apply"));
    save.type = "button";
    save.addEventListener("click", () => {
      bindings = draft;
      options.onBindings?.(Object.keys(draft).length ? JSON.stringify(draft) : "");
      start();
    });
    const cancel = el("button", "button compact", tr("Abbrechen", "Cancel"));
    cancel.type = "button";
    cancel.addEventListener("click", () => start());
    actions.append(cancel, save);
    panel.append(actions);
    show(panel);
  };

  // ---- The frame ----
  const records = async (op: "query" | "update" | "create", source: string, extra: { query?: RecordQuery; recordId?: string; values?: z.infer<typeof recordValuesSchema> }) => {
    if (options.preview) {
      const result = await options.preview.records(op, source, extra, bindings[source]);
      if (op !== "query") previewChanged();
      return result;
    }
    const response = await fetch("/api/flowlets/records", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pluginId: plugin.id, ...host, version: options.pinned, source, binding: bindings[source], op, ...(op === "query" && options.viewSource?.source === source && { view: options.viewSource.state() }), ...extra }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(serverMessage(body.error) || `http-${response.status}`);
    return body;
  };
  // A preview's subscriptions hear its own changes, nobody else sends any.
  let previewChanged = () => {};
  const start = () => {
    stop();
    nonce = createNonce();
    if (!consent.approved) return showConsent();
    const grants = consent.approved;
    const post = <T extends { type: string }>(message: T) => frame?.contentWindow?.postMessage({ protocol: FLOWLET_PROTOCOL, nonce, ...message }, "*");
    const reply = (id: string, result: { ok: true; result: unknown } | { ok: false; error: string }) => post({ type: "response", id, ...result });
    const bound = options.preview ? sources : sources.filter((s) => !!bindings[s]);
    request = () => post({ type: "snapshot.request" });
    if (taker) cleanups.push(registerTaker(taker));
    frame = document.createElement("iframe");
    // Scripts only: no same origin, no forms, no pop-ups, no top navigation.
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.setAttribute("allow", "");
    frame.setAttribute("loading", "lazy");
    frame.title = `${plugin.name}: ${block.label}`;
    frame.className = cn("plugin-block-frame block w-full [border:0] [background:transparent]");
    if (!options.fill) frame.style.height = `${clampFrameHeight(plugin.size.height, plugin.size.maxHeight)}px`;
    frame.src = block.entry;
    frame.addEventListener("load", () =>
      post({
        type: "init",
        blockType: block.type,
        readOnly,
        grants,
        settings: plugin.settings,
        context: context(),
        bindings: Object.fromEntries(sources.map((s) => [s, { bound: bound.includes(s), properties: bindings[s] ? Object.keys(bindings[s].properties) : bound.includes(s) ? Object.keys(dataSources[s]?.properties || {}) : [] }])),
        data: decodeBlockData(data),
      }),
    );
    // Theme, contrast and accent follow the app.
    let pending = false;
    observer = new MutationObserver(() => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        post({ type: "context", context: context() });
      });
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    // Subscriptions: the query again when the bound database changed
    // (the workspace's live signal, modules/ui/ui/use-workspace-signals.ts).
    const subscriptions = new Map<string, { source: string; query: RecordQuery }>();
    let serial = 0;
    const refresh = (event: Event) => refetch(event instanceof CustomEvent ? z.array(z.string()).safeParse(event.detail).data ?? [] : []);
    refetch = (pages) => {
      for (const [key, sub] of subscriptions)
        if (!pages.length || pages.includes(bindings[sub.source]?.database))
          records("query", sub.source, { query: sub.query }).then(
            (result) => post({ type: "records", subscription: key, result }),
            (error) => console.error("Flowlet subscription refresh failed", error),
          );
    };
    const live =
      grants.includes("live") && !options.preview && options.pageId && options.block
        ? joinFlowletLive({ pluginId: plugin.id, pageId: options.pageId, rowId: options.rowId, block: options.block, onMessage: (message) => post({ type: "live.message", ...message }) })
        : null;
    if (live) cleanups.push(() => live.stop());
    window.addEventListener("flowplan:workspace-changed", refresh);
    cleanups.push(() => window.removeEventListener("flowplan:workspace-changed", refresh));
    previewChanged = () => refresh(new CustomEvent("changed", { detail: [] }));
    let windowStart = Date.now(),
      count = 0;
    listener = (event: MessageEvent) => {
      if (!frame || !trustedSource(event, frame.contentWindow)) return;
      const now = Date.now();
      if (now - windowStart > 1000) {
        windowStart = now;
        count = 0;
      }
      if (++count > RATE) return;
      const message = parseFlowletMessage(event.data, nonce);
      if (!message) return;
      const denied = flowletPermissionError(message, { readOnly, grants, bound });
      if (denied && "id" in message) return reply(message.id, { ok: false, error: denied });
      if (options.preview && !PREVIEW_MESSAGES.has(message.type)) {
        if ("id" in message) reply(message.id, { ok: false, error: "preview" });
        return;
      }
      const answer = (id: string, work: Promise<unknown>) =>
        work.then(
          (result) => reply(id, { ok: true, result }),
          (e: Error) => reply(id, { ok: false, error: e.message || "error" }),
        );
      switch (message.type) {
        case "ready":
          frameReady = true;
          if (asked) request?.();
          post({ type: "data", data: decodeBlockData(data) });
          return;
        case "resize":
          if (!options.fill) frame.style.height = `${clampFrameHeight(message.height, plugin.size.maxHeight)}px`;
          return;
        // Where nobody else can have the block open (the start page), the
        // message goes nowhere, and that is no error.
        case "live.send":
          return answer(message.id, live ? live.send(message.data) : Promise.resolve(null));
        case "state.get":
          return reply(message.id, { ok: true, result: decodeBlockData(data) });
        case "state.set":
        case "state.patch": {
          let text: string;
          try {
            const next = message.type === "state.set" ? message.data : applyStatePatch(decodeBlockData(data), message.ops);
            if (next === null && message.type === "state.patch") throw new Error("patch");
            text = encodeBlockData(next);
            if (options.maxData && byteLength(text) > options.maxData) throw new Error("too-large");
          } catch {
            return reply(message.id, { ok: false, error: message.type === "state.patch" ? "bad-patch" : "too-large" });
          }
          data = text;
          options.onData?.(text, blockText(message.text));
          return reply(message.id, { ok: true, result: decodeBlockData(text) });
        }
        case "context.get":
          if (options.preview) return reply(message.id, { ok: true, result: { ...context(), readOnly, blockType: block.type, ...options.preview.context() } });
          return answer(
            message.id,
            fetch(`/api/flowlets/context?plugin=${encodeURIComponent(plugin.id)}&${hostQuery}${options.pinned ? `&version=${options.pinned}` : ""}`, { cache: "no-store" })
              .then((r) => (r.ok ? r.json() : {}))
              .then((server) => ({ ...context(), readOnly, blockType: block.type, ...server })),
          );
        case "records.query":
          return answer(message.id, records("query", message.source, { query: message.query }));
        case "records.subscribe": {
          const key = `s${++serial}`;
          if (subscriptions.size >= 10) return reply(message.id, { ok: false, error: "too-many-subscriptions" });
          subscriptions.set(key, { source: message.source, query: message.query });
          return answer(
            message.id,
            records("query", message.source, { query: message.query }).then((result) => ({ subscription: key, result })),
          );
        }
        case "records.unsubscribe":
          subscriptions.delete(message.subscription);
          return reply(message.id, { ok: true, result: null });
        case "records.update":
          return answer(message.id, records("update", message.source, { recordId: message.recordId, values: message.values }));
        case "records.create":
          return answer(message.id, records("create", message.source, { values: message.values }));
        case "event.emit": {
          events = events.filter((at) => at > now - 60_000);
          if (events.length >= EVENTS_PER_MINUTE) return reply(message.id, { ok: false, error: "rate-limited" });
          events.push(now);
          return answer(
            message.id,
            fetch("/api/flowlets/events", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ pluginId: plugin.id, ...host, version: options.pinned, event: message.event, values: message.values }),
            }).then(async (response) => {
              if (!response.ok) throw new Error(serverMessage((await response.json().catch(() => ({}))).error) || `http-${response.status}`);
              return true;
            }),
          );
        }
        case "page.open": {
          if (options.preview) {
            options.preview.opened();
            return reply(message.id, { ok: true, result: null });
          }
          const target = message.pageId ? `page=${message.pageId}` : `page=${bindings[message.source!].database}&row=${message.recordId}`;
          window.location.hash = target;
          return reply(message.id, { ok: true, result: null });
        }
        // Only as the answer to a request, never by itself.
        case "snapshot.set": {
          if (!asked) return reply(message.id, { ok: false, error: "not-requested" });
          const snapshot = message.snapshot === null ? null : parseFlowletSnapshot(message.snapshot);
          asked.resolve(snapshot);
          return reply(message.id, message.snapshot === null || snapshot ? { ok: true, result: null } : { ok: false, error: "bad-snapshot" });
        }
        case "url.open": {
          const url = openableUrl(message.url);
          if (!url) return reply(message.id, { ok: false, error: "bad-url" });
          // Never without the reader's word: the address is shown in full.
          return answer(
            message.id,
            confirmAsk(tr(`${plugin.name} möchte diese Adresse öffnen:\n${url}`, `${plugin.name} wants to open this address:\n${url}`), tr("Öffnen", "Open")).then((yes) => {
              if (yes) window.open(url, "_blank", "noopener,noreferrer");
              return yes;
            }),
          );
        }
        case "toast":
          showToast({ text: `${plugin.name}: ${message.text}`, tone: message.tone });
          return reply(message.id, { ok: true, result: null });
      }
    };
    window.addEventListener("message", listener);
    const wrapper = el("div", cn("plugin-block-body bg-background", framed && "border border-border rounded-md overflow-hidden"));
    if (options.notice) wrapper.append(el("p", "flowlet-notice", options.notice));
    wrapper.append(frame);
    if (options.editable && !options.preview && sources.some((s) => !bindings[s] || unmapped(s))) {
      const hint = el("div", "flowlet-unbound");
      hint.append(el("span", undefined, sources.some((s) => !bindings[s]) ? tr("Noch nicht mit einer Datenbank verknüpft.", "Not bound to a database yet.") : tr("Dem Flowlet fehlen noch Eigenschaften dieser Datenbank.", "The Flowlet still needs properties of this database.")));
      const bind = el("button", "button compact", tr("Verknüpfen", "Bind"));
      bind.type = "button";
      bind.addEventListener("click", () => showBindings());
      hint.append(bind);
      wrapper.prepend(hint);
    }
    const footer = options.onMenu ? null : caption();
    if (footer) wrapper.append(footer);
    show(wrapper);
    options.onMenu?.(menuState());
  };
  const stop = () => {
    if (listener) window.removeEventListener("message", listener);
    listener = null;
    observer?.disconnect();
    observer = null;
    cleanups.splice(0).forEach((fn) => fn());
    refetch = () => {};
    frame = null;
    frameReady = false;
    request = null;
    asked?.reject(new Error("stopped"));
  };
  if (options.fill) element.classList.add("flowlet-fill");
  if (options.onMenu) element.classList.add("flowlet-bare");
  fillPrint();
  start();
  return {
    update(next: string) {
      if (next === data) return;
      data = next;
      frame?.contentWindow?.postMessage({ protocol: FLOWLET_PROTOCOL, nonce, type: "data", data: decodeBlockData(next) }, "*");
    },
    // The reader searches or filters the view differently now.
    refresh() {
      const source = options.viewSource?.source;
      if (source && bindings[source]) refetch([bindings[source].database]);
    },
    destroy() {
      gone = true;
      options.onMenu?.(null);
      stop();
      element.replaceChildren();
    },
  };
}
