import type { Metadata } from "next";
import { BookingFrame } from "@/components/appointments/booking-frame";
import { PublicLegalFooter } from "@/components/legal-footer-server";
import { ThemeOnMount } from "@/components/theme-on-mount";
import { serverT } from "@/lib/i18n-server";

// Every address under /book where nothing can be booked (#1655, #1667): a
// page that never was, one switched off, a one-time link that is used,
// held, over or withdrawn. One text for all, so none can be told apart.
export async function generateMetadata(): Promise<Metadata> {
  const t = await serverT();
  return { title: t("Hier lässt sich gerade nichts buchen", "Nothing can be booked here right now"), robots: { index: false, follow: false } };
}

export default async function NotFound() {
  const t = await serverT();
  return (
    <BookingFrame footer={<PublicLegalFooter />}>
      <ThemeOnMount />
      <h1>{t("Hier lässt sich gerade nichts buchen", "Nothing can be booked here right now")}</h1>
      <p>{t("Vielleicht stimmt die Adresse nicht ganz, oder der Link wurde schon benutzt oder ist abgelaufen.", "The address may not be quite right, or the link has been used already or has ended.")}</p>
      <p>{t("Frag am besten die Person, von der du ihn hast. Sie kann dir einen neuen schicken.", "Best ask the person who gave it to you. They can send you a new one.")}</p>
    </BookingFrame>
  );
}
