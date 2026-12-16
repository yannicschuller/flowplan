"use client";
// Links to pages and records show the target's own icon (#96): emoji,
// uploaded picture or library symbol, else the default of its kind. One
// store for the whole tab:
//   - the app hands it the pages of the sidebar tree (setLinkTargetPages),
//     so icons follow renames and new icons at once, like the titles;
//   - records, and pages the tree does not have, are asked for in batches
//     (GET /api/link-targets) and asked again after a minute;
//   - published pages hand it the pages of the publication and ask nothing.
// Targets the person may not read stay unknown: the link keeps the plain
// link symbol of app/globals.css, with no hint of the target.
// Records of a database whose mentions are coloured (#1066,
// modules/document-model/mention-colors.ts) come with the colour of their option: page-link
// chips, comment and chat mentions show it (linkColorFor, useLinkColor).
// When the workspace's live signal names a database (a record or its
// settings changed, modules/ui/ui/use-workspace-signals.ts), its records are
// asked for again, so a changed status shows within a second or two.
// Drawn by the editor (PageLinkIcons, widget decorations inside the link),
// read-only documents (decorateLinkIcons) and React links (LinkTargetIcon).
// The store without the editor's extension (modules/editor-kit/ui/page-link-icons.tsx),
// so the workspace can feed it without loading the editor.
import { useSyncExternalStore, type AnchorHTMLAttributes } from "react";
import { createRoot, type Root } from "react-dom/client";
import { hasOwnIcon, iconType, linkLocation, shownPageIcon, targetKey } from "@/modules/document-model/page-link-icons";
import { applyMentionColor, mentionColorClass } from "@/modules/document-model/mention-colors";
import type { OptionColor } from "@/modules/shared/option-colors";
import type { PageLocation } from "@/modules/ui/page-location";
import { PageIcon } from "@/modules/ui/ui/ui";

type Info = { icon: string; kind: string; color?: OptionColor };
type TargetPage = { id: string; icon: string; kind: string; deleted_at?: string | null };
const REFETCH_AFTER = 60_000;

const tree = new Map<string, Info>();
const fetched = new Map<string, { info: Info | null; at: number }>();
const queued = new Set<string>();
let generation = 0;
let mode: "app" | "share" = "app";
let treeSignature = "";
let timer: ReturnType<typeof setTimeout> | null = null;
let version = 0;
const listeners = new Set<() => void>();
const notify = () => {
  version++;
  listeners.forEach((listener) => listener());
};

// The pages this tab knows with their icons: the sidebar tree in the app
// ("app": others are asked for), the published pages ("share": nothing else).
export function setLinkTargetPages(pages: readonly TargetPage[], source: "app" | "share" = "app") {
  const live = pages.filter((p) => !p.deleted_at);
  const signature = source + live.map((p) => `${p.id}${p.kind}${p.icon}`).join("|");
  if (signature === treeSignature) return;
  treeSignature = signature;
  if (source !== mode) {
    generation++;
    fetched.clear();
    queued.clear();
    if (timer) clearTimeout(timer);
    timer = null;
  }
  mode = source;
  tree.clear();
  for (const p of live) tree.set(p.id, { icon: p.icon || "", kind: p.kind });
  notify();
}

async function load() {
  timer = null;
  const batch = generation;
  const keys = [...queued].slice(0, 100);
  keys.forEach((key) => queued.delete(key));
  if (!keys.length) return;
  let targets: Record<string, Info>;
  try {
    const response = await fetch(`/api/link-targets?ids=${encodeURIComponent(keys.join(","))}`, { cache: "no-store" });
    targets = response.ok ? (await response.json()).targets || {} : {};
  } catch {
    targets = {};
  }
  if (batch !== generation) return;
  const now = Date.now();
  for (const key of keys) fetched.set(key, { info: targets[key] || null, at: now });
  if (queued.size) timer = setTimeout(load, 50);
  notify();
}

// What the store knows about a link's target: its icon and kind, null when
// it cannot be shown (no access, gone, another site), undefined while asking.
export function linkTargetInfo(location: Pick<PageLocation, "pageId" | "rowId">): Info | null | undefined {
  if (!location.rowId) {
    const page = tree.get(location.pageId);
    if (page) return page;
  }
  if (mode === "share") return null;
  const key = targetKey(location);
  const known = fetched.get(key);
  if (!known || Date.now() - known.at > REFETCH_AFTER) {
    if (typeof window !== "undefined" && !queued.has(key)) {
      queued.add(key);
      timer ??= setTimeout(load, 30);
    }
  }
  return known ? known.info : undefined;
}

// The live signal named pages whose content changed (records, settings):
// the records of those databases count as old and are asked for again the
// next time they are drawn – redrawn after a short pause, so a busy
// database asks at most about once a second. An empty list (a reconnect,
// the tree) only marks every record as old, without asking at once.
const REDRAW_AFTER = 800;
let redraw: ReturnType<typeof setTimeout> | null = null;
export function staleLinkTargets(pageIds: readonly string[]) {
  const pages = new Set(pageIds);
  let hit = false;
  for (const [key, known] of fetched) {
    const pageId = key.split(":")[0];
    if (pages.size && !pages.has(pageId)) continue;
    known.at = 0;
    if (key.includes(":")) hit = true;
  }
  if (hit && pages.size && !redraw)
    redraw = setTimeout(() => {
      redraw = null;
      notify();
    }, REDRAW_AFTER);
}
if (typeof window !== "undefined")
  window.addEventListener("flowplan:workspace-changed", (event) => {
    const detail = (event instanceof CustomEvent ? event.detail : undefined);
    staleLinkTargets(Array.isArray(detail) ? detail.filter((p): p is string => typeof p === "string") : []);
  });

