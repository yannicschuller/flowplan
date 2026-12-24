"use client";
// The members on a team's booking page that shows them (#1656): a name and
// a picture, or the first letter of the name.
import type { PublicPerson } from "@/modules/appointments/book";

export function BookingPeople({ page, title, people }: { page: string; title: string; people: PublicPerson[] }) {
  if (!people.length) return null;
  return (
    <section className="booking-people" aria-label={title}>
      <p className="muted">{title}</p>
      <ul>
        {people.map((p, i) => (
          <li key={i}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {p.picture ? <img src={`/api/book/picture?page=${encodeURIComponent(page)}&v=${p.picture}`} alt="" width={32} height={32} /> : <span aria-hidden>{[...p.name][0]?.toLocaleUpperCase()}</span>}
            {p.name}
          </li>
        ))}
      </ul>
    </section>
  );
}
