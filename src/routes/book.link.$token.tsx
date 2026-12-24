// A link for a single booking (#1667, modules/appointments/one-time.ts).
// Used, over, withdrawn or never there: all the same 404.
import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { BookingClient } from "@/modules/appointments/ui/booking-client"
import { BookingFrame } from "@/modules/appointments/ui/booking-frame"
import { BookingNotFound } from "@/modules/appointments/ui/booking-not-found"
import { LegalFooter } from "@/modules/ui/ui/legal-footer"
import { loadBookingLink } from "../server/booking"

const readLink = createServerOnlyFn(loadBookingLink)
export const Route = createFileRoute("/book/link/$token")({
  loader: ({ params }) => readLink(params.token),
  head: () => ({
    meta: [
      { name: "referrer", content: "no-referrer" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  headers: () => ({ "Referrer-Policy": "no-referrer" }),
  staleTime: Infinity,
  preload: false,
  component: Page,
  notFoundComponent: BookingNotFound,
})

function Page() {
  const { token } = Route.useParams()
  const { offer, footer } = Route.useLoaderData()
  return (
    <BookingFrame wide footer={<LegalFooter {...footer} userContent />}>
      <BookingClient offer={offer} link={token} />
    </BookingFrame>
  )
}
