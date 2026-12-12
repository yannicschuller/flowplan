import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { workspaceData } from "../server/workspace"
import { AppEntry } from "@/modules/app-shell/ui/app-entry"
import { MoveBanner } from "@/modules/admin/ui/move-banner"
import { SecondFactorRequired, SignIn } from "@/modules/auth/ui/sign-in-entry"
import { MarketplaceSignInReceiver } from "@/modules/marketplace/ui/marketplace-signin-receiver"
import { QueryBoundary } from "@/modules/ui/ui/query-boundary"

// Only a real document request may accept an invitation. The shell stays
// mounted for workspace navigation, including legacy fragment URLs.
const readWorkspace = createServerOnlyFn(workspaceData)
export const Route = createFileRoute("/")({
  loader: () => readWorkspace(),
  staleTime: Infinity,
  preload: false,
  component: Home,
})
function Home() {
  const data = Route.useLoaderData()
  if (data.kind === "secondFactor") return <SecondFactorRequired name={data.name} {...data.frame} />
  if (data.kind === "login")
    return (
      <>
        <MoveBanner initial={data.move} poll={false} />
        <MarketplaceSignInReceiver config={data.config} />
        <SignIn {...data.login} />
      </>
    )
  return (
    <QueryBoundary accountId={data.props.initial.user.id}>
      <MoveBanner initial={data.move} poll />
      <AppEntry {...data.props} />
    </QueryBoundary>
  )
}
