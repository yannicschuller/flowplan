import { readPair } from "@/modules/platform/read-pair"
import { Fragment, isValidElement, type ReactElement, type ReactNode } from "react"
import { getRequest } from "@tanstack/react-start/server"
import { PublishedPage } from "@/modules/publishing/ui/public-page"
import { PublicLegalFooter } from "@/modules/publishing/ui/legal-footer-server"
import { publicationMetadata, requestCustomHost, type PublicationMetadata } from "@/modules/publishing/publication-meta"
import { WorkspaceThemeStyle } from "@/modules/appearance/ui/workspace-theme-style"
import { PersonalFontStyle } from "@/modules/appearance/ui/personal-font-style"
import { CoverCreditLine } from "@/modules/document-model/ui/cover-credit"
import { shareWidgets, type ShareNode } from "./share-view"
import { z } from "zod"
import { anyNumber } from "@/modules/shared/stored-object"

const widgetNames = new Map<unknown, string>(Object.entries(shareWidgets).map(([name, widget]) => [widget.component, "@" + name]))

// Project the published page only after access checks and field filtering.
// Never serialize an element's owner, key or server-side component props.
function presentedBy<Props>(node: ReactNode, presenter: (props: Props) => ReactNode): node is ReactElement<Props> {
  return isValidElement(node) && node.type === presenter
}

export function shareNode(node: ReactNode): ShareNode {
  if (node == null || node === true || node === false) return null
  const text = z.union([z.string(), anyNumber]).safeParse(node)
  if (text.success) return text.data
  if (Array.isArray(node)) return node.map(shareNode)
  if (!isValidElement<{ children?: ReactNode }>(node)) throw new Error("Unexpected public page content")
  const { type } = node
  const { children, ...props } = node.props
  if (type === Fragment) return shareNode(children)
  // These pure presenters use server functions for URLs and translation.
  if (presentedBy(node, WorkspaceThemeStyle)) return shareNode(WorkspaceThemeStyle(node.props))
  if (presentedBy(node, PersonalFontStyle)) return shareNode(PersonalFontStyle(node.props))
  if (presentedBy(node, CoverCreditLine)) return shareNode(CoverCreditLine(node.props))
  const element = z.string().safeParse(type).data ?? widgetNames.get(type)
  if (!element) throw new Error("Unregistered public widget")
  return children === undefined ? { element, props } : { element, props, children: shareNode(children) }
}

function shareHead(data: PublicationMetadata) {
  const { openGraph: og, twitter } = data
  const meta: ({ title: string } | { name: string; content: string } | { property: string; content: string })[] = [
    { name: "robots", content: data.robots.index ? "index, follow" : "noindex, nofollow" },
    { name: "referrer", content: data.referrer },
  ]
  if (data.title) meta.push({ title: data.title })
  if (data.description) meta.push({ name: "description", content: data.description })
  if (og) {
    meta.push(
      { property: "og:type", content: og.type },
      { property: "og:title", content: og.title },
      { property: "og:site_name", content: og.siteName },
    )
    if (og.url) meta.push({ property: "og:url", content: og.url })
    if (og.description) meta.push({ property: "og:description", content: og.description })
    for (const image of og.images ?? []) {
      meta.push({ property: "og:image", content: image.url })
      if (image.width) meta.push({ property: "og:image:width", content: String(image.width) })
      if (image.height) meta.push({ property: "og:image:height", content: String(image.height) })
      meta.push({ property: "og:image:alt", content: image.alt })
    }
  }
  if (twitter) {
    meta.push({ name: "twitter:card", content: twitter.card }, { name: "twitter:title", content: twitter.title })
    if (twitter.description) meta.push({ name: "twitter:description", content: twitter.description })
    for (const image of twitter.images ?? []) meta.push({ name: "twitter:image", content: image })
  }
  const links = []
  if (data.alternates) links.push({ rel: "canonical", href: data.alternates.canonical })
  if (data.icons) links.push({ rel: "icon", href: data.icons.icon })
  if (data.icons?.apple) links.push({ rel: "apple-touch-icon", href: data.icons.apple })
  return { meta, links }
}

export async function shareData({ token, pageId }: { token: string; pageId?: string }) {
  const query = Object.fromEntries(new URL(getRequest().url).searchParams)
  const customHost = await requestCustomHost(token)
  const { row, view, month, cards } = query
  const page = await PublishedPage({ token, customHost, pageId, rowId: row, viewId: view, month, cards, query })
  const [footer, metadata] = await readPair(
    () => PublicLegalFooter({ report: { share: token, page: pageId, row }, customHost, userContent: true }),
    () => publicationMetadata(token, pageId),
  )
  return { view: shareNode([page, footer]), head: shareHead(metadata) }
}
