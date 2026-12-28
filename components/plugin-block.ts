// A block of a block extension (lib/plugins.ts): the plugin's page in a
// sandboxed frame – scripts only, never the same origin, so it cannot read
// cookies, storage or the page around it. Everything it may do goes through
// the postMessage protocol of lib/plugin-protocol.ts: each message is
// checked for its source (this frame's window, opaque origin "null"), its
// shape and the nonce handed over at start; writing needs edit rights and
// the "write:block" permission, database queries a granted database and a
// signed-in reader (never on published pages).
import { newBlockId, validBlockId } from "@/lib/block-ids";
import { PluginBlock } from "@/lib/plugin-node";
import { mountFlowlet } from "./flowlet-block";
import { FLOWLETS_CHANGED } from "./flowlet-editor-open";
import type { DataSource, FlowletSurface } from "@/lib/flowlet-manifest";
import type { ConsentState } from "@/lib/flowlets";
import { onEditableChange } from "./editor-editable";
import { tr, PAGE_LOCALE } from "@/lib/locale-tag";
import { serverMessage } from "@/lib/server-message";
import {
  PROTOCOL,
  blockText,
  clampFrameHeight,
  createNonce,
  decodeBlockData,
  encodeBlockData,
  parsePluginMessage,
  permissionError,
  pluginContext,
  trustedSource,
  type HostMessage,
} from "@/lib/plugin-protocol";

export type PluginInfo = {
  id: string;
  name: string;
  version: string;
  blocks: { type: string; label: string; icon: string; description: string; entry: string; dataSources?: string[]; surfaces?: string[] }[];
  permissions: string[];
  size: { height: number; maxHeight: number };
  settings: Record<string, unknown>;
  // Flowlets (#1318, components/flowlet-block.ts): hosted bundles.
  kind?: "url" | "bundle";
  hash?: string;
  dataSources?: Record<string, DataSource>;
  consent?: ConsentState;
  // Whether the reader may open it in the editor (lib/flowlet-drafts.ts).
  canEdit?: boolean;
  // False for guests: a Flowlet's permissions are approved by members.
  canApprove?: boolean;
  // Who published it in the Marketplace (null: uploaded here).
  publisher?: string | null;
};

// Whether a block may be chosen for a place (#1318, `surfaces` of a
// Flowlet's block). One that says nothing is for pages and the start page.
export const fitsSurface = (block: PluginInfo["blocks"][number], surface: FlowletSurface) => (block.surfaces || ["page", "home"]).includes(surface);
// The Flowlet blocks a page may choose from for a place.
export async function surfaceBlocks(pageId: string, surface: FlowletSurface) {
  return (await pagePlugins(pageId)).flatMap((plugin) => (plugin.kind === "bundle" ? plugin.blocks.filter((block) => fitsSurface(block, surface)).map((block) => ({ plugin, block })) : []));
}

// The plugins of a page's workspace, fetched once per page for a minute.
const pageCache = new Map<string, { at: number; list: Promise<PluginInfo[]> }>();
export function forgetPagePlugins(pageId: string) {
  pageCache.delete(pageId);
}
export function pagePlugins(pageId: string): Promise<PluginInfo[]> {
  const cached = pageCache.get(pageId);
  if (cached && Date.now() - cached.at < 60_000) return cached.list;
  const list = fetch(`/api/plugins?page=${encodeURIComponent(pageId)}`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : { plugins: [] }))
    .then((data: { plugins?: PluginInfo[] }) => data.plugins || [])
    .catch(() => [] as PluginInfo[]);
  pageCache.set(pageId, { at: Date.now(), list });
  return list;
}
// The Flowlets a start page may show (#1496, lib/plugins.ts pluginsForHome),
// fetched once per workspace for a minute.
const homeCache = new Map<string, { at: number; list: Promise<PluginInfo[]> }>();
export function forgetHomePlugins(workspaceId: string) {
  homeCache.delete(workspaceId);
}
export function homePlugins(workspaceId: string): Promise<PluginInfo[]> {
  const cached = homeCache.get(workspaceId);
  if (cached && Date.now() - cached.at < 60_000) return cached.list;
  const list = fetch(`/api/plugins?home=${encodeURIComponent(workspaceId)}`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : { plugins: [] }))
    .then((data: { plugins?: PluginInfo[] }) => data.plugins || [])
    .catch(() => [] as PluginInfo[]);
  homeCache.set(workspaceId, { at: Date.now(), list });
  return list;
}
// The version a block is pinned to (lib/plugins.ts pinnedFlowlet); null when
// it is gone or nobody approved it: the block then shows the active one.
async function pinnedPlugin(active: PluginInfo, version: string, pageId: string, blockType: string): Promise<PluginInfo | null> {
  if (active.hash === version) return active;
  try {
    const params = new URLSearchParams({ plugin: active.id, version, page: pageId });
    const response = await fetch(`/api/flowlets/pinned?${params}`, { cache: "no-store" });
    const pinned = response.ok ? ((await response.json()) as { plugin: PluginInfo | null }).plugin : null;
    return pinned?.blocks.some((b) => b.type === blockType) ? { ...pinned, canEdit: active.canEdit } : null;
  } catch {
    return null;
  }
}
async function sharedPlugin(token: string, pluginId: string): Promise<PluginInfo | null> {
  try {
    const response = await fetch(`/api/share/${encodeURIComponent(token)}/plugins/${encodeURIComponent(pluginId)}`, { cache: "no-store" });
    return response.ok ? ((await response.json()) as PluginInfo) : null;
  } catch {
    return null;
  }
}

