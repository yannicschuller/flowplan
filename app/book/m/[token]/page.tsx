import type { Metadata } from "next";
import { BookingFrame } from "@/components/appointments/booking-frame";
import { BookingManage } from "@/components/appointments/booking-manage";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { serverT } from "@/lib/i18n-server";

// A visitor's link to their appointment (#1655), from its e-mails.
export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const t = await serverT();
  return { title: t("Dein Termin", "Your appointment"), robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <BookingFrame wide footer={<PublicLegalFooter />}>
      <BookingManage token={token} />
    </BookingFrame>
  );
}
