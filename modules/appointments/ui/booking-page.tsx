"use client";
// What a member (#1655) or a team (#1656) offers, on their booking page: one
// row per appointment, each a link to its times.
import { CaretRight } from "@phosphor-icons/react";
import type { PublicBookingPage } from "@/modules/appointments/book";
import type { EmbedView } from "@/modules/appointments/embed";
import { useT } from "@/modules/i18n/ui/i18n";
import { BookingPeople } from "./booking-people";
import { durationLabel, placeLabel } from "./labels";
import { BOOKING_QUIET, BOOKING_TEXT, BOOKING_TITLE } from "./styles";
import { TypeSwatch } from "./type-swatch";

export function BookingPage({ page, embed }: { page: PublicBookingPage; embed?: EmbedView | null }) {
  const t = useT();
  return (
    <>
      <header className="flex min-w-0 flex-col gap-2">
        <h1 className={BOOKING_TITLE}>{page.name}</h1>
        {page.intro && <p className={BOOKING_TEXT}>{page.intro}</p>}
      </header>
      {page.people && <BookingPeople page={page.slug} title={t("Unser Team", "Our team")} people={page.people} />}
      {page.types.length ? (
        <ul className="m-0 list-none border-t border-border p-0">
          {page.types.map((type) => (
            <li key={type.slug} className="border-b border-border last:border-b-0">
              <a href={`/book/${page.slug}/${type.slug}${embed?.query ?? ""}`} className="group/row flex min-w-0 items-start gap-3 px-2 py-4 text-foreground no-underline hover-hover:hover:bg-hover">
                <span className="mt-1 inline-flex flex-none">
                  <TypeSwatch color={type.color} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere">
                  <strong className="text-md font-semibold">{type.name}</strong>
                  <small className="text-md text-muted-foreground">
                    {durationLabel(type.duration, t)} · {placeLabel(type.place, t)}
                  </small>
                  {type.description && <span className={BOOKING_TEXT}>{type.description}</span>}
                </span>
                <CaretRight size={16} className="mt-1 flex-none text-muted-foreground rtl:-scale-x-100" aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className={BOOKING_QUIET}>{t("Hier gibt es gerade keine Termine.", "There are no appointments here right now.")}</p>
      )}
    </>
  );
}