type MountOptions = {
  pluginId: string;
  blockType: string;
  label: string;
  data: string;
  // A Flowlet's bindings (JSON, lib/flowlet-manifest.ts).
  bindings?: string;
  onBindings?: (bindings: string) => void;
  // The version a Flowlet's block is pinned to (SHA-256), empty: the active.
  version?: string;
  onVersion?: (version: string) => void;
  // Editors in an editable document; everyone else reads.
  editable: boolean;
  // In the app: the page the block is on. On published pages: the link token.
  pageId?: string;
  // The record whose document it is, and the block's id there (`assign`: a
  // new one for a block of written or imported content without).
  rowId?: string;
  blockId?: (assign?: boolean) => string;
  shareToken?: string;
  title?: () => string;
  selection?: () => string;
  onData?: (data: string, text: string) => void;
  // The block's id in its document (a Flowlet's live messages, #1318).
  block?: () => string | null | undefined;
};

// A host message without its envelope (protocol and nonce are added).
type Outgoing = HostMessage extends infer M ? (M extends HostMessage ? Omit<M, "protocol" | "nonce"> : never) : never;
// At most this many messages per second from one frame; more are dropped.
const RATE = 60;

export function mountPluginBlock(element: HTMLElement, options: MountOptions) {
  let data = options.data || "null";
  let destroyed = false;
  let frame: HTMLIFrameElement | null = null;
  let listener: ((event: MessageEvent) => void) | null = null;
  // A Flowlet's own handle (components/flowlet-block.ts).
  let flowlet: ReturnType<typeof mountFlowlet> | null = null;
  let unlisten = () => {};
  // A fresh nonce per frame; the plugin learns it from "init".
  const nonce = createNonce();
  element.classList.add("plugin-block");
  element.replaceChildren();
  const note = (text: string) => {
    const box = document.createElement("div");
    box.className = "plugin-block-note";
    const name = document.createElement("strong");
    name.textContent = options.label || tr("Erweiterung", "Extension");
    const reason = document.createElement("span");
    reason.textContent = text;
    box.append(name, reason);
    element.replaceChildren(box);
  };
  note(tr("Wird geladen …", "Loading …"));

  void (async () => {
    const plugin = options.shareToken
      ? await sharedPlugin(options.shareToken, options.pluginId)
      : options.pageId
        ? (await pagePlugins(options.pageId)).find((p) => p.id === options.pluginId) || null
        : null;
    if (destroyed) return;
    const block = plugin?.blocks.find((b) => b.type === options.blockType);
    // A pinned version may still have a block the active one dropped.
    if (!plugin || (!block && !(plugin.kind === "bundle" && options.version))) {
      note(
        options.shareToken
          ? tr("Diese Erweiterung wird auf veröffentlichten Seiten nicht gezeigt.", "This extension is not shown on published pages.")
          : tr("Diese Erweiterung ist nicht verfügbar.", "This extension is not available."),
      );
      return;
    }
    if (plugin.kind === "bundle") {
      let round = 0;
      const start = async (active: PluginInfo) => {
        const mine = ++round;
        const pinned = options.version && options.pageId ? await pinnedPlugin(active, options.version, options.pageId, options.blockType) : null;
        if (destroyed || mine !== round) return;
        flowlet?.destroy();
        if (!pinned && !active.blocks.some((b) => b.type === options.blockType)) {
          flowlet = null;
          return note(tr("Diese Erweiterung ist nicht verfügbar.", "This extension is not available."));
        }
        flowlet = mountFlowlet(element, {
          ...options,
          plugin: pinned || active,
          pinned: pinned ? options.version : undefined,
          notice: options.version && !pinned ? tr("Die angeheftete Version gibt es nicht mehr oder sie ist nicht freigegeben. Hier läuft die aktive Version.", "The pinned version is gone or not approved. The active version runs here.") : undefined,
          data,
          bindings: options.bindings || "",
          reload: remount,
          onBindings: (b) => ((options.bindings = b), options.onBindings?.(b)),
        });
      };
      const remount = () => {
        if (!options.pageId) return;
        forgetPagePlugins(options.pageId);
        void pagePlugins(options.pageId).then((list) => {
          const next = list.find((p) => p.id === plugin.id);
          if (!destroyed && next) void start(next);
        });
      };
      // Published or activated in this tab (components/flowlet-editor.tsx).
      window.addEventListener(FLOWLETS_CHANGED, remount);
      unlisten = () => window.removeEventListener(FLOWLETS_CHANGED, remount);
      await start(plugin);
      return;
    }
    if (!block) return;
    const readOnly = !options.editable;
    const isPublic = !!options.shareToken;
    const post = (message: Outgoing) =>
      frame?.contentWindow?.postMessage({ protocol: PROTOCOL, nonce, ...message }, "*");
    const reply = (id: string, result: { ok: true; result: unknown } | { ok: false; error: string }) =>
      post({ type: "response", id, ...result });
    frame = document.createElement("iframe");
    // Scripts only: no same origin, no forms, no pop-ups, no top navigation.
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.setAttribute("allow", "");
    frame.setAttribute("loading", "lazy");
    frame.title = `${plugin.name}: ${block.label}`;
    frame.className = "plugin-block-frame";
    frame.style.height = `${clampFrameHeight(plugin.size.height, plugin.size.maxHeight)}px`;
    frame.src = block.entry;
    frame.addEventListener("load", () =>
      post({ type: "init", blockType: block.type, readOnly, permissions: plugin.permissions, settings: plugin.settings }),
    );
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
      const message = parsePluginMessage(event.data, nonce);
      if (!message) return;
      const denied = permissionError(message, { readOnly, public: isPublic, permissions: plugin.permissions });
      if (denied && "id" in message) return reply(message.id, { ok: false, error: denied });
      switch (message.type) {
        case "ready":
          post({ type: "data", data: decodeBlockData(data) });
          return;
        case "resize":
          frame.style.height = `${clampFrameHeight(message.height, plugin.size.maxHeight)}px`;
          return;
        case "getData":
          return reply(message.id, { ok: true, result: decodeBlockData(data) });
        case "setData": {
          let text: string;
          try {
            text = encodeBlockData(message.data);
          } catch {
            return reply(message.id, { ok: false, error: "too-large" });
          }
          data = text;
          options.onData?.(text, blockText(message.text));
          return reply(message.id, { ok: true, result: null });
        }
        case "getContext":
          return reply(message.id, {
            ok: true,
            result: pluginContext(
              {
                title: options.title?.() || "",
                theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
                locale: PAGE_LOCALE,
                selection: options.selection?.(),
                readOnly,
                blockType: block.type,
              },
              plugin.permissions,
            ),
          });
        case "query": {
          const params = new URLSearchParams({ page: options.pageId || "", database: message.databaseId });
          if (message.limit) params.set("limit", String(message.limit));
          void fetch(`/api/plugins/${encodeURIComponent(plugin.id)}/query?${params}`, { cache: "no-store" })
            .then(async (response) => {
              const body = await response.json().catch(() => ({}));
              reply(message.id, response.ok ? { ok: true, result: body } : { ok: false, error: serverMessage(body.error) || `http-${response.status}` });
            })
            .catch(() => reply(message.id, { ok: false, error: "network" }));
          return;
        }
      }
    };
    window.addEventListener("message", listener);
    const wrapper = document.createElement("div");
    wrapper.className = "plugin-block-body";
    const caption = document.createElement("div");
    caption.className = "plugin-block-caption";
    caption.textContent = `${block.icon ? block.icon + " " : ""}${block.label} · ${plugin.name}`;
    wrapper.append(frame, caption);
    element.replaceChildren(wrapper);
  })();

  return {
    // Data changed elsewhere (another editor, undo): the frame hears it.
    update(next: string) {
      if (next === data) return;
      data = next;
      if (flowlet) return flowlet.update(next);
      frame?.contentWindow?.postMessage({ protocol: PROTOCOL, nonce, type: "data", data: decodeBlockData(next) }, "*");
    },
    destroy() {
      destroyed = true;
      unlisten();
      flowlet?.destroy();
      if (listener) window.removeEventListener("message", listener);
      element.replaceChildren();
    },
  };
}

