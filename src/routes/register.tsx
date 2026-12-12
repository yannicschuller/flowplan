import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { loginData } from "../server/auth-pages"
import Login from "@/modules/auth/ui/login"

const readPage = createServerOnlyFn(loginData)
export const Route = createFileRoute("/register")({
  loader: () => readPage("register"),
  head: ({ loaderData }) => loaderData?.head ?? {},
  staleTime: Infinity,
  preload: false,
  component: Page,
})

function Page() {
  const data = Route.useLoaderData()
  return <Login {...data.props} />
}
