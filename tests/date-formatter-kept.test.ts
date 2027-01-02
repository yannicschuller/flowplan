// Tables, calendars and timelines write hundreds of dates on every render:
// the formatter of a language is built once (lib/locale-tag.ts
// dateFormatter), and the texts stay what they were – the same the modules
// without Temporal write (lib/clock-date.ts).
import { test } from "node:test";
import assert from "node:assert/strict";

// Counted from before the modules are loaded: the Temporal polyfill keeps
// the constructor it finds.
let built = 0;
const Original = Intl.DateTimeFormat;
Intl.DateTimeFormat = new Proxy(Original, {
  construct(target, args, self) {
    built++;
    return Reflect.construct(target, args, self);
  },
});
const { formatDateValue, localValue, Temporal } = await import("../lib/date-values");
const { dayText } = await import("../lib/locale-tag");
const { LOCALES, localeTag } = await import("../lib/i18n");
const { formatDateValueIntl } = await import("../lib/clock-date");

const days = ["0099-02-28", "1581-12-31", "1969-12-31", "2026-01-01", "2026-02-28", "2026-03-29", "2026-09-04", "2028-02-29", "9999-12-31"];

test("the texts are the same in every language, format and zone", () => {
  for (const locale of LOCALES)
    for (const day of days)
      for (const date of ["", "long"]) {
        const options = { day: "numeric", month: date ? "long" : "short", year: "numeric" } as const;
        const tag = localeTag(locale);
        const text = formatDateValue(day, "Asia/Tokyo", { date, tag });
        // (In Chinese the polyfill lost the words of a long date: "2026/9/4".)
        if (!tag.startsWith("zh")) assert.equal(text, Temporal.PlainDate.from(day).toLocaleString(tag, options));
        assert.equal(dayText(day, tag, options), text);
        if (!date && day > "1000") assert.equal(text, formatDateValueIntl(day, "Asia/Tokyo", tag, 24));
      }
  for (const zone of ["UTC", "Europe/Berlin", "America/St_Johns", "Asia/Kathmandu", "Pacific/Kiritimati"])
    for (const value of ["2026-03-29T00:59:59Z", "2026-03-29T01:00:00Z", "2026-10-25T00:30:00Z", "2026-10-25T01:30:00Z", "2026-12-31T23:15:00+05:30", "2026-01-01T00:00:00.250Z"]) {
      const local = localValue(value, zone);
      const offset = Temporal.Instant.from(value).toZonedDateTimeISO(zone).offset;
      assert.equal(formatDateValue(value, zone, { date: "iso" }), `${local.slice(0, 10)}, ${local.slice(11, 16)} (UTC${offset})`);
      assert.equal(formatDateValue(value, zone, { date: "eu" }).slice(0, 10), local.slice(0, 10).split("-").reverse().join("."));
    }
  // A time without an offset the clocks skip, and no date at all.
  assert.match(formatDateValue("2026-03-29T02:30", "Europe/Berlin"), /02:30 \((Zeitzone prüfen|check time zone)\)$/);
  assert.equal(formatDateValue("soon"), "soon");
});

test("hundreds of dates build one formatter, not one each", () => {
  formatDateValue("2026-01-01", "Europe/Berlin", { tag: "fr" });
  formatDateValue("2026-01-01T10:00:00Z", "Europe/Berlin", { tag: "fr" });
  const before = built;
  for (let i = 0; i < 300; i++) {
    const day = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    formatDateValue(day, "Europe/Berlin", { tag: "fr" });
    formatDateValue(`${day}T10:00:00Z`, "Europe/Berlin", { tag: "fr" });
  }
  assert.ok(built - before <= 2, `${built - before} formatters built for 600 dates`);
});
