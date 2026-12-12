import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { reactivateData } from "../server/auth-pages"
import AccountLink from "@/modules/auth/ui/account-link"

const readPage = createServerOnlyFn(reactivateData)
export const Route = createFileRoute("/reactivate")({
  loader: () => readPage(),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title }, { name: "referrer", content: "no-referrer" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  headers: () => ({ "Referrer-Policy": "no-referrer" }),
  staleTime: Infinity,
  preload: false,
  component: Page,
})

function Page() {
  const data = Route.useLoaderData()
  return <AccountLink {...data.props} />
}
