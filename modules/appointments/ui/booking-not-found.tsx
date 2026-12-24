"use client";
// Every address under /book where nothing can be booked (#1655, #1667): a
// page that never was, one switched off, a one-time link that is used,
// held, over or withdrawn. One text for all, so none can be told apart.
// `data`: the operator's legal links, as src/server/booking.ts sends them.
import { z } from "zod";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { LegalFooter } from "@/modules/ui/ui/legal-footer";
import { BookingFrame } from "./booking-frame";
import { BOOKING_TEXT, BOOKING_TITLE } from "./styles";

const sent = z.object({ links: z.object({ imprint: z.string().optional(), privacy: z.string().optional() }) }).catch({ links: {} });

export function BookingNotFound({ data }: { data?: unknown }) {
  const t = useT();
  return (
    <BookingFrame footer={<LegalFooter links={sent.parse(data).links} locale={useLocale()} />}>
      <h1 className={BOOKING_TITLE}>{t("Hier lässt sich gerade nichts buchen", "Nothing can be booked here right now")}</h1>
      <p className={BOOKING_TEXT}>{t("Vielleicht stimmt die Adresse nicht ganz, oder der Link wurde schon benutzt oder ist abgelaufen.", "The address may not be quite right, or the link has been used already or has ended.")}</p>
      <p className={BOOKING_TEXT}>{t("Frag am besten die Person, von der du ihn hast. Sie kann dir einen neuen schicken.", "Best ask the person who gave it to you. They can send you a new one.")}</p>
    </BookingFrame>
  );
}
