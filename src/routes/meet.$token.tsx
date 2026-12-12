import { createFileRoute } from "@tanstack/react-router"
import { GuestMeeting } from "@/modules/scheduling/ui/guest-meeting"

export const Route = createFileRoute("/meet/$token")({
  head: () => ({ meta: [{ title: "Meeting" }, { name: "referrer", content: "no-referrer" }, { name: "robots", content: "noindex, nofollow" }] }),
  headers: () => ({ "Referrer-Policy": "no-referrer" }),
  preload: false,
  component: Page,
})

function Page() {
  const { token } = Route.useParams()
  return <GuestMeeting token={token} />
}
