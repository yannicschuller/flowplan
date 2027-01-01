// A Flowlet's block (#1318, lib/flowlets.ts): its active version in a
// sandboxed frame – scripts only, never the same origin – loaded from
// /ext/… with the policy the server sends along. Before it loads, the
// grants the version asks for need an approval (stored per version); a
// version asking for more waits for a new one. The frame talks protocol
// "flowplan-plugin/2" (lib/flowlet-protocol.ts): every message is checked
// for its source (this frame's window, opaque origin "null"), its shape,
// the nonce and the grants; records go to the server with the block's
// bindings, which checks the grants and the reader's rights again.
//
// The same frame runs on the start page (#1496, components/home/widgets.tsx):
// its host is then the workspace (`workspaceId`) instead of a page – no
// page title for page.read, approval by an editor of the workspace – and
// its state is capped at `maxData` bytes, as it lives in the layout.
//
// Dashboard tiles, database views and whiteboard elements mount it through
// components/flowlet-host.tsx: `surface` names the place to the frame,
// `fill` lets the frame take the element's size, `viewSource` binds the
// first data source to the view it stands in, `block` is the block's own id
// for live messages (components/flowlet-live.ts).
import { tr, PAGE_LOCALE } from "@/lib/locale-tag";
import { serverMessage } from "@/lib/server-message";
import { blockText, byteLength, clampFrameHeight, createNonce, decodeBlockData, encodeBlockData, trustedSource } from "@/lib/plugin-protocol";
import { applyStatePatch, flowletPermissionError, openableUrl, parseFlowletMessage } from "@/lib/flowlet-protocol";
import { COMPATIBLE_FIELDS, FLOWLET_PROTOCOL, OPTIONAL_GRANTS, decodeBindings, isNetworkGrant, networkOrigin, type Bindings, type DataSource, type FlowletSurface, type RecordQuery } from "@/lib/flowlet-manifest";
import { FLOWLET_TOKENS } from "@/lib/flowlet-sdk";
import { guessProperties } from "@/lib/flowlet-fields";
import { joinFlowletLive } from "./flowlet-live";
import { parseFlowletSnapshot, type FlowletSnapshot } from "@/lib/flowlet-snapshot";
import { figureOf, openSnapshotDialog, registerTaker, storedSnapshots, type SnapshotTaker } from "./flowlet-snapshots";
import { showToast } from "./toast";
import { confirmAsk } from "./confirm-dialog";
import { openFlowletEditor } from "./flowlet-editor-open";
import { openRecordOver } from "./record-over";
import type { PluginInfo } from "./plugin-block";

// In a record a frame starts low, until it says how high it is.
const RECORD_HEIGHT = 80;

