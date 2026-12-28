// The place of a booked appointment (#1655) in words: which kind it is, not
// where. The booking pages (modules/appointments) show it too; they are built
// on the meetings, so it is here. Client-safe.
import type { BookingInfo } from "@/modules/calls/meeting-bookings";

export const placeLabel = (kind: BookingInfo["place"]["kind"], t: (de: string, en: string) => string) => ({ call: t("Videoanruf", "Video call"), link: t("Videoanruf", "Video call"), phone: t("Telefon", "Phone"), address: t("Vor Ort", "In person") })[kind];
