import { createFileRoute } from "@tanstack/react-router"
import { InvitationAnswer } from "@/modules/scheduling/ui/invitation-answer"

export const Route = createFileRoute("/meet/r/$token")({
  head: () => ({ meta: [{ title: "Meeting" }, { name: "referrer", content: "no-referrer" }, { name: "robots", content: "noindex, nofollow" }] }),
  headers: () => ({ "Referrer-Policy": "no-referrer" }),
  preload: false,
  component: Page,
})

function Page() {
  const { token } = Route.useParams()
  return <InvitationAnswer token={token} />
}
