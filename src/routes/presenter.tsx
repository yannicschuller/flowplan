import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { presenterData } from "../server/auth-pages"
import { PresenterView } from "@/modules/documents/ui/presenter-view"

const readPage = createServerOnlyFn(presenterData)
export const Route = createFileRoute("/presenter")({
  loader: () => readPage(),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title }] }),
  staleTime: Infinity,
  preload: false,
  component: Page,
})

function Page() {
  const data = Route.useLoaderData()
  return <PresenterView {...data.props} />
}