// What the caption under the frame offers, for a host that shows it in its
// own heading instead (components/flowlet-menu.tsx).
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
  // (lib/block-ids.ts): for its still picture (lib/flowlet-snapshots.ts).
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
  // view itself; `state` is what the reader searches and filters by. In a
  // record (surface "record") it holds that record alone.
  viewSource?: { source: string; state: () => Record<string, unknown>; recordId?: string };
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
  // The editor's preview of a draft (components/flowlet-preview.ts).
  preview?: FlowletPreview;
};
// Answers a draft's requests instead of the server: records from samples or
// a database the author bound, and the reader and page as an example.
export type FlowletPreview = {
  records: (op: "query" | "update" | "create", source: string, extra: { query?: RecordQuery; recordId?: string; values?: unknown }, binding: Bindings[string] | undefined) => Promise<unknown>;
  context: () => Record<string, unknown>;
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
      return t("Einträge der verknüpften Datenbanken lesen", "Read records of the bound databases");
    case "records.subscribe":
      return t("Änderungen dieser Einträge verfolgen", "Follow changes of these records");
    case "records.update":
      return t("Einträge ändern", "Change records");
    case "records.create":
      return t("Einträge erstellen", "Create records");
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
  // elements have none (lib/flowlet-snapshots.ts).
  const blockId = () => options.blockId?.() || "";
  // Printed instead of the frame (app/flowlet-snapshots.css).
  const print = options.pageId && surface === "page" ? el("div", "flowlet-print") : null;
  let gone = false;
  const fillPrint = () => {
    if (!print) return;
    print.innerHTML = figureOf(options.label || block.label, null);
    void storedSnapshots(options.pageId!, options.rowId).then((list) => {
      const mine = list.find((s) => s.blockId === blockId() && s.pluginId === plugin.id && s.blockType === block.type);
      // Built on the server from the checked tree, every text escaped.
      if (mine && !gone) print.innerHTML = mine.html;
    });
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

  const sourcesAction = () =>
    options.editable && sources.length && consent.approved ? { id: "sources" as const, label: tr("Datenquellen", "Data sources"), run: () => showBindings() } : null;
  const editAction = () =>
    options.editable && !options.preview && plugin.canEdit ? { id: "edit" as const, label: tr("Bearbeiten", "Edit"), run: () => openFlowletEditor({ pluginId: plugin.id }) } : null;
  const actionButton = (action: FlowletMenuState["actions"][number]) => {
    const button = el("button", "flowlet-bind-button", action.label);
    button.type = "button";
    button.addEventListener("click", () => action.run());
    return button;
  };
  const menuState = (): FlowletMenuState => ({
    name: `${block.icon ? block.icon + " " : ""}${block.label === plugin.name ? block.label : `${block.label} · ${plugin.name}`}`,
    actions: [sourcesAction(), editAction()].filter((action) => action !== null),
  });
  const caption = () => {
    const row = el("div", "plugin-block-caption flowlet-caption");
    row.append(el("span", undefined, menuState().name));
    const gear = sourcesAction();
    if (gear) row.append(actionButton(gear));
    if (taker) {
      const still = el("button", "flowlet-bind-button", tr("Standbild aktualisieren", "Refresh still picture"));
      still.type = "button";
      still.title = tr("Was veröffentlichte Seiten, Exporte und Ausdrucke statt des Blocks zeigen", "What published pages, exports and printouts show in place of the block");
      still.addEventListener("click", () => {
        void openSnapshotDialog([taker]);
      });
      row.append(still);
    }
    if (options.preview || !options.editable) return row;
    if (options.onVersion) {
      const pick = el("button", "flowlet-bind-button", options.pinned ? tr(`Version ${plugin.version} (angeheftet)`, `Version ${plugin.version} (pinned)`) : tr("Version", "Version"));
      pick.type = "button";
      pick.addEventListener("click", () => showVersions());
      row.append(pick);
    }
    const edit = editAction();
    if (edit) row.append(actionButton(edit));
    return row;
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
    const hint = el("p", "flowlet-consent-text", tr("Eine angeheftete Version bleibt, auch wenn eine neue aktiviert wird. Zur Wahl stehen Versionen, deren Berechtigungen schon freigegeben wurden.", "A pinned version stays when a new one is activated. You can choose versions whose permissions were approved already."));
    const actions = el("div", "flowlet-consent-actions");
    const save = el("button", "button primary", tr("Übernehmen", "Apply"));
    save.type = "button";
    save.addEventListener("click", () => options.onVersion?.(select.value));
    // Until the versions are there: a choice made before would be lost, and
    // a pinned block would seem to follow the active version.
    select.disabled = save.disabled = true;
    const cancel = el("button", "button", tr("Abbrechen", "Cancel"));
    cancel.type = "button";
    cancel.addEventListener("click", () => start());
    actions.append(cancel, save);
    panel.append(row, hint, actions);
    void fetch(`/api/flowlets/versions?plugin=${encodeURIComponent(plugin.id)}`, { cache: "no-store" })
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
    if (!options.editable || plugin.canApprove === false) {
      box.append(
        el(
          "p",
          "flowlet-consent-text",
          host.workspaceId
            ? tr("Dieses Flowlet wartet auf die Freigabe seiner Berechtigungen durch jemanden, der im Arbeitsbereich bearbeiten darf.", "This Flowlet waits for someone who may edit in the workspace to approve its permissions.")
            : tr("Dieses Flowlet wartet auf die Freigabe seiner Berechtigungen durch ein Mitglied des Arbeitsbereichs, das die Seite bearbeiten darf.", "This Flowlet waits for a member of the workspace who may edit the page to approve its permissions."),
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
          ? tr("Die neue Version fragt nach weiteren Berechtigungen. Sie lädt erst, wenn du sie freigibst:", "The new version asks for more permissions. It loads once you approve them:")
          : tr("Dieses Flowlet läuft abgeschottet und fragt nach diesen Berechtigungen – immer nur mit den Rechten der Person, die die Seite liest:", "This Flowlet runs isolated and asks for these permissions – always only with the rights of the person reading the page:"),
      ),
    );
    const list = el("ul", "flowlet-consent-list");
    const optional: HTMLInputElement[] = [];
    for (const grant of consent.requested) {
      const item = el("li", consent.wider.includes(grant) && asksMore ? "is-new" : undefined);
      if (OPTIONAL_GRANTS.includes(grant)) {
        const label = el("label");
        const check = el("input");
        check.type = "checkbox";
        check.value = grant;
        optional.push(check);
        label.append(check, document.createTextNode(" " + grantLabel(grant)));
        item.append(label);
      } else item.textContent = grantLabel(grant);
      if (isNetworkGrant(grant) && !consent.network.includes(networkOrigin(grant)))
        item.append(el("small", "flowlet-consent-note", " " + tr("(von der Administration nicht freigegeben – bleibt gesperrt)", "(not allowed by the administrators – stays blocked)")));
      list.append(item);
    }
    box.append(list);
    const actions = el("div", "flowlet-consent-actions");
    const approve = el("button", "button primary", tr("Erlauben", "Allow"));
    approve.type = "button";
    approve.addEventListener("click", () => {
      approve.disabled = true;
      void fetch("/api/command", {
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
    void fetch(`/api/flowlets/bindings?${hostQuery}`, { cache: "no-store" })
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
            viewLabel.append(el("span", undefined, tr("Ansicht (Filter und Sortierung)", "View (filter and sort)")));
            const viewSelect = el("select");
            viewSelect.append(new Option(tr("Alle Einträge", "All records"), ""));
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
          dbSelect.addEventListener("change", () => void renderRest());
          void renderRest();
          panel.insertBefore(section, actions);
        }
      });
    const actions = el("div", "flowlet-consent-actions");
    const save = el("button", "button primary", tr("Übernehmen", "Apply"));
    save.type = "button";
    save.addEventListener("click", () => {
      bindings = draft;
      options.onBindings?.(Object.keys(draft).length ? JSON.stringify(draft) : "");
      start();
    });
    const cancel = el("button", "button", tr("Abbrechen", "Cancel"));
    cancel.type = "button";
    cancel.addEventListener("click", () => start());
    actions.append(cancel, save);
    panel.append(actions);
    show(panel);
  };

  // ---- The frame ----
  const records = async (op: "query" | "update" | "create", source: string, extra: { query?: RecordQuery; recordId?: string; values?: unknown }) => {
    if (options.preview) {
      const result = await options.preview.records(op, source, extra, bindings[source]);
      if (op !== "query") previewChanged();
      return result;
    }
    const response = await fetch("/api/flowlets/records", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pluginId: plugin.id, ...host, version: options.pinned, source, binding: bindings[source], op, ...(op === "query" && options.viewSource?.source === source ? (options.viewSource.recordId ? { recordId: options.viewSource.recordId } : { view: options.viewSource.state() }) : {}), ...extra }),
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
    const post = (message: Record<string, unknown>) => frame?.contentWindow?.postMessage({ protocol: FLOWLET_PROTOCOL, nonce, ...message }, "*");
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
    frame.className = "plugin-block-frame";
    if (!options.fill) frame.style.height = `${clampFrameHeight(surface === "record" ? Math.min(plugin.size.height, RECORD_HEIGHT) : plugin.size.height, plugin.size.maxHeight)}px`;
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
    // (the workspace's live signal, components/use-workspace-signals.ts).
    const subscriptions = new Map<string, { source: string; query: RecordQuery }>();
    let serial = 0;
    const refresh = (event: Event) => refetch((event as CustomEvent<string[]>).detail || []);
    refetch = (pages) => {
      for (const [key, sub] of subscriptions)
        if (!pages.length || pages.includes(bindings[sub.source]?.database))
          void records("query", sub.source, { query: sub.query }).then(
            (result) => post({ type: "records", subscription: key, result }),
            () => {},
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
        void work.then(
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
          // The view's settings: shown in the record, changed in the view.
          if (surface === "record") return reply(message.id, { ok: false, error: "read-only" });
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
          // A record shows over the page the Flowlet is on (#2075).
          if (!message.pageId && openRecordOver({ pageId: bindings[message.source!].database, rowId: message.recordId! })) return reply(message.id, { ok: true, result: null });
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
    const wrapper = el("div", "plugin-block-body");
    if (options.notice) wrapper.append(el("p", "flowlet-notice", options.notice));
    wrapper.append(frame);
    if (options.editable && !options.preview && sources.some((s) => !bindings[s] || unmapped(s))) {
      const hint = el("div", "flowlet-unbound");
      hint.append(el("span", undefined, sources.some((s) => !bindings[s]) ? tr("Noch nicht mit einer Datenbank verknüpft.", "Not bound to a database yet.") : tr("Dem Flowlet fehlen noch Eigenschaften dieser Datenbank.", "The Flowlet still needs properties of this database.")));
      const bind = el("button", "button", tr("Verknüpfen", "Bind"));
      bind.type = "button";
      bind.addEventListener("click", () => showBindings());
      hint.append(bind);
      wrapper.prepend(hint);
    }
    if (!options.onMenu) wrapper.append(caption());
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
