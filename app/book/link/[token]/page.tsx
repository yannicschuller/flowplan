import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BookingClient } from "@/components/appointments/booking-client";
import { BookingFrame } from "@/components/appointments/booking-frame";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { linkOffer } from "@/lib/appointments/book";

// A link for a single booking (#1667, lib/appointments/one-time.ts). Used,
// over, withdrawn or never there: all the same 404 (app/book/not-found.tsx).
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Flowplan", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const offer = await linkOffer(token);
  if (!offer) notFound();
  return (
    <BookingFrame wide footer={<PublicLegalFooter userContent />}>
      <BookingClient offer={offer} link={token} />
    </BookingFrame>
  );
}
