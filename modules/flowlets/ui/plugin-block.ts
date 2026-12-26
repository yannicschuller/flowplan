// A block of a block extension (modules/marketplace/plugins.ts): the plugin's page in a
// sandboxed frame – scripts only, never the same origin, so it cannot read
// cookies, storage or the page around it. Everything it may do goes through
// the postMessage protocol of modules/shared/plugin-protocol.ts: each message is
// checked for its source (this frame's window, opaque origin "null"), its
// shape and the nonce handed over at start; writing needs edit rights and
// the "write:block" permission, database queries a granted database and a
// signed-in reader (never on published pages).
import { z } from "zod";
import { newBlockId, validBlockId } from "@/modules/document-model/block-ids";
import { PluginBlock } from "@/modules/document-model/plugin-node";
import { onEditableChange, nodeViewStopsEvent } from "@/modules/editor-kit/ui/editor-editable";
import { cn } from "@/modules/ui/cn";
import { mountFlowlet } from "@/modules/flowlets/ui/flowlet-block";
import { FLOWLETS_CHANGED } from "@/modules/ui/ui/flowlet-editor-open";
import { pluginInfo, type PluginInfo } from "@/modules/shared/plugin-info";
import type { FlowletSurface } from "@/modules/shared/flowlet-manifest";
import { tr, PAGE_LOCALE } from "@/modules/i18n/locale-tag";
import { checkEditorResponse, editorFailure } from "@/modules/editor-kit/ui/editor-refusal";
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
} from "@/modules/shared/plugin-protocol";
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
  const list: Promise<PluginInfo[]> = fetch(`/api/plugins?page=${encodeURIComponent(pageId)}`, { cache: "no-store" })
    .then(async (response) => {
      await checkEditorResponse(response);
      const data: { plugins?: PluginInfo[] } = await response.json();
      return z.array(pluginInfo).parse(data.plugins);
    })
    .catch(() => {
      if (pageCache.get(pageId)?.list === list) pageCache.delete(pageId);
      return [];
    });
  pageCache.set(pageId, { at: Date.now(), list });
  return list;
}
// The Flowlets a start page may show (#1496, modules/marketplace/plugins.ts pluginsForHome),
// fetched once per workspace for a minute.
const homeCache = new Map<string, { at: number; list: Promise<PluginInfo[]> }>();
export function forgetHomePlugins(workspaceId: string) {
  homeCache.delete(workspaceId);
}
export function homePlugins(workspaceId: string): Promise<PluginInfo[]> {
  const cached = homeCache.get(workspaceId);
  if (cached && Date.now() - cached.at < 60_000) return cached.list;
  const list: Promise<PluginInfo[]> = fetch(`/api/plugins?home=${encodeURIComponent(workspaceId)}`, { cache: "no-store" })
    .then(async (response) => {
      await checkEditorResponse(response);
      const data: { plugins?: PluginInfo[] } = await response.json();
      return z.array(pluginInfo).parse(data.plugins);
    })
    .catch(() => {
      if (homeCache.get(workspaceId)?.list === list) homeCache.delete(workspaceId);
      return [];
    });
  homeCache.set(workspaceId, { at: Date.now(), list });
  return list;
}
// The version a block is pinned to (modules/marketplace/plugins.ts pinnedFlowlet); null when
// it is gone or nobody approved it: the block then shows the active one.
async function pinnedPlugin(active: PluginInfo, version: string, pageId: string, blockType: string): Promise<PluginInfo | null> {
  if (active.hash === version) return active;
  try {
    const params = new URLSearchParams({ plugin: active.id, version, page: pageId });
    const response = await fetch(`/api/flowlets/pinned?${params}`, { cache: "no-store" });
    if (!response.ok) return null;
    const { plugin } = z.object({ plugin: pluginInfo.nullable() }).parse(await response.json());
    return plugin?.blocks.some((b) => b.type === blockType) ? { ...plugin, canEdit: active.canEdit } : null;
  } catch {
    return null;
  }
}
async function sharedPlugin(token: string, pluginId: string): Promise<PluginInfo | null> {
  let data: unknown;
  try {
    const response = await fetch(`/api/share/${encodeURIComponent(token)}/plugins/${encodeURIComponent(pluginId)}`, { cache: "no-store" });
    if (!response.ok) return null;
    data = await response.json();
  } catch {
    return null;
  }
  return pluginInfo.parse(data);
}

