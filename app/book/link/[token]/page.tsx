import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BookingClient } from "@/components/appointments/booking-client";
import { BookingFrame } from "@/components/appointments/booking-frame";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { linkOffer } from "@/lib/appointments/book";

// A link for a single booking (#1667, lib/appointments/one-time.ts). Used,
// over, withdrawn or never there: all the same 404 (app/book/not-found.tsx).
export const dynamic = "force-dynamic";
type Props = { params: Promise<{ token: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const offer = await linkOffer((await params).token);
  if (!offer) notFound(); // app/book/not-found.tsx has its own title.
  return { title: `${offer.type.name} · ${offer.page.name}`, robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function Page({ params }: Props) {
  const { token } = await params;
  const offer = await linkOffer(token);
  if (!offer) notFound();
  return (
    <BookingFrame wide footer={<PublicLegalFooter userContent />}>
      <BookingClient offer={offer} link={token} />
    </BookingFrame>
  );
}
