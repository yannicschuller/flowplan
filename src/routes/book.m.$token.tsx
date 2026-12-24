// A visitor's link to their appointment (#1655), from its e-mails.
import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { BookingFrame } from "@/modules/appointments/ui/booking-frame"
import { BookingManage } from "@/modules/appointments/ui/booking-manage"
import { LegalFooter } from "@/modules/ui/ui/legal-footer"
import { loadBookingManage } from "../server/booking"

const readManage = createServerOnlyFn(loadBookingManage)
export const Route = createFileRoute("/book/m/$token")({
  loader: () => readManage(),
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
})

function Page() {
  const { token } = Route.useParams()
  const { footer } = Route.useLoaderData()
  return (
    <BookingFrame wide footer={<LegalFooter {...footer} />}>
      <BookingManage token={token} />
    </BookingFrame>
  )
}
