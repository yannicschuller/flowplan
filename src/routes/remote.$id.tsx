import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { RemotePage } from "@/modules/displays/ui/remote-page"
import { remoteData } from "../server/displays"

// The remote of a presentation on a display (#1479), opened on the phone
// with the QR code. The address gives nobody anything: only the presenter,
// signed in, is answered (app/api/displays).
const readPage = createServerOnlyFn(remoteData)
export const Route = createFileRoute("/remote/$id")({
  loader: ({ params }) => readPage(params.id),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title }, { name: "robots", content: "noindex, nofollow" }] }),
  staleTime: Infinity,
  preload: false,
  component: Page,
})

function Page() {
  const { id } = Route.useParams()
  return <RemotePage id={id} />
}
