import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { OfficePage } from "@/modules/office/ui/office-page"
import { officeData } from "../server/office"

// An office file in the office server's editor (#1664, src/server/office.ts).
const readPage = createServerOnlyFn(officeData)
export const Route = createFileRoute("/office/$id")({
  loader: ({ params }) => readPage(params.id),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title }, { name: "robots", content: "noindex, nofollow" }] }),
  staleTime: Infinity,
  preload: false,
  component: Page,
})

function Page() {
  const { id } = Route.useParams()
  return <OfficePage id={id} />
}
