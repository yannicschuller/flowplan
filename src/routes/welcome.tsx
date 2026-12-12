import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { welcomeData } from "../server/auth-pages"
import WelcomePassword from "@/modules/auth/ui/welcome-password"

const readPage = createServerOnlyFn(welcomeData)
export const Route = createFileRoute("/welcome")({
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
  return <WelcomePassword {...data.props} />
}
