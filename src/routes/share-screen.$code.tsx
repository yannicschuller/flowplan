import { createFileRoute } from "@tanstack/react-router"
import { ShareScreen } from "@/modules/displays/ui/share-screen"
import { shareCode, shareScreenPage } from "../share-screen"

export const Route = createFileRoute("/share-screen/$code")({ ...shareScreenPage, component: Page })

function Page() {
  return <ShareScreen initial={shareCode(Route.useParams().code)} />
}
