import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { linkAccountData } from "../server/auth-pages"
import LinkAccount from "@/modules/auth/ui/link-account"

const readPage = createServerOnlyFn(linkAccountData)
export const Route = createFileRoute("/link-account")({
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
  return <LinkAccount {...data.props} />
}
