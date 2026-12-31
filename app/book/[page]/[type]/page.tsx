import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BookingClient } from "@/components/appointments/booking-client";
import { BookingFrame } from "@/components/appointments/booking-frame";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { bookingOffer } from "@/lib/appointments/book";
import { readEmbed } from "@/lib/appointments/embed";

// Booking one kind of appointment (#1655). The free times come from
// /api/book/slots once the browser knows the visitor's time zone.
export const dynamic = "force-dynamic";
type Props = { params: Promise<{ page: string; type: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const offerOf = async (params: Props["params"]) => {
  const { page, type } = await params;
  return await bookingOffer(page, type);
};
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const offer = await offerOf(params);
  if (!offer) notFound(); // app/book/not-found.tsx has its own title.
  return { title: `${offer.type.name} · ${offer.page.name}`, robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function Page({ params, searchParams }: Props) {
  const offer = await offerOf(params);
  if (!offer) notFound();
  const embed = readEmbed(await searchParams);
  return (
    <BookingFrame wide embed={embed} footer={<PublicLegalFooter userContent newTab={!!embed} />}>
      <BookingClient offer={offer} embed={embed} />
    </BookingFrame>
  );
}
