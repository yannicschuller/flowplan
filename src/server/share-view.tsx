import { createElement, Fragment, type ComponentType, type ReactNode } from "react"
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
}

export type ShareNode =
  | string
  | number
  | null
  | ShareNode[]
  | {
      element: string
      props: Record<string, unknown>
      children?: ShareNode
    }

function display(node: ShareNode, key = 0): ReactNode {
  if (node === null || typeof node !== "object") return node
  if (Array.isArray(node)) return node.map(display)
  const type = node.element.startsWith("@") ? (shareWidgets[node.element.slice(1) as keyof typeof shareWidgets] as ComponentType) : node.element
  const props = { ...node.props, key }
  return node.children === undefined ? createElement(type, props) : createElement(type, props, display(node.children))
}

export function ShareView({ view }: { view: ShareNode }) {
  return (
    <Fragment>
      {display(view)}
      <ExternalLinkGuard />
    </Fragment>
  )
}
