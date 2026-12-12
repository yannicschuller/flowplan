import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { passkeyAddData } from "../server/auth-pages"
import AppPasskeyAdd from "@/modules/auth/ui/app-passkey-add"

const readPage = createServerOnlyFn(passkeyAddData)
export const Route = createFileRoute("/passkey-add")({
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
  return <AppPasskeyAdd {...data.props} />
}
