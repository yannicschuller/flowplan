import type { Metadata } from "next";
import { BookingFrame } from "@/components/appointments/booking-frame";
import { BookingManage } from "@/components/appointments/booking-manage";
import { PublicLegalFooter } from "@/components/legal-footer-server";

// A visitor's link to their appointment (#1655), from its e-mails.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Flowplan", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <BookingFrame wide footer={<PublicLegalFooter />}>
      <BookingManage token={token} />
    </BookingFrame>
  );
}
