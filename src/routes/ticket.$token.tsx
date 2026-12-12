import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import TicketClient from "@/modules/forms/ui/ticket-client"
import { ticketData } from "../server/ticket"

const readTicket = createServerOnlyFn(ticketData)
export const Route = createFileRoute("/ticket/$token")({
  loader: ({ params }) => readTicket(params.token),
  head: () => ({
    meta: [
      { name: "referrer", content: "no-referrer" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  headers: () => ({ "Referrer-Policy": "no-referrer" }),
  staleTime: Infinity,
  preload: false,
  component: Ticket,
})

function Ticket() {
  const data = Route.useLoaderData()
  if (data.kind === "ticket") return <TicketClient token={data.token} initial={data.ticket} />
  return (
    <main className="public-page">
      <a className="public-brand flex items-center gap-fixed-8 [font-weight:700]" href="/">
        K-Note
      </a>
      <h1>{data.title}</h1>
      <p>{data.message}</p>
    </main>
  )
}
