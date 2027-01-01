import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BookingFrame } from "@/components/appointments/booking-frame";
import { BookingPeople } from "@/components/appointments/booking-people";
import { durationLabel, placeLabel } from "@/components/appointments/labels";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { bookingPage } from "@/lib/appointments/book";
import { readEmbed } from "@/lib/appointments/embed";
import { serverT } from "@/lib/i18n-server";

// A member's booking page (#1655, lib/appointments/) or a team's (#1656): the appointments they
// offer. Not for search engines; one that is unknown, off or gone is a 404.
export const dynamic = "force-dynamic";
type Props = { params: Promise<{ page: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await bookingPage((await params).page);
  if (!page) notFound(); // app/book/not-found.tsx has its own title.
  return { title: page.name, robots: { index: false, follow: false } };
}

export default async function Page({ params, searchParams }: Props) {
  const page = await bookingPage((await params).page);
  if (!page) notFound();
  const embed = readEmbed(await searchParams);
  const t = await serverT();
  return (
    <BookingFrame embed={embed} footer={<PublicLegalFooter userContent newTab={!!embed} />}>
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
  );
}
