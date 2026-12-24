// Booking one kind of appointment (#1655).
import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { BookingClient } from "@/modules/appointments/ui/booking-client"
import { BookingFrame } from "@/modules/appointments/ui/booking-frame"
import { BookingNotFound } from "@/modules/appointments/ui/booking-not-found"
import { LegalFooter } from "@/modules/ui/ui/legal-footer"
import { loadBookingType } from "../server/booking"

const readType = createServerOnlyFn(loadBookingType)
export const Route = createFileRoute("/book/$page/$type")({
  loader: ({ params }) => readType(params),
  head: ({ loaderData }) => ({
    meta: [
      ...(loaderData ? [{ title: `${loaderData.offer.type.name} · ${loaderData.offer.page.name}` }] : []),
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
  const { offer, embed, footer } = Route.useLoaderData()
  return (
    <BookingFrame wide embed={embed} footer={<LegalFooter {...footer} userContent newTab={!!embed} />}>
      <BookingClient offer={offer} embed={embed} />
    </BookingFrame>
  )
}