// The editor's node view: changes from the frame become attribute updates.
export const PluginBlockView = PluginBlock.extend<{ pageId: string; rowId?: string; title: () => string }>({
  addOptions() {
    return { pageId: "", title: () => "" };
  },
  addNodeView() {
    const { pageId, rowId, title } = this.options;
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement("div");
      dom.contentEditable = "false";
      dom.dataset.plugin = node.attrs.pluginId;
      const mount = () =>
        mountPluginBlock(dom, {
          pluginId: current.attrs.pluginId,
          blockType: current.attrs.blockType,
          label: current.attrs.label,
          data: current.attrs.data,
          bindings: current.attrs.bindings,
          version: current.attrs.version,
          editable: editor.isEditable,
          pageId,
          rowId,
          blockId: (assign) => {
            const own = validBlockId(current.attrs.blockId);
            if (own || !assign) return own || "";
            const pos = typeof getPos === "function" ? getPos() : undefined;
            if (typeof pos !== "number" || !editor.isEditable || editor.state.doc.nodeAt(pos)?.type.name !== "pluginBlock") return "";
            const id = newBlockId();
            editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "blockId", id).setMeta("addToHistory", false));
            return id;
          },
          title,
          block: () => current.attrs.blockId,
          selection: () => {
            const { from, to } = editor.state.selection;
            return editor.state.doc.textBetween(from, to, " ").slice(0, 5000);
          },
          onData: (data, text) => {
            const pos = typeof getPos === "function" ? getPos() : undefined;
            if (typeof pos !== "number" || !editor.isEditable) return;
            const at = editor.state.doc.nodeAt(pos);
            if (at?.type.name !== "pluginBlock") return;
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, data, text }));
          },
          onBindings: (bindings) => {
            const pos = typeof getPos === "function" ? getPos() : undefined;
            if (typeof pos !== "number" || !editor.isEditable) return;
            const at = editor.state.doc.nodeAt(pos);
            if (at?.type.name !== "pluginBlock") return;
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, bindings }));
          },
          onVersion: (version) => {
            const pos = typeof getPos === "function" ? getPos() : undefined;
            if (typeof pos !== "number" || !editor.isEditable) return;
            const at = editor.state.doc.nodeAt(pos);
            if (at?.type.name !== "pluginBlock") return;
            // The same choice again: no change to the document, the block starts again.
            if (at.attrs.version === version) {
              handle.destroy();
              handle = mount();
            } else editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, version }));
          },
        });
      let handle = mount();
      // Reading mode on or off: the block starts again, read-only or not (issue #67).
      const unsubscribe = onEditableChange(editor, () => {
        handle.destroy();
        handle = mount();
      });
      return {
        dom,
        update(next) {
          if (next.type !== current.type || next.attrs.pluginId !== current.attrs.pluginId || next.attrs.blockType !== current.attrs.blockType)
            return false;
          if (next.attrs.data !== current.attrs.data) handle.update(next.attrs.data);
          // Bindings changed elsewhere (another editor, undo): the block starts again.
          const rebind = next.attrs.bindings !== current.attrs.bindings || next.attrs.version !== current.attrs.version;
          current = next;
          if (rebind) {
            handle.destroy();
            handle = mount();
          }
          return true;
        },
        destroy: () => {
          unsubscribe();
          handle.destroy();
        },
        ignoreMutation: () => true,
        stopEvent: (event) => !(event.type === "dragstart" && (event.target as HTMLElement)?.dataset?.dragHandle !== undefined),
      };
    };
  },
});
