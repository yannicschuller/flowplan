"use client";
// Whom an appointment is with and what it is (#1655), on top of its pages.
import type { ReactNode } from "react";
import { Clock, MapPin, Phone, VideoCamera } from "@phosphor-icons/react";
import type { PlaceKind } from "@/modules/appointments/shared";
import { useT } from "@/modules/i18n/ui/i18n";
import { durationLabel, placeLabel } from "./labels";

export function BookingHead({ host, title, color, duration, place, back }: { host: string; title: string; color: string; duration: number; place: PlaceKind; back?: ReactNode }) {
  const t = useT();
  const PlaceIcon = { call: VideoCamera, link: VideoCamera, phone: Phone, address: MapPin }[place];
  return (
    <header className={`booking-head opt-${color}`}>
      {back}
      <p className="muted">{host}</p>
      <h1>{title}</h1>
      <p className="booking-facts">
        <span>
          <Clock size={16} aria-hidden /> {durationLabel(duration, t)}
        </span>
        <span>
          <PlaceIcon size={16} aria-hidden /> {placeLabel(place, t)}
        </span>
      </p>
    </header>
  );
}
