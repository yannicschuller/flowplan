"use client";
// The members on a team's booking page that shows them (#1656): a name and
// a picture, or the first letter of the name.
import type { PublicPerson } from "@/modules/appointments/book";
import { BOOKING_QUIET } from "./styles";

const FACE = "display-grid size-8 flex-none place-items-center rounded-full bg-hover text-md text-secondary-text";
export function BookingPeople({ page, title, people }: { page: string; title: string; people: PublicPerson[] }) {
  if (!people.length) return null;
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={title}>
      <p className={BOOKING_QUIET}>{title}</p>
      <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-2 p-0">
        {people.map((p, i) => (
          <li key={i} className="flex min-w-0 items-center gap-2 text-md wrap-anywhere">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {p.picture ? <img className="size-8 flex-none rounded-full object-cover" src={`/api/book/picture?page=${encodeURIComponent(page)}&v=${p.picture}`} alt="" width={32} height={32} /> : <span className={FACE} aria-hidden>{[...p.name][0]?.toLocaleUpperCase()}</span>}
            {p.name}
          </li>
        ))}
      </ul>
    </section>
  );
}
