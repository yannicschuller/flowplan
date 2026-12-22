// A record's feed by day (activity, comments, history): what record-activity.tsx
// and record-history.tsx both draw.
import { useMemo, type ReactNode } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { localDay } from "@/modules/ui/ui/format";
import { compareFeed, type FeedPlace } from "@/modules/databases/record-feed";

export type FeedItem = FeedPlace & { node: ReactNode };

// The items by day, oldest first; each day under its name.
export function FeedDays({ items }: { items: FeedItem[] }) {
  const t = useT();
  const days = useMemo(() => {
    const out: { day: string; items: FeedItem[] }[] = [];
    for (const item of [...items].sort(compareFeed)) {
      const day = localDay(new Date(item.at));
      if (out.at(-1)?.day !== day) out.push({ day, items: [] });
      out.at(-1)!.items.push(item);
    }
    return out;
  }, [items]);
  const today = localDay();
  const yesterday = localDay(new Date(Date.now() - 864e5));
  const tomorrow = localDay(new Date(Date.now() + 864e5));
  const dayName = (day: string) =>
    day === today
      ? t("Heute", "Today")
      : day === yesterday
        ? t("Gestern", "Yesterday")
        : day === tomorrow
          ? t("Morgen", "Tomorrow")
          : new Date(`${day}T12:00:00`).toLocaleDateString(LOCALE_TAG, { weekday: "short", day: "numeric", month: "short", year: day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" });
  return (
    <>
      {days.map((d) => (
        <section key={d.day} className="record-feed-day" aria-label={dayName(d.day)}>
          <h4>{dayName(d.day)}</h4>
          <ul>
            {d.items.map((item) => (
              <li key={item.key}>{item.node}</li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
