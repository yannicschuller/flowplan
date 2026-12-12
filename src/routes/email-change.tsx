import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { emailChangeData } from "../server/auth-pages"
import EmailChangeLink from "@/modules/auth/ui/email-change-link"

const readPage = createServerOnlyFn(emailChangeData)
export const Route = createFileRoute("/email-change")({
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
  return <EmailChangeLink {...data.props} />
}
