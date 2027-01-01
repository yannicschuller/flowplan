// Absence planner: a month of people from a database with one record per
// absence – who (a person or a text), from, until, kind. It only reads.
// Entries of one person that overlap stand below each other; the last line
// counts how many people are away per day.
(function () {
  "use strict";
  const { h, t, day } = kit;
  const COLOURS = 6;
  let month = 0;
  const collator = () => new Intl.Collator(kit.locale(), { sensitivity: "base", numeric: true });

  // One entry per person and record; a record of two people counts for both.
  function entries(rows) {
    const out = [];
    let undated = 0;
    for (const { id, values: v } of rows) {
      const start = day.read(v.start);
      if (!start) {
        undated++;
        continue;
      }
      const until = day.read(v.end);
      const entry = { id, start, end: until && until > start ? until : start, type: v.type || "" };
      const people = Array.isArray(v.person) ? v.person.filter((p) => p.name) : [];
      if (people.length) for (const p of people) out.push({ ...entry, who: p.id, name: p.name });
      else out.push({ ...entry, who: `text:${String(v.title || "").trim().toLowerCase()}`, name: String(v.title || "").trim() || t("Ohne Namen", "No name") });
    }
    return { list: out, undated };
  }
  // The rows below each other a person needs so that nothing hides.
  function lanes(list) {
    const ends = [];
    return [...list]
      .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? 1 : -1))
      .map((e) => {
        let lane = ends.findIndex((end) => end < e.start);
        if (lane < 0) lane = ends.length;
        ends[lane] = e.end;
        return { ...e, lane };
      });
  }
  const range = (e) => (e.start === e.end ? day.short(e.start) : `${day.short(e.start)} – ${day.short(e.end)}`);
  // On a narrow screen the month starts at today, not at its first day.
  let placed = null;
  function place(first) {
    if (placed === first) return;
    placed = first;
    requestAnimationFrame(() => {
      const scroll = document.querySelector(".scroll");
      if (!scroll) return void (placed = null);
      const now = scroll.querySelector(".numbers .now");
      scroll.scrollLeft = now ? now.offsetLeft - scroll.querySelector(".name").offsetWidth - 2 * now.offsetWidth : 0;
    });
  }
  const open = (e) => flowlet.openRecord("absences", e.id).catch(kit.fail);

  function person(name, list, days, colour) {
    const first = days[0];
    const laid = lanes(list);
    const height = Math.max(1, ...laid.map((e) => e.lane + 1));
    return h(
      "li",
      { key: list[0].who, class: "line", style: { "--lanes": height } },
      h("span", { class: "name" }, name),
      days.map((d, i) => h("span", { class: `cell${day.weekday(d) > 4 ? " weekend" : ""}${d === day.today() ? " now" : ""}`, "aria-hidden": "true", style: { "grid-column": i + 2 } })),
      laid.map((e) => {
        const from = Math.max(0, day.between(first, e.start));
        const to = Math.min(days.length - 1, day.between(first, e.end));
        const type = e.type || t("Abwesend", "Away");
        return h(
          "button",
          {
            key: `${e.id}${e.who}`,
            type: "button",
            class: `bar${e.start < first ? " before" : ""}${e.end > days[days.length - 1] ? " after" : ""}`,
            style: { "--c": colour(e.type), "grid-column": `${from + 2} / ${to + 3}`, "grid-row": e.lane + 1 },
            "aria-label": `${name}: ${type}, ${range(e)}`,
            title: `${type}, ${range(e)}`,
            onclick: () => open(e),
          },
          to - from > 1 ? type : "",
        );
      }),
    );
  }

  kit.start({
    source: "absences",
    // The latest first: they are the ones that count beyond 1,000 records.
    sort: [{ property: "start", direction: "desc" }],
    need: [["start"], ["person", "title"]],
    bind: {
      person: ["Person", "wer weg ist (Eigenschaft vom Typ Person)", "who is away (a person property)"],
      title: ["Name", "statt der Person: ein Name als Text", "instead of a person: a name as text"],
      start: ["Von", "erster Tag", "first day"],
      end: ["Bis", "letzter Tag; ohne ihn zählt ein Tag", "last day; without it one day counts"],
      type: ["Art", "freiwillig: Urlaub, Krank, Fortbildung …", "optional: the kind, such as holiday or sick leave"],
    },
    view({ rows, colour: known }) {
      const today = day.today();
      const now = new Date(day.ms(today));
      const first = day.of(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + month, 1));
      const length = day.between(first, day.of(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + month + 1, 1)));
      const days = Array.from({ length }, (_, i) => day.add(first, i));
      const last = days[length - 1];
      const { list, undated } = entries(rows);
      const types = [...new Set(list.map((e) => e.type))].sort(collator().compare);
      const colour = (type) => known("type", type) || `var(--kit-${(types.indexOf(type) % COLOURS) + 1})`;
      const inMonth = list.filter((e) => e.start <= last && e.end >= first);
      const people = new Map();
      for (const e of inMonth) people.set(e.who, [...(people.get(e.who) || []), e]);
      const sorted = [...people.values()].sort((a, b) => collator().compare(a[0].name, b[0].name));
      const awayOn = (d) => new Map(list.filter((e) => e.start <= d && e.end >= d).map((e) => [e.who, e.name]));
      const away = [...awayOn(today).values()].sort(collator().compare);
      const go = (n) => () => {
        month = n;
        kit.draw();
      };
      place(first);
      return [
        h(
          "div",
          { key: "bar", class: "kit-row head" },
          h("button", { type: "button", class: "kit-icon", "aria-label": t("Monat davor", "Previous month"), onclick: go(month - 1) }, "‹"),
          h("h2", { "aria-live": "polite" }, day.show(first, { month: "long", year: "numeric" })),
          h("button", { type: "button", class: "kit-icon", "aria-label": t("Monat danach", "Next month"), onclick: go(month + 1) }, "›"),
          month !== 0 && h("button", { type: "button", class: "fp-button", onclick: go(0) }, t("Heute", "Today")),
          h("p", { class: "away" }, away.length ? [h("b", null, t("Heute abwesend: ", "Away today: ")), away.slice(0, 6).join(", "), away.length > 6 ? t(` und ${away.length - 6} weitere`, ` and ${away.length - 6} more`) : ""] : t("Heute sind alle da.", "Everybody is in today.")),
        ),
        sorted.length
          ? h(
              "div",
              { key: "scroll", class: "scroll", role: "region", tabindex: "0", "aria-label": t("Monatsübersicht", "Month at a glance"), style: { "--days": length } },
              h(
                "div",
                { class: "line numbers", "aria-hidden": "true" },
                h("span", { class: "name" }),
                days.map((d) => h("span", { class: `${day.weekday(d) > 4 ? "weekend " : ""}${d === today ? "now" : ""}` }, h("small", null, day.show(d, { weekday: "narrow" })), h("b", null, String(Number(d.slice(8)))))),
              ),
              h("ul", null, sorted.map((entriesOf) => person(entriesOf[0].name, entriesOf, days, colour))),
              h(
                "div",
                { class: "line counts" },
                h("span", { class: "name" }, t("Gleichzeitig", "At once")),
                days.map((d) => {
                  const names = [...awayOn(d).values()];
                  return h("span", { class: `${day.weekday(d) > 4 ? "weekend " : ""}${names.length > 1 ? "many" : ""}`, title: names.length > 1 ? names.join(", ") : undefined }, names.length ? String(names.length) : "");
                }),
              ),
            )
          : kit.message(rows.length ? t("In diesem Monat ist niemand weg", "Nobody is away this month") : t("Noch keine Abwesenheiten", "No absences yet"), h("p", { class: "fp-muted" }, t("Neue Einträge der Datenbank erscheinen hier von selbst.", "New entries of the database show up here by themselves."))),
        sorted.length && types.some(Boolean) ? h("ul", { key: "legend", class: "legend" }, types.filter((x) => inMonth.some((e) => e.type === x)).map((x) => h("li", { style: { "--c": colour(x) } }, x || t("Ohne Art", "No kind")))) : null,
        undated ? h("p", { key: "undated", class: "fp-muted kit-small" }, undated === 1 ? t("Ein Eintrag hat keinen ersten Tag und fehlt hier.", "One entry has no first day and is missing here.") : t(`${undated} Einträge haben keinen ersten Tag und fehlen hier.`, `${undated} entries have no first day and are missing here.`)) : null,
      ];
    },
  });
})();
