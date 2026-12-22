import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { unsubscribeData } from "../server/auth-pages"
import SerialUnsubscribe from "@/modules/mail/ui/serial-unsubscribe"

const readPage = createServerOnlyFn(unsubscribeData)
export const Route = createFileRoute("/unsubscribe")({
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
  return <SerialUnsubscribe {...data.props} />
}
