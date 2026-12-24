// Habit tracker: a week at a time, a goal per week, streaks. All of it is
// the block's state, small enough for the home page's 4,000 bytes:
//   { h: { id: { n: name, g: days a week } }, d: { id: { "2026-12": days as bits } } }
(function () {
  "use strict";
  const { h, t, day, state } = kit;
  const MAX_HABITS = 20;
  let shown = 0;
  let settings = false;
  const habits = () => Object.entries(state.data.h || {});
  const goal = (habit) => Number(habit.g) || 7;
  const bit = (date) => 1 << (Number(date.slice(8)) - 1);
  const isDone = (id, date) => !!((state.data.d?.[id]?.[date.slice(0, 7)] || 0) & bit(date));
  const mark = (id, date, on) =>
    state.change((d) => {
      if (!d.h?.[id]) return;
      const months = ((d.d ??= {})[id] ??= {});
      const month = date.slice(0, 7);
      const bits = on ? (months[month] || 0) | bit(date) : (months[month] || 0) & ~bit(date);
      if (bits) months[month] = bits;
      else delete months[month];
    });
  const weekOf = (monday) => Array.from({ length: 7 }, (_, i) => day.add(monday, i));
  const inWeek = (id, monday) => weekOf(monday).filter((d) => isDone(id, d)).length;

  // Every day: days in a row, today counts once it is ticked. Fewer days a
  // week: weeks in a row that reached the goal, this one once it has.
  function streak(id, habit) {
    const today = day.today();
    let n = 0;
    if (goal(habit) === 7) {
      for (let d = isDone(id, today) ? today : day.add(today, -1); isDone(id, d); d = day.add(d, -1)) n++;
      return { n, text: n === 1 ? t("1 Tag in Folge", "1 day in a row") : t(`${n} Tage in Folge`, `${n} days in a row`) };
    }
    const week = day.monday(today);
    for (let w = inWeek(id, week) >= goal(habit) ? week : day.add(week, -7); inWeek(id, w) >= goal(habit); w = day.add(w, -7)) n++;
    return { n, text: n === 1 ? t("1 Woche in Folge", "1 week in a row") : t(`${n} Wochen in Folge`, `${n} weeks in a row`) };
  }

  const add = (name) => {
    if (habits().length >= MAX_HABITS) return kit.notice(t(`Mehr als ${MAX_HABITS} Gewohnheiten passen nicht hinein.`, `It holds at most ${MAX_HABITS} habits.`)), false;
    const id = kit.id();
    return state.change((d) => ((d.h ??= {})[id] = { n: name, g: 7 }));
  };
  function remove(id, habit) {
    const days = state.data.d?.[id];
    state.change((d) => {
      delete d.h?.[id];
      delete d.d?.[id];
    });
    kit.notice(t(`„${habit.n}“ mit allen Einträgen gelöscht.`, `Deleted “${habit.n}” with all its entries.`), () =>
      state.change((d) => {
        (d.h ??= {})[id] = habit;
        if (days) (d.d ??= {})[id] = days;
      }),
    );
  }
  // Entries of more than a year ago make room when the space gets short.
  const oldest = () => day.add(day.today(), -365).slice(0, 7);
  const hasOld = () => Object.values(state.data.d || {}).some((months) => Object.keys(months).some((m) => m < oldest()));
  function forgetOld() {
    const before = state.data.d;
    const limit = oldest();
    state.change((d) => {
      for (const months of Object.values(d.d || {})) for (const m of Object.keys(months)) if (m < limit) delete months[m];
    });
    kit.notice(t("Einträge von vor über einem Jahr gelöscht.", "Deleted the entries of more than a year ago."), () =>
      state.change((d) => {
        for (const [id, months] of Object.entries(before)) if (d.h?.[id]) (d.d ??= {})[id] = { ...months, ...d.d?.[id] };
      }),
    );
  }

  // The arrow keys walk through the days, as in a table.
  function arrows(e) {
    const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
    if (!step || !e.target.classList.contains("day")) return;
    const rows = [...e.currentTarget.querySelectorAll(".days")].map((r) => [...r.children]);
    const row = rows.findIndex((r) => r.includes(e.target));
    const next = rows[row + step[0]]?.[rows[row].indexOf(e.target) + step[1]];
    if (!next || next.disabled) return;
    e.preventDefault();
    next.focus();
  }

  function row([id, habit], week, today) {
    const done = week.filter((d) => isDone(id, d)).length;
    const reached = done >= goal(habit);
    const s = streak(id, habit);
    return h(
      "li",
      { key: id, class: reached ? "reached" : "" },
      h(
        "div",
        { class: "habit" },
        settings
          ? h("div", { class: "edit" }, kit.field({ value: habit.n, label: t("Name der Gewohnheit", "Name of the habit"), max: 60, onsave: (v) => state.change((d) => d.h?.[id] && (d.h[id].n = v)) }), kit.remove(t(`„${habit.n}“ löschen`, `Delete “${habit.n}”`), () => remove(id, habit)))
          : h("strong", null, habit.n),
        settings
          ? kit.select({ value: goal(habit), label: t(`Ziel für „${habit.n}“`, `Goal for “${habit.n}”`), options: [7, 6, 5, 4, 3, 2, 1].map((n) => [n, n === 7 ? t("jeden Tag", "every day") : t(`${n}× pro Woche`, `${n}× a week`)]), onpick: (v) => state.change((d) => d.h?.[id] && (d.h[id].g = Number(v))) })
          : h("small", { class: s.n ? "streak" : "fp-muted" }, s.n ? s.text : t("Noch keine Serie", "No streak yet")),
      ),
      h(
        "div",
        { class: "days", role: "group", "aria-label": habit.n },
        week.map((d) =>
          h(
            "button",
            {
              type: "button",
              class: `day${d === today ? " today" : ""}`,
              "aria-pressed": String(isDone(id, d)),
              "aria-label": `${habit.n}, ${day.show(d, { weekday: "long", day: "numeric", month: "long" })}`,
              disabled: kit.readOnly || d > today,
              onclick: () => mark(id, d, !isDone(id, d)),
            },
            isDone(id, d) ? "✓" : "",
          ),
        ),
      ),
      h("span", { class: "total", "aria-label": t(`${done} von ${goal(habit)} in dieser Woche`, `${done} of ${goal(habit)} this week`) }, `${done}/${goal(habit)}`),
    );
  }

  kit.start({
    text: (d) => Object.values(d.h || {}).map((x) => x.n).join(" · "),
    view() {
      const list = habits();
      const adder = !kit.readOnly && (settings || !list.length) && kit.adder({ key: "add", label: t("Neue Gewohnheit, zum Beispiel Spazieren", "New habit, for example a walk"), max: 60, focus: "add", onadd: add });
      if (!list.length)
        return kit.readOnly
          ? kit.message(t("Noch keine Gewohnheiten", "No habits yet"))
          : [
              kit.message(
                t("Was möchtest du regelmäßig tun?", "What would you like to do regularly?"),
                h("p", null, kit.info.context?.surface === "home" ? t("Trage eine Gewohnheit ein und hake sie Tag für Tag ab. Nur du siehst sie hier.", "Add a habit and tick it off day by day. Only you see it here.") : t("Trage eine Gewohnheit ein und hake sie Tag für Tag ab. Auf einer Seite haken alle dieselben Kästchen ab; nur für dich geht es auf der Startseite.", "Add a habit and tick it off day by day. On a page everybody ticks the same boxes; for yourself, use the home page.")),
              ),
              adder,
            ];
      const today = day.today();
      const monday = day.add(day.monday(today), shown * 7);
      const week = weekOf(monday);
      const go = (n) => () => {
        shown = n;
        kit.draw();
      };
      const range = `${day.show(week[0], { day: "numeric", month: "short" })} – ${day.show(week[6], { day: "numeric", month: "short", year: "numeric" })}`;
      return [
        h(
          "div",
          { key: "bar", class: "kit-row bar" },
          h("button", { type: "button", class: "kit-icon", "aria-label": t("Woche davor", "Previous week"), onclick: go(shown - 1) }, "‹"),
          h("h2", { "aria-live": "polite" }, shown === 0 ? t("Diese Woche", "This week") : shown === -1 ? t("Letzte Woche", "Last week") : range),
          h("button", { type: "button", class: "kit-icon", "aria-label": t("Woche danach", "Next week"), disabled: shown >= 0, onclick: go(shown + 1) }, "›"),
          shown < -1 && h("button", { type: "button", class: "fp-button", onclick: go(0) }, t("Diese Woche", "This week")),
          !kit.readOnly &&
            h(
              "button",
              {
                type: "button",
                class: "fp-button settings",
                "aria-pressed": String(settings),
                onclick() {
                  settings = !settings;
                  kit.draw();
                },
              },
              settings ? t("Fertig", "Done") : t("Bearbeiten", "Edit"),
            ),
        ),
        h(
          "div",
          { key: "grid", class: "grid", onkeydown: arrows },
          h("div", { class: "head", "aria-hidden": "true" }, h("div", { class: "names" }, week.map((d) => h("span", { class: d === today ? "today" : "" }, h("small", null, day.show(d, { weekday: "short" })), String(Number(d.slice(8))))))),
          h("ul", null, list.map((x) => row(x, week, today))),
        ),
        adder,
        kit.meter(),
        !kit.readOnly && state.used() > 0.8 && hasOld() && h("button", { key: "old", type: "button", class: "fp-button", onclick: forgetOld }, t("Einträge von vor über einem Jahr löschen", "Delete entries of more than a year ago")),
      ];
    },
  });
})();
