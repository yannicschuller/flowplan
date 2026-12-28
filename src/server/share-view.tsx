import { DownloadSimple, FileZip } from "@phosphor-icons/react"
import { FileThumb } from "@/modules/files/ui/file-thumb"
import { useSubscription } from "@/modules/ui/ui/effects"
import { createElement, Fragment, type JSXElementConstructor, type ReactNode } from "react"
import { useRouter } from "@tanstack/react-router"
import { ASK_LINK_EVENT } from "@/modules/publishing/external-links"
import { RECORD_DOCK_MEDIA } from "@/modules/ui/side-panel"
import { PublicOutline } from "@/modules/documents/ui/document-outline"
import { LinkFileIcon } from "@/modules/databases/ui/link-cell"
import { CoverView } from "@/modules/document-model/ui/cover-frame"
import { ReadOnlyDocument } from "@/modules/documents/ui/read-only-document"
import { FeedCompact } from "@/modules/databases/ui/feed-compact"
import { WhiteboardStatic } from "@/modules/whiteboards/ui/render"
import { PublicNotebook } from "@/modules/notebooks/ui/public-notebook"
import { PageIcon } from "@/modules/ui/ui/ui"
import { LocalDay } from "@/modules/ui/ui/local-day"
import { CardCheck } from "@/modules/ui/ui/card-check"
import { SharePasswordForm } from "@/modules/publishing/ui/share-password-form"
import { InlineText } from "@/modules/ui/ui/inline-text"
import { PublicationCopy } from "@/modules/publishing/ui/publication-copy"
import { SharedInteractions } from "@/modules/publishing/ui/shared-interactions"
import { SharedCanvas } from "@/modules/publishing/ui/shared-canvas"
import { PublicThemeToggle } from "@/modules/publishing/ui/public-theme-toggle"
import { PublicSiteNav } from "@/modules/publishing/ui/public-site-nav"
import { PublicBackLink, PublicViewMemory } from "@/modules/publishing/ui/public-view-memory"
import { PublicRecordPeek } from "@/modules/publishing/ui/public-record-peek"
import { PublicStudy } from "@/modules/study/ui/public-study"
import { PublicCalendarGrid } from "@/modules/publishing/ui/public-calendar-grid"
import { PublicTimelineGrid } from "@/modules/publishing/ui/public-timeline-lazy"
import { ExternalLinkGuard } from "@/modules/publishing/ui/external-link-guard"
import { LegalFooter } from "@/modules/ui/ui/legal-footer"
import type { JsonValue } from "@/modules/shared/json-value"
import { EmbedPolicy } from "@/modules/editor-kit/ui/consent-embed"

import type { z } from "zod"
import { publicProps } from "./share-widget-props"

function widget<P extends object>(schema: z.ZodType<P>, Widget: JSXElementConstructor<NoInfer<P> & { children: ReactNode }>) {
  return {
    component: Widget,
    render: (raw: Record<string, JsonValue | undefined>, key: number, children: ReactNode) =>
      <Widget {...schema.parse(raw)} key={key}>{children}</Widget>,
  }
}

// Only these components receive public props. Server views that work with
// entire rows and fields finish their projections before this boundary.
export const shareWidgets = {
  PublicOutline: widget(publicProps.PublicOutline, PublicOutline),
  LinkFileIcon: widget(publicProps.LinkFileIcon, LinkFileIcon),
  CoverView: widget(publicProps.CoverView, CoverView),
  ReadOnlyDocument: widget(publicProps.ReadOnlyDocument, ReadOnlyDocument),
  FeedCompact: widget(publicProps.FeedCompact, FeedCompact),
  WhiteboardStatic: widget(publicProps.WhiteboardStatic, WhiteboardStatic),
  PublicNotebook: widget(publicProps.PublicNotebook, PublicNotebook),
  PageIcon: widget(publicProps.PageIcon, PageIcon),
  LocalDay: widget(publicProps.LocalDay, LocalDay),
  CardCheck: widget(publicProps.CardCheck, CardCheck),
  SharePasswordForm: widget(publicProps.SharePasswordForm, SharePasswordForm),
  InlineText: widget(publicProps.InlineText, InlineText),
  PublicationCopy: widget(publicProps.PublicationCopy, PublicationCopy),
  SharedInteractions: widget(publicProps.SharedInteractions, SharedInteractions),
  SharedCanvas: widget(publicProps.SharedCanvas, SharedCanvas),
  PublicThemeToggle: widget(publicProps.PublicThemeToggle, PublicThemeToggle),
  PublicSiteNav: widget(publicProps.PublicSiteNav, PublicSiteNav),
  PublicBackLink: widget(publicProps.PublicBackLink, PublicBackLink),
  PublicViewMemory: widget(publicProps.PublicViewMemory, PublicViewMemory),
  PublicRecordPeek: widget(publicProps.PublicRecordPeek, PublicRecordPeek),
  PublicStudy: widget(publicProps.PublicStudy, PublicStudy),
  PublicCalendarGrid: widget(publicProps.PublicCalendarGrid, PublicCalendarGrid),
  PublicTimelineGrid: widget(publicProps.PublicTimelineGrid, PublicTimelineGrid),
  LegalFooter: widget(publicProps.LegalFooter, LegalFooter),
  EmbedPolicy: widget(publicProps.EmbedPolicy, EmbedPolicy),
  FileThumb: widget(publicProps.FileThumb, FileThumb),
  FileZip: widget(publicProps.Icon, FileZip),
  DownloadSimple: widget(publicProps.Icon, DownloadSimple),
}