type MountOptions = {
  pluginId: string;
  blockType: string;
  label: string;
  data: string;
  // A Flowlet's bindings (JSON, modules/shared/flowlet-manifest.ts).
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

// The block's parts (unit U4+, Tailwind); the block keeps .plugin-block of
// app/globals.css (exports draw it too, plugin-node.ts).
const NOTE = cn("flex flex-wrap gap-2 items-baseline px-3.5 py-3 border border-dashed border-border rounded-md text-muted-foreground text-base [&_strong]:text-foreground");

export function mountPluginBlock(element: HTMLElement, options: MountOptions) {
  let data = options.data || "null";
  let destroyed = false;
  let frame: HTMLIFrameElement | null = null;
  let listener: ((event: MessageEvent) => void) | null = null;
  // A Flowlet's own handle (modules/flowlets/ui/flowlet-block.ts).
  let flowlet: ReturnType<typeof mountFlowlet> | null = null;
  let unlisten = () => {};
  // A fresh nonce per frame; the plugin learns it from "init".
  const nonce = createNonce();
  element.classList.add("plugin-block");
  element.replaceChildren();
  const note = (text: string) => {
    const box = document.createElement("div");
    box.className = NOTE;
    const name = document.createElement("strong");
    name.textContent = options.label || tr("Erweiterung", "Extension");
    const reason = document.createElement("span");
    reason.textContent = text;
    box.append(name, reason);
    element.replaceChildren(box);
  };
  note(tr("Wird geladen …", "Loading …"));

  async function loadBlock() {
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
        pagePlugins(options.pageId).then(async (list) => {
          const current = list.find((p) => p.id === plugin.id);
          if (!destroyed && current) await start(current);
        }).catch(() => {
          if (!destroyed) note(tr("Diese Erweiterung ist nicht verfügbar.", "This extension is not available."));
        });
      };
      // Published or activated in this tab (modules/flowlets/ui/flowlet-editor.tsx).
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
    frame.className = cn("block w-full [border:0] [background:transparent]");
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
          fetch(`/api/plugins/${encodeURIComponent(plugin.id)}/query?${params}`, { cache: "no-store" })
            .then(async (response) => {
              if (destroyed) return;
              if (!response.ok) {
                try {
                  await checkEditorResponse(response);
                } catch (error) {
                  reply(message.id, { ok: false, error: editorFailure(error, `http-${response.status}`) });
                  return;
                }
              }
              reply(message.id, { ok: true, result: await response.json() });
            })
            .catch(() => reply(message.id, { ok: false, error: "network" }));
          return;
        }
      }
    };
    window.addEventListener("message", listener);
    const wrapper = document.createElement("div");
    wrapper.className = cn("border border-border rounded-md overflow-hidden bg-background");
    const caption = document.createElement("div");
    caption.className = cn("px-2.5 py-1 border-t border-t-border text-sm text-muted-foreground");
    caption.textContent = `${block.icon ? block.icon + " " : ""}${block.label} · ${plugin.name}`;
    wrapper.append(frame, caption);
    element.replaceChildren(wrapper);
  }
  loadBlock().catch(() => {
    if (destroyed) return;
    if (listener) window.removeEventListener("message", listener);
    frame = null;
    note(tr("Diese Erweiterung ist nicht verfügbar.", "This extension is not available."));
  });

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
      frame = null;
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
            const pos = getPos();
            if (pos === undefined || !editor.isEditable || editor.state.doc.nodeAt(pos)?.type.name !== "pluginBlock") return "";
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
            const pos = getPos();
            if (pos === undefined || !editor.isEditable) return;
            const at = editor.state.doc.nodeAt(pos);
            if (at?.type.name !== "pluginBlock") return;
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, data, text }));
          },
          onBindings: (bindings) => {
            const pos = getPos();
            if (pos === undefined || !editor.isEditable) return;
            const at = editor.state.doc.nodeAt(pos);
            if (at?.type.name !== "pluginBlock") return;
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, bindings }));
          },
          onVersion: (version) => {
            const pos = getPos();
            if (pos === undefined || !editor.isEditable) return;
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
        stopEvent: nodeViewStopsEvent,
      };
    };
  },
});
