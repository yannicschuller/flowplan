// A member's booking page (#1655, modules/appointments/) or a team's
// (#1656): the appointments they offer. Not for search engines; one that is
// unknown, off or gone is a 404.
import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { BookingFrame } from "@/modules/appointments/ui/booking-frame"
import { BookingNotFound } from "@/modules/appointments/ui/booking-not-found"
import { BookingPeople } from "@/modules/appointments/ui/booking-people"
import { durationLabel, placeLabel } from "@/modules/appointments/ui/labels"
import { useT } from "@/modules/i18n/ui/i18n"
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
  const t = useT()
  const { page, embed, footer } = Route.useLoaderData()
  return (
    <BookingFrame embed={embed} footer={<LegalFooter {...footer} userContent newTab={!!embed} />}>
      <header className="booking-head">
        <h1>{page.name}</h1>
        {page.intro && <p className="booking-text">{page.intro}</p>}
      </header>
      {page.people && <BookingPeople page={page.slug} title={t("Unser Team", "Our team")} people={page.people} />}
      {page.types.length ? (
        <ul className="booking-types">
          {page.types.map((type) => (
            <li key={type.slug}>
              <a href={`/book/${page.slug}/${type.slug}${embed?.query ?? ""}`} className={`opt-${type.color}`}>
                <span>
                  <strong>{type.name}</strong>
                  <small>
                    {durationLabel(type.duration, t)} · {placeLabel(type.place, t)}
                  </small>
                  {type.description && <span className="booking-text">{type.description}</span>}
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t("Hier gibt es gerade keine Termine.", "There are no appointments here right now.")}</p>
      )}
    </BookingFrame>
  )
}
