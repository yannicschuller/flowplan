import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { demoData } from "../server/auth-pages"
import { DemoStart } from "@/modules/auth/ui/demo-start"

const readPage = createServerOnlyFn(demoData)
export const Route = createFileRoute("/demo")({
  loader: () => readPage(),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title }] }),
  staleTime: Infinity,
  preload: false,
  component: Page,
})

function Page() {
  const data = Route.useLoaderData()
  return <DemoStart {...data.props} />
}
