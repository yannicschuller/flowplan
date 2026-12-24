"use client";
// Whom an appointment is with and what it is (#1655), beside what its pages
// ask or tell.
import type { ReactNode } from "react";
import { Clock, MapPin, Phone, VideoCamera } from "@phosphor-icons/react";
import type { PlaceKind } from "@/modules/appointments/shared";
import { useT } from "@/modules/i18n/ui/i18n";
import { durationLabel, placeLabel } from "./labels";
import { BOOKING_TITLE } from "./styles";
import { TypeSwatch } from "./type-swatch";

export function BookingHead({ host, title, color, duration, place, back }: { host: string; title: string; color: string; duration: number; place: PlaceKind; back?: ReactNode }) {
  const t = useT();
  const PlaceIcon = { call: VideoCamera, link: VideoCamera, phone: Phone, address: MapPin }[place];
  return (
    <header className="flex min-w-0 flex-col items-start gap-2">
      {back}
      <p className="m-0 flex min-w-0 items-center gap-2 text-md text-secondary-text wrap-anywhere">
        <TypeSwatch color={color} />
        {host}
      </p>
      <h1 className={BOOKING_TITLE}>{title}</h1>
      <p className="m-0 mt-1 flex flex-wrap gap-x-4 gap-y-2 text-md text-secondary-text min-[56rem]:flex-col">
        <span className="inline-flex items-center gap-2">
          <Clock size={16} aria-hidden /> {durationLabel(duration, t)}
        </span>
        <span className="inline-flex items-center gap-2">
          <PlaceIcon size={16} aria-hidden /> {placeLabel(place, t)}
        </span>
      </p>
    </header>
  );
}
