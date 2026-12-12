import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { shareTargetData } from "../server/auth-pages"
import { ShareTarget } from "@/modules/capture/ui/share-target"
import Login from "@/modules/auth/ui/login"

const readPage = createServerOnlyFn(shareTargetData)
export const Route = createFileRoute("/share-target")({
  loader: () => readPage(),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title }] }),
  staleTime: Infinity,
  preload: false,
  component: Page,
})

function Page() {
  const data = Route.useLoaderData()
  if (data.kind === "login") return <Login {...data.props} />
  return <ShareTarget {...data.props} />
}
