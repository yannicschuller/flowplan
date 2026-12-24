// A member's booking page (#1655, modules/appointments/) or a team's
// (#1656): the appointments they offer. Not for search engines; one that is
// unknown, off or gone is a 404.
import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { BookingFrame } from "@/modules/appointments/ui/booking-frame"
import { BookingNotFound } from "@/modules/appointments/ui/booking-not-found"
import { BookingPage } from "@/modules/appointments/ui/booking-page"
import { LegalFooter } from "@/modules/ui/ui/legal-footer"
import { loadBookingPage } from "../server/booking"

const readPage = createServerOnlyFn(loadBookingPage)
export const Route = createFileRoute("/book/$page/")({
  loader: ({ params }) => readPage(params.page),
  head: ({ loaderData }) => ({ meta: [...(loaderData ? [{ title: loaderData.page.name }] : []), { name: "robots", content: "noindex, nofollow" }] }),
  staleTime: Infinity,
  preload: false,
  component: Page,
  notFoundComponent: BookingNotFound,
})

function Page() {
  const { page, embed, footer } = Route.useLoaderData()
  return (
    <BookingFrame embed={embed} footer={<LegalFooter {...footer} userContent newTab={!!embed} />}>
      <BookingPage page={page} embed={embed} />
    </BookingFrame>
  )
}
