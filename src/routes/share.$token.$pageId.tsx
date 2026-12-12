import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { shareData } from "../server/share"
import { ShareView } from "../server/share-view"

const readShare = createServerOnlyFn(shareData)
export const Route = createFileRoute("/share/$token/$pageId")({
  loader: ({ params }) => readShare(params),
  head: ({ loaderData }) => loaderData?.head ?? {},
  headers: () => ({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" }),
  staleTime: Infinity,
  preload: false,
  component: Share,
})

function Share() {
  const { view } = Route.useLoaderData()
  return <ShareView view={view} />
}