const widgetsByName = new Map(Object.entries(shareWidgets))

export type ShareNode =
  | string
  | number
  | null
  | ShareNode[]
  | {
      element: string
      props: Record<string, JsonValue | undefined>
      children?: ShareNode
    }

function display(node: ShareNode, key = 0): ReactNode {
  if (node === null || !(node instanceof Object)) return node
  if (Array.isArray(node)) return node.map(display)
  const children = node.children === undefined ? undefined : display(node.children)
  if (node.element.startsWith("@")) {
    const registered = widgetsByName.get(node.element.slice(1))
    if (!registered) throw new Error("Unregistered public widget")
    return registered.render(node.props, key, children)
  }
  const props = { ...node.props, key }
  return children === undefined ? createElement(node.element, props) : createElement(node.element, props, children)
}

// Server-rendered links are live before ExternalLinkGuard and PublicRecordPeek
// mount. Keep the last pending activation until both listeners exist.
// Record links on narrow screens keep their native navigation.
const earlyLinks = `(() => {
  let pending;
  function hold(event) {
    if (event.defaultPrevented || event.button !== (event.type === "click" ? 0 : 1)) return;
    // Match ReadOnlyDocument until its click handler takes over.
    const spoiler = event.target.closest?.(".document-editor [data-spoiler], .document-editor [data-cloze]");
    if (event.type === "click" && spoiler && !spoiler.closest(".ProseMirror")) {
      event.preventDefault();
      spoiler.toggleAttribute("data-revealed");
      return;
    }
    const link = event.target.closest?.("a[href]");
    if (!(link instanceof HTMLAnchorElement) || link.hasAttribute("data-link-checked") || link.hasAttribute("download")) return;
    const href = link.href;
    if (link.origin !== location.origin && (link.protocol === "http:" || link.protocol === "https:")) {
      pending = () => window.dispatchEvent(new CustomEvent("${ASK_LINK_EVENT}", { detail: href }));
    } else if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
        link.target !== "_blank" && link.origin === location.origin && link.pathname === location.pathname &&
        link.closest("main.public-database") && new URL(href).searchParams.get("row") && matchMedia("${RECORD_DOCK_MEDIA}").matches) {
      pending = () => { if (link.isConnected && link.href === href) link.click(); };
    } else return;
    event.preventDefault();
  }
  // React can stop propagation while hydrating a Suspense boundary.
  window.addEventListener("click", hold, true);
  window.addEventListener("auxclick", hold, true);
  document.addEventListener("flowplan:share-ready", () => {
    window.removeEventListener("click", hold, true);
    window.removeEventListener("auxclick", hold, true);
    pending?.();
  }, { once: true });
  document.dispatchEvent(new Event("flowplan:share-listening"));
})();`

export function ShareView({ view }: { view: ShareNode }) {
  const nonce = useRouter().options.ssr?.nonce
  useSubscription(() => {
    const ready = () => document.dispatchEvent(new Event("flowplan:share-ready"))
    document.addEventListener("flowplan:share-listening", ready)
    ready()
    return () => document.removeEventListener("flowplan:share-listening", ready)
  }, [])
  return (
    <Fragment>
      <script nonce={nonce} dangerouslySetInnerHTML={{ __html: earlyLinks }} />
      {display(view)}
      <ExternalLinkGuard />
    </Fragment>
  )
}
