import { useSubscription } from "@/modules/ui/ui/effects"
import { createElement, Fragment, type ComponentType, type ReactNode } from "react"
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
import { SharePasswordForm } from "@/modules/publishing/ui/share-password-form"
import { InlineText } from "@/modules/ui/ui/inline-text"
import { PublicationCopy } from "@/modules/publishing/ui/publication-copy"
import { SharedInteractions } from "@/modules/publishing/ui/shared-interactions"
import { SharedCanvas } from "@/modules/publishing/ui/shared-canvas"
import { PublicThemeToggle } from "@/modules/publishing/ui/public-theme-toggle"
import { PublicBackLink, PublicViewMemory } from "@/modules/publishing/ui/public-view-memory"
import { PublicRecordPeek } from "@/modules/publishing/ui/public-record-peek"
import { PublicStudy } from "@/modules/study/ui/public-study"
import { PublicCalendarGrid } from "@/modules/publishing/ui/public-calendar-grid"
import { PublicTimelineGrid } from "@/modules/publishing/ui/public-timeline-lazy"
import { ExternalLinkGuard } from "@/modules/publishing/ui/external-link-guard"
import { LegalFooter } from "@/modules/ui/ui/legal-footer"
import type { JsonValue } from "@/modules/shared/json-value"
import { EmbedPolicy } from "@/modules/editor-kit/ui/consent-embed"

// Only these components receive public props. Server views that work with
// entire rows and fields finish their projections before this boundary.
export const shareWidgets = {
  PublicOutline,
  LinkFileIcon,
  CoverView,
  ReadOnlyDocument,
  FeedCompact,
  WhiteboardStatic,
  PublicNotebook,
  PageIcon,
  SharePasswordForm,
  InlineText,
  PublicationCopy,
  SharedInteractions,
  SharedCanvas,
  PublicThemeToggle,
  PublicBackLink,
  PublicViewMemory,
  PublicRecordPeek,
  PublicStudy,
  PublicCalendarGrid,
  PublicTimelineGrid,
  LegalFooter,
  EmbedPolicy,
}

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
  const type = node.element.startsWith("@") ? (shareWidgets[node.element.slice(1) as keyof typeof shareWidgets] as ComponentType) : node.element
  const props = { ...node.props, key }
  return node.children === undefined ? createElement(type, props) : createElement(type, props, display(node.children))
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