export function subscribeLinkTargets(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function useLinkTargetsVersion() {
  return useSyncExternalStore(
    subscribeLinkTargets,
    () => version,
    () => 0,
  );
}

// The icon a link shows, or null for the plain link symbol.
export function linkIconFor(href: string | null | undefined): string | null {
  const target = linkLocation(href, typeof window === "undefined" ? undefined : window.location.origin);
  if (!target) return null;
  const info = linkTargetInfo(target);
  if (!info) return null;
  // A block link keeps its paragraph mark unless the page has its own icon.
  if (target.blockId && !hasOwnIcon(info.icon)) return null;
  return shownPageIcon(info.icon, target.rowId ? "record" : info.kind);
}

// The colour a mention of a record shows (#1066), or null: a page, a block
// of a record, a record of a database without coloured mentions, or one
// the reader may not read (or not its property).
export function linkColorFor(href: string | null | undefined): OptionColor | null {
  const target = linkLocation(href, typeof window === "undefined" ? undefined : window.location.origin);
  if (!target?.rowId || target.blockId) return null;
  return linkTargetInfo(target)?.color ?? null;
}
// For React mentions: the colour, redrawn when the store learns more.
export function useLinkColor(href: string | null | undefined): OptionColor | null {
  useLinkTargetsVersion();
  return linkColorFor(href);
}

// A mention as a React link (comments, chat): with its record's colour.
export function MentionLink({ href, className = "", ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const color = useLinkColor(href);
  return <a {...rest} href={href} className={className + mentionColorClass(color)} data-mention-color={color || undefined} />;
}

// The icon as a DOM element (editor widgets, read-only HTML).
const roots = new WeakMap<Node, Root>();
export function linkIconElement(name: string, doc: Document = document): HTMLElement {
  const span = doc.createElement("span");
  span.className = "page-link-icon";
  span.contentEditable = "false";
  span.setAttribute("aria-hidden", "true");
  span.dataset.linkIcon = name;
  const glyph = doc.createElement("span");
  glyph.className = "page-link-glyph";
  span.append(glyph);
  const type = iconType(name);
  if (type === "emoji") {
    span.classList.add("page-link-emoji");
    glyph.textContent = name;
  } else if (type === "image") {
    const img = doc.createElement("img");
    img.src = name;
    img.alt = "";
    img.className = "page-image-icon";
    glyph.append(img);
  } else {
    const root = createRoot(glyph);
    root.render(<PageIcon name={name} size={14} />);
    roots.set(span, root);
  }
  return span;
}
export function destroyLinkIcon(element: Node) {
  const root = roots.get(element);
  if (!root) return;
  roots.delete(element);
  // Not while React may be rendering.
  setTimeout(() => root.unmount());
}

// React links (comments, lists): the icon in front of the text.
export function LinkTargetIcon({ href }: { href: string }) {
  useLinkTargetsVersion();
  const name = linkIconFor(href);
  if (!name) return null;
  return (
    <span className={`page-link-icon${iconType(name) === "emoji" ? " page-link-emoji" : ""}`} aria-hidden="true" data-link-icon={name}>
      <span className="page-link-glyph">{iconType(name) === "emoji" ? name : <PageIcon name={name} size={14} />}</span>
    </span>
  );
}

// Links in running text, not the buttons of embeds and cards.
const TEXT = "p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote, figcaption, summary";
const NOT_TEXT = ".whiteboard-embed, .link-card, .linked-database, .synced-block, [data-plugin], .page-link-icon";
// Read-only HTML (reading mode, published pages, feeds): icons in front of
// every page link, kept up to date; returns the cleanup.
export function decorateLinkIcons(root: HTMLElement): () => void {
  const draw = () => {
    for (const a of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      if (!a.closest(TEXT) || a.closest(NOT_TEXT)) continue;
      // Page-link chips of records: their option's colour (#1066).
      if (a.hasAttribute("data-page-link")) applyMentionColor(a, linkColorFor(a.getAttribute("href")));
      const name = linkIconFor(a.getAttribute("href"));
      const current = a.querySelector<HTMLElement>(":scope > .page-link-icon");
      if ((current?.dataset.linkIcon || null) === name) continue;
      if (current) {
        destroyLinkIcon(current);
        current.remove();
      }
      if (name) a.prepend(linkIconElement(name, root.ownerDocument));
    }
  };
  draw();
  const unsubscribe = subscribeLinkTargets(draw);
  return () => {
    unsubscribe();
    for (const icon of root.querySelectorAll("a > .page-link-icon")) {
      destroyLinkIcon(icon);
      icon.remove();
    }
    for (const chip of root.querySelectorAll("a[data-mention-color]")) applyMentionColor(chip, null);
  };
}
