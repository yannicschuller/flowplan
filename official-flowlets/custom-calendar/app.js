// Custom calendar: the months and years of an invented world, with the
// events of a database on them. The records hold day numbers (calendar.js)
// and, where people want to change dates in the record itself, the same date
// as year, month and day; what is typed there counts. The
// block's state is { cal: the calendar, today: the story's today }, so
// everybody on the page sees the same one. Without a database it is a
// calendar on its own. In a record of its database (the surface "record") it is
// that record's date, to be changed there.
(function () {
  "use strict";
  const { h, t, state } = kit;
  const C = calendar;
  const SOURCE = "events";
  const COLOURS = 6;
  // From here on the names of years fold up and get a search field.
  const MANY = 8;

  // What is open on this screen; none of it is stored.
  let list = null;
  let missing = [];
  let view = "month";
  let shown = null; // { year, month } once somebody went somewhere
  let selected = null; // the day whose panel is open
  let cursor = null; // the day the arrow keys stand on
  let going = null; // "Go to a date"
  let moving = null; // the event whose date is being changed
  let draft = null; // the settings while they are open
  let dragged = null;
  let namesOpen = false; // the long list of named years
  let namesFound = null; // those the search found, null: all
  let busy = false;
  let writing = false; // typed dates on their way into the other properties
  const written = new Map(); // id → what was written last, never tried twice

  let cal = null;
  let calOf = null;
  // Made again only when the state has another one.
  function current() {
    if (calOf !== state.data.cal) {
      calOf = state.data.cal;
      cal = C.make(calOf);
    }
    return cal;
  }
  const storyToday = () => C.read(state.data.today);
  const live = () => !!list && !missing.length && !list.error;
  const canChange = () => live() && kit.can("records.update");
  const canCreate = () => live() && kit.can("records.create");
  const quoted = (text) => t(`„${text}“`, `“${text}”`);
  const count = (n, one, many) => (n === 1 ? one : many.replace("#", kit.number(n)));
  const button = (text, onclick, more) => h("button", { type: "button", class: "fp-button", onclick, ...more }, text);
  // Enter in a field; without its default, or it would press the button that
  // gets the focus next.
  const enter = (e) => e.key === "Enter" && e.target.localName === "input" && (e.preventDefault(), true);
  const go = (at) => {
    shown = at;
    selected = null;
    cursor = null;
    kit.draw();
  };
  const monthName = (at) => C.heading(cal, at);

  // ---- Calendars to start with ----
  const presets = () => [
    {
      id: "moons",
      name: t("Zwölf Monde", "Twelve moons"),
      hint: t("6 Tage je Woche, 12 Monate mit 30 Tagen", "6 days a week, 12 months of 30 days"),
      cal: {
        week: t("Sonnentag,Mondtag,Feuertag,Wassertag,Waldtag,Steintag", "Sunday,Moonday,Fireday,Waterday,Woodday,Stoneday").split(","),
        start: 0,
        months: t("Eismond,Taumond,Regenmond,Blütenmond,Wiesenmond,Sonnenmond,Heumond,Erntemond,Fruchtmond,Laubmond,Nebelmond,Sturmmond", "Icemoon,Thawmoon,Rainmoon,Bloommoon,Meadowmoon,Sunmoon,Haymoon,Harvestmoon,Fruitmoon,Leafmoon,Mistmoon,Stormmoon")
          .split(",")
          .map((n) => ({ n, d: 30 })),
        first: 1,
        era: t("im Ersten Zeitalter", "of the First Age"),
        before: "",
        format: [
          { p: "weekday", a: ", " },
          { p: "day", s: t("dot", "plain"), a: " " },
          { p: "month", a: t(", Jahr ", ", year ") },
          { p: "year", a: " " },
          { p: "era" },
        ],
      },
    },
    {
      id: "tendays",
      name: t("Zehntage", "Tendays"),
      hint: t("10 Tage je Woche, 15 Monate mit 40 Tagen", "10 days a week, 15 months of 40 days"),
      cal: {
        week: Array.from({ length: 10 }, (_, i) => `${i + 1}-ten`),
        start: 0,
        months: Array.from({ length: 15 }, (_, i) => ({ n: i ? t(`Monat ${i + 1}`, `Month ${i + 1}`) : "Tethmarifrin", d: 40 })),
        first: 1,
        era: "",
        before: "",
        format: [
          { p: "weekdayNumber", a: "-ten of " },
          { p: "week", s: "th", a: ", " },
          { p: "month", a: t(", Jahr ", ", year ") },
          { p: "year" },
        ],
      },
    },
  ];
  const presetButtons = (pick) =>
    h(
      "div",
      { class: "presets" },
      presets().map((p) => h("button", { type: "button", class: "preset", onclick: () => pick(p) }, h("strong", null, p.name), h("span", { class: "fp-muted" }, p.hint), h("span", null, C.format(C.make(p.cal), 0)))),
    );

  // ---- Events ----
  function events() {
    if (!live()) return { dated: [], undated: [], types: [] };
    const dated = [];
    const undated = [];
    for (const { id, values: v } of list.rows) {
      const { start, wrong } = C.resolve(cal, v, linked());
      const event = { id, title: String(v.title || "").trim() || t("Ohne Titel", "Untitled"), type: v.category || "", start, wrong, values: v };
      if (event.start === null) undated.push(event);
      else {
        // A date changed in the record takes the last day along.
        const last = C.read(v.end);
        const end = last === null ? null : last + start - (C.read(v.day) ?? start);
        dated.push({ ...event, end: end !== null && end > event.start ? end : event.start });
      }
    }
    const types = [...new Set([...dated, ...undated].map((e) => e.type))].filter(Boolean).sort(new Intl.Collator(kit.locale(), { numeric: true }).compare);
    return { dated, undated, types };
  }
  let types = [];
  const colour = (type) => (type ? list.colour("category", type) || `var(--kit-${(types.indexOf(type) % COLOURS) + 1})` : "var(--fp-accent)");
  const openRecord = (id) => flowlet.openRecord(SOURCE, id).catch(kit.fail);
  // The day numbers, and with them the date as numbers and as text where
  // they are wanted.
  const LINKED = ["year", "era", "month", "dayOfMonth", "week", "weekday"];
  const linked = () => LINKED.filter((k) => mapped(k) && (k !== "era" || C.parts(cal, 0).era));
  // Eras the record's select has no option for: written as empty, so that
  // everything else still gets there.
  const lost = new Set();
  const part = (k, start) => {
    const value = C.parts(cal, start)[k];
    return k === "era" && lost.has(value) ? null : value;
  };
  async function withoutEra(change, write) {
    try {
      return await write(change);
    } catch (error) {
      if (!change.era) throw error;
      const answer = await write({ ...change, era: null });
      lost.add(change.era);
      return answer;
    }
  }
  const values = (start, end) => ({ day: start, ...Object.fromEntries(linked().map((k) => [k, part(k, start)])), ...(end !== null && mapped("end") ? { end } : {}), ...(mapped("dateText") ? { dateText: kit.clip(C.period(cal, start, end ?? start), 480) } : {}), ...(mapped("shortText") ? { shortText: kit.clip(C.period(cal, start, end ?? start, C.short), 480) } : {}), ...(mapped("thirdText") ? { thirdText: kit.clip(C.period(cal, start, end ?? start, C.third), 480) } : {}) });
  const mapped = (property) => !!kit.info.bindings[SOURCE]?.properties.includes(property);

  // Shown at once, taken back when Flowplan refuses it.
  async function update(id, change) {
    const row = list.rows.find((r) => r.id === id);
    if (!row) return;
    const before = Object.fromEntries(Object.keys(change).map((k) => [k, row.values[k] ?? null]));
    list.open.set(id, { ...list.open.get(id), ...change });
    Object.assign(row.values, change);
    kit.draw();
    try {
      await withoutEra(change, async (values) => {
        await flowlet.records.update(SOURCE, id, values);
        if (values === change) return;
        const now = list.rows.find((r) => r.id === id);
        if (now) now.values.era = null;
      });
    } catch (error) {
      const now = list.rows.find((r) => r.id === id);
      if (now) Object.assign(now.values, before);
      throw error;
    } finally {
      list.open.delete(id);
      kit.draw();
    }
    return before;
  }
  async function place(event, start, end) {
    // An end the record does not have is only written when it is one.
    const stored = list.rows.find((r) => r.id === event.id)?.values.end;
    const last = end > start || C.read(stored) !== null ? end : null;
    if (start === event.start && end === event.end && !event.wrong) return;
    try {
      const before = await update(event.id, values(start, last));
      kit.notice(`${kit.clip(event.title, 60)}: ${C.period(cal, start, end)}`, () => update(event.id, before).catch(kit.fail));
    } catch (error) {
      kit.fail(error);
    }
  }
  async function create(title, n) {
    try {
      const answer = await withoutEra({ title, ...values(n, null) }, (values) => flowlet.records.create(SOURCE, values));
      const record = answer?.record ?? answer;
      if (record?.id && !list.rows.some((r) => r.id === record.id)) list.rows.push({ id: record.id, values: { ...record.values } });
      kit.notice(t(`${quoted(kit.clip(title, 60))} eingetragen: ${C.format(cal, n)}`, `Added ${quoted(kit.clip(title, 60))}: ${C.format(cal, n)}`));
      return record?.id;
    } catch (error) {
      kit.fail(error);
    }
  }
  async function addAndOpen(e, n) {
    const field = e.currentTarget.parentElement.querySelector("input");
    const title = field.value.trim();
    if (!title) return field.focus();
    field.value = "";
    const id = await create(title, n);
    if (id) openRecord(id);
  }
  function setToday(n) {
    const before = state.data.today;
    const put = (value) => state.change((d) => (value === undefined || value === null ? delete d.today : (d.today = value)));
    if (put(n)) kit.notice(n === null ? t("Die Geschichte hat kein Heute mehr.", "The story has no today any more.") : t(`Heute in der Geschichte: ${C.format(cal, n)}`, `The story's today: ${C.format(cal, n)}`), () => put(before));
  }

  // ---- A date in three fields ----
  // value: { year, month, day } as the calendar counts, with the year as it
  // is written (number, era). What is typed may be missing or not exist.
  const typed = (e) => (e.target.value === "" ? "" : Number(e.target.value));
  function toFields(n) {
    const date = C.toDate(cal, n);
    const { number, key } = C.shown(cal, date.year);
    return { ...date, number, era: key };
  }
  const inYear = (value, change) => {
    const next = { ...value, ...change };
    return moved({ ...next, year: C.yearOf(cal, next.number, next.era) });
  };
  const dateFields = (label, value, onchange, focus) =>
    h(
      "div",
      { class: "date", role: "group", "aria-label": label },
      C.byWeek(cal)
        ? weekFields(value, onchange, focus)
        : h("label", null, h("span", null, t("Tag", "Day")), h("input", { class: "fp-input", type: "number", min: 1, max: cal.months[value.month].days, value: value.day, "data-focus": focus, oninput: (e) => onchange({ ...value, day: typed(e) }) })),
      h(
        "label",
        { class: "wide" },
        h("span", null, t("Monat", "Month")),
        h("select", { class: "kit-select", value: value.month, onchange: (e) => onchange(moved({ ...value, month: Number(e.target.value) })) }, cal.months.map((m, i) => h("option", { value: i }, m.name))),
      ),
      h("label", null, h("span", null, t("Jahr", "Year")), h("input", { class: "fp-input", type: "number", value: value.number, oninput: (e) => onchange(inYear(value, { number: typed(e) })) })),
      cal.eras?.length > 1 && h("label", null, h("span", null, t("Zeitalter", "Era")), h("select", { class: "kit-select", value: value.era, onchange: (e) => onchange(inYear(value, { era: Number(e.target.value) })) }, cal.eras.map((x) => h("option", { value: x.key }, x.name)))),
    );
  // "2-ten of 3rd": the weekday and the week of the month instead of the day.
  function weekFields(value, onchange, focus) {
    const { style } = cal.format.find((f) => f.piece === "week");
    const weeks = Math.max(value.week, Number.isInteger(value.year) ? C.rows(cal, value).length : 0);
    const pick = (label, key, options, more) =>
      h(
        "label",
        null,
        h("span", null, label),
        h("select", { class: "kit-select", value: value[key], ...more, onchange: (e) => { const next = { ...value, [key]: Number(e.target.value) }; onchange({ ...next, day: C.dayAt(cal, next) }); } }, options.map(([v, name]) => h("option", { value: v }, name))),
      );
    return [
      pick(t("Wochentag", "Weekday"), "weekday", cal.week.map((name, i) => [i, name]), { "data-focus": focus }),
      pick(t("Woche", "Week"), "week", Array.from({ length: weeks }, (_, i) => [i + 1, C.numeral(i + 1, style)])),
    ];
  }
  // In another month or year the weekday and week stay, as far as it has them.
  function moved(value) {
    if (!C.byWeek(cal)) return value;
    const day = C.dayAt(cal, value, true);
    const n = day === null ? null : C.toNumber(cal, { ...value, day });
    return n === null ? { ...value, day } : { ...value, day, weekday: C.toDate(cal, n).weekday, week: C.toDate(cal, n).week };
  }
  const noDate = (value) => {
    const month = cal.months[value.month];
    if (!Number.isInteger(value.number)) return t("Das Jahr fehlt noch.", "The year is still missing.");
    if (value.year === null) {
      const name = cal.eras?.find((e) => e.key === value.era)?.name ?? "";
      return t(`Das Jahr ${value.number} gibt es in ${quoted(name)} nicht.`, `${quoted(name)} has no year ${value.number}.`);
    }
    if (C.byWeek(cal) && value.day === null) return t(`Diesen Tag gibt es nicht: In ${month.name} hat Woche ${value.week} kein ${quoted(cal.week[value.weekday])}.`, `There is no such day: week ${value.week} of ${month.name} has no ${quoted(cal.week[value.weekday])}.`);
    return t(`Dieses Datum gibt es nicht: ${month.name} hat ${month.days} Tage.`, `There is no such date: ${month.name} has ${month.days} days.`);
  };

  // ---- One event in a list, with its date to change ----
  function startMoving(event, around) {
    const start = event.start ?? around;
    moving = { id: event.id, start: toFields(start), end: toFields(event.end ?? start), length: (event.end ?? start) - start };
    kit.focus("move-day");
    kit.draw();
  }
  function moveForm(event) {
    const start = C.toNumber(cal, moving.start);
    const end = mapped("end") ? C.toNumber(cal, moving.end) : start !== null && event.start !== null ? start + event.end - event.start : start;
    const wrong = start === null ? noDate(moving.start) : end === null ? noDate(moving.end) : end < start ? t("Der letzte Tag liegt vor dem ersten.", "The last day is before the first.") : null;
    const save = () => {
      if (wrong) return;
      moving = null;
      kit.focus(`event-${event.id}`);
      place(event, start, end);
      kit.draw();
    };
    return h(
      "div",
      {
        class: "move",
        onkeydown(e) {
          if (enter(e)) save();
          if (e.key !== "Escape") return;
          e.stopPropagation();
          moving = null;
          kit.focus(`event-${event.id}`);
          kit.draw();
        },
      },
      h("div", { class: "both" }, h("div", { class: "from" }, h("span", { class: "fp-muted kit-small" }, mapped("end") ? t("Erster Tag", "First day") : t("Datum", "Date")), dateFields(t("Erster Tag", "First day"), moving.start, (v) => {
        // The end goes along, so the event keeps its length.
        const now = C.toNumber(cal, v);
        if (now !== null) moving.end = toFields(now + moving.length);
        moving.start = v;
        kit.draw();
      }, "move-day")),
      mapped("end") &&
        h("div", { class: "from" }, h("span", { class: "fp-muted kit-small" }, t("Letzter Tag", "Last day")), dateFields(t("Letzter Tag", "Last day"), moving.end, (v) => {
          moving.end = v;
          const last = C.toNumber(cal, v);
          if (start !== null && last !== null) moving.length = Math.max(0, last - start);
          kit.draw();
        }))),
      h("p", { role: "status", class: wrong ? "wrong" : "" }, wrong || C.period(cal, start, end)),
      h("div", { class: "kit-row" }, button(t("Datum speichern", "Save date"), save, { class: "fp-button primary", disabled: !!wrong }), button(t("Abbrechen", "Cancel"), () => ((moving = null), kit.focus(`event-${event.id}`), kit.draw()))),
    );
  }
  const eventItem = (event, around) =>
    h(
      "li",
      { key: event.id, style: { "--c": colour(event.type) } },
      h(
        "div",
        { class: "event" },
        h("button", { type: "button", class: "title", title: t("Eintrag öffnen", "Open the record"), onclick: () => openRecord(event.id) }, event.title),
        event.type && h("small", { class: "fp-muted" }, event.type),
        event.end > event.start && h("small", { class: "fp-muted" }, C.period(cal, event.start, event.end)),
        canChange() && moving?.id !== event.id && button(t("Datum ändern", "Change date"), () => startMoving(event, around), { "aria-label": t(`Datum von ${quoted(event.title)} ändern`, `Change the date of ${quoted(event.title)}`), "data-focus": `event-${event.id}` }),
      ),
      moving?.id === event.id && canChange() && moveForm(event),
    );

  // ---- In a record: its date ----
  // Typed numbers go into its other properties at once, as in the calendar.
  const inRecord = () => kit.info?.context?.surface === "record";
  function record() {
    if (!current()) return h("p", { class: "fp-muted" }, t("Das Datum des Kalenders steht hier, sobald der Kalender in seiner Ansicht eingerichtet ist.", "The calendar's date shows here once the calendar is set up in its view."));
    if (!list || missing.length || list.error || !list.rows.length) return source();
    const found = events();
    const event = found.dated[0] ?? found.undated[0];
    const name = t("Datum", "Date");
    return [
      h(
        "div",
        { key: "date", class: "event in-record" },
        h("span", { class: "fp-muted" }, name),
        h("strong", { role: "status" }, event.start === null ? t("Noch keines", "None yet") : C.period(cal, event.start, event.end)),
        canChange() && moving?.id !== event.id && button(event.start === null ? t("Datum setzen", "Set date") : t("Datum ändern", "Change date"), () => startMoving(event, storyToday() ?? 0), { "data-focus": `event-${event.id}` }),
      ),
      moving?.id === event.id && canChange() && moveForm(event),
      ...(moving ? [] : outdated(found.dated)),
    ];
  }

  // ---- The month ----
  function select(n, focus) {
    if (focus) kit.focus(focus);
    selected = n;
    cursor = n;
    moving = null;
    // A finger wants to see the day first, not the keyboard.
    if (n !== null && !focus && canCreate() && matchMedia("(pointer: fine)").matches) kit.focus("new");
    kit.draw();
  }
  function close() {
    kit.focus(`day-${selected}`);
    select(null);
  }
  function moveCursor(n) {
    if (Math.abs(n) > C.LIMITS.day) return;
    const { year, month } = C.toDate(cal, n);
    shown = { year, month };
    cursor = n;
    if (selected !== null) selected = null;
    kit.focus(`day-${n}`);
    kit.draw();
  }
  function keys(e, n) {
    const width = cal.week.length;
    const at = C.weekday(cal, n);
    const { year, month, day } = C.toDate(cal, n);
    const page = (by) => {
      const to = C.addMonths(cal, { year, month }, by);
      return C.firstOf(cal, to) + Math.min(day, cal.months[to.month].days) - 1;
    };
    const target = { ArrowLeft: () => n - 1, ArrowRight: () => n + 1, ArrowUp: () => n - width, ArrowDown: () => n + width, Home: () => n - at, End: () => n - at + width - 1, PageUp: () => page(-1), PageDown: () => page(1) }[e.key];
    if (!target || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    moveCursor(target());
  }
  function panel(n, dated) {
    const here = dated.filter((e) => e.start <= n && e.end >= n);
    const isToday = storyToday() === n;
    return h(
      "tr",
      { key: "panel", class: "panel" },
      h(
        "td",
        { colspan: cal.week.length },
        h(
          "section",
          {
            "aria-label": C.format(cal, n),
            onkeydown: (e) => e.key === "Escape" && close(),
          },
          h("header", null, h("h3", null, C.format(cal, n)), h("small", { class: "fp-muted" }, t(`Tagesnummer ${n}`, `Day number ${n}`)), kit.remove(t("Schließen", "Close"), close)),
          here.length ? h("ul", { class: "events" }, here.map((e) => eventItem(e, n))) : list && live() ? h("p", { class: "fp-muted kit-small" }, t("Noch kein Ereignis an diesem Tag.", "No event on this day yet.")) : null,
          canCreate() && h("div", { class: "add" }, kit.adder({ label: t("Neues Ereignis", "New event"), max: 200, focus: "new", onadd: (title) => void create(title, n) }), button(t("Hinzufügen und öffnen", "Add and open"), (e) => addAndOpen(e, n), { title: t("Der Eintrag öffnet sich, für seine anderen Eigenschaften und seinen Inhalt", "Opens the record, for its other properties and its content") })),
          !kit.readOnly && h("div", { class: "kit-row" }, isToday ? button(t("Nicht mehr das Heute der Geschichte", "No longer the story's today"), () => setToday(null)) : button(t("Als Heute der Geschichte setzen", "Set as the story's today"), () => setToday(n))),
        ),
      ),
    );
  }
  function dayCell(n, width, laid, focusable) {
    if (n === null) return h("td", { class: "off" });
    const d = C.toDate(cal, n);
    const here = laid.filter((e) => e.start <= n && e.end >= n);
    const isToday = storyToday() === n;
    const slots = Array.from({ length: Math.min(cal.lanes, Math.max(0, ...here.map((e) => e.lane + 1))) }, (_, lane) => here.find((e) => e.lane === lane));
    const more = here.filter((e) => e.lane >= cal.lanes).length;
    const label = [C.format(cal, n), isToday && t("heute in der Geschichte", "the story's today"), here.length && `${count(here.length, t("1 Ereignis", "1 event"), t("# Ereignisse", "# events"))}: ${here.map((e) => e.title).join(", ")}`].filter(Boolean).join(". ");
    return h(
      "td",
      {
        class: `day${isToday ? " now" : ""}${selected === n ? " open" : ""}`,
        "aria-selected": selected === n ? "true" : "false",
        ondragover(e) {
          if (!dragged) return;
          e.preventDefault();
          e.currentTarget.classList.add("over");
        },
        ondragleave: (e) => e.currentTarget.contains(e.relatedTarget) || e.currentTarget.classList.remove("over"),
        ondrop(e) {
          e.preventDefault();
          e.currentTarget.classList.remove("over");
          if (dragged) place(dragged.event, dragged.event.start + n - dragged.from, dragged.event.end + n - dragged.from);
          dragged = null;
        },
      },
      h("button", { type: "button", class: "number", tabindex: n === focusable ? "0" : "-1", "data-focus": `day-${n}`, "aria-label": label, "aria-expanded": selected === n ? "true" : "false", onclick: () => (selected === n ? close() : select(n)), onkeydown: (e) => keys(e, n) }, h("span", null, String(d.day))),
      // For the mouse and the eye: the day's label and panel have them too.
      slots.length > 0 &&
        h(
          "div",
          { class: "chips", "aria-hidden": "true" },
          slots.map((e) =>
            e
              ? h(
                  "div",
                  {
                    key: e.id,
                    class: `chip${e.start < n ? " before" : ""}${e.end > n ? " after" : ""}${cal.wrap && e.start === e.end ? " whole" : ""}`,
                    style: { "--c": colour(e.type) },
                    title: e.title,
                    draggable: canChange() ? "true" : undefined,
                    ondragstart(event) {
                      dragged = { event: e, from: n };
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", e.title);
                    },
                    ondragend: () => (dragged = null),
                    onclick: () => openRecord(e.id),
                  },
                  // Written once per row, across all its days there.
                  e.start === n || d.weekday === 0 || d.day === 1 ? h("span", { style: { "--run": Math.min(e.end - n + 1, width - d.weekday, cal.months[d.month].days - d.day + 1) } }, e.title) : "\u00a0",
                )
              : h("div", { class: "chip none" }, "\u00a0"),
          ),
          more > 0 && h("small", null, t(`+${more} weitere`, `+${more} more`)),
        ),
    );
  }
  // On a narrow screen a long week starts at the story's today.
  let placed = null;
  function scrollToToday(at) {
    const key = `${at.year}/${at.month}`;
    if (placed === key) return;
    placed = key;
    requestAnimationFrame(() => {
      const scroll = document.querySelector(".scroll");
      const now = scroll?.querySelector("td.now");
      if (scroll) scroll.scrollLeft = now ? now.offsetLeft - now.offsetWidth : 0;
    });
  }
  function month(at, dated) {
    const rows = C.rows(cal, at);
    const first = C.firstOf(cal, at);
    const last = first + cal.months[at.month].days - 1;
    const inside = (n) => n !== null && n >= first && n <= last;
    const focusable = [cursor, selected, storyToday(), first].find(inside);
    scrollToToday(at);
    return h(
      "div",
      { key: "month", class: `scroll${cal.week.length > 7 ? " long" : ""}`, style: { "--week": cal.week.length } },
      h(
        "table",
        { role: "grid", "aria-label": monthName(at) },
        h("thead", { key: "head" }, h("tr", null, cal.week.map((name) => h("th", { scope: "col", title: name }, name)))),
        h(
          "tbody",
          { key: "body" },
          rows.map((row, i) => {
            const days = row.filter((n) => n !== null);
            const laid = C.lanes(dated, days[0], days[days.length - 1], cal.wrap);
            return [h("tr", { key: `week-${i}` }, row.map((n) => dayCell(n, row.length, laid, focusable))), selected !== null && days.includes(selected) && panel(selected, dated)];
          }),
        ),
      ),
    );
  }

  // ---- The year ----
  function year(at, dated) {
    const first = C.firstOf(cal, { year: at.year, month: 0 });
    const busyDays = new Map();
    for (const e of dated) for (let n = Math.max(first, e.start); n <= Math.min(first + cal.length - 1, e.end); n++) busyDays.set(n, busyDays.has(n) ? "mixed" : colour(e.type));
    return h(
      "ul",
      { key: "year", class: "year" },
      cal.months.map((m, i) => {
        const from = first + m.offset;
        const events = dated.filter((e) => e.start < from + m.days && e.end >= from).length;
        const facts = `${count(m.days, t("1 Tag", "1 day"), t("# Tage", "# days"))}${events ? `, ${count(events, t("1 Ereignis", "1 event"), t("# Ereignisse", "# events"))}` : ""}`;
        return h(
          "li",
          null,
          h(
            "button",
            {
              type: "button",
              onclick() {
                view = "month";
                kit.focus("title");
                go({ year: at.year, month: i });
              },
            },
            h("strong", null, m.name),
            h("small", { class: "fp-muted" }, facts),
            h(
              "span",
              { class: "mini", "aria-hidden": "true", style: { "--week": cal.week.length } },
              C.rows(cal, { year: at.year, month: i })
                .flat()
                .map((n) => {
                  const mark = n === null ? null : busyDays.get(n);
                  return h("span", { class: `${n === null ? "off" : ""}${mark ? " has" : ""}${n !== null && n === storyToday() ? " now" : ""}`, style: mark ? { "--c": mark === "mixed" ? "var(--fp-text)" : mark } : undefined });
                }),
            ),
          ),
        );
      }),
    );
  }

  // ---- Go to a date, which also converts dates and day numbers ----
  function goPanel() {
    const n = C.toNumber(cal, going.date);
    const show = () => {
      if (n === null) return;
      const { year: y, month: m } = C.toDate(cal, n);
      view = "month";
      shown = { year: y, month: m };
      going = null;
      select(n, `day-${n}`);
    };
    return h(
      "section",
      { key: "go", class: "fp-card go", "aria-label": t("Zu einem Datum", "Go to a date"), onkeydown: (e) => (enter(e) ? show() : e.key === "Escape" && toggleGo()) },
      h("p", { class: "fp-muted kit-small" }, t("Trage ein Datum oder eine Tagesnummer ein, das andere rechnet mit. Tag 0 ist der erste Tag des Kalenders, davor zählt es ins Minus.", "Fill in a date or a day number, the other one follows. Day 0 is the calendar's first day, earlier days are negative.")),
      h(
        "div",
        { class: "kit-row pair" },
        dateFields(t("Datum", "Date"), going.date, (date) => {
          const number = C.toNumber(cal, date);
          going = { date, number: number ?? "" };
          kit.draw();
        }, "go"),
        h("span", { class: "equals fp-muted", "aria-hidden": "true" }, "="),
        h(
          "div",
          { class: "date" },
          h("label", null, h("span", null, t("Tagesnummer", "Day number")), h("input", {
            class: "fp-input number-field",
            type: "number",
            step: 1,
            value: going.number,
            oninput(e) {
              const number = typed(e);
              const usable = Number.isInteger(number) && C.read(number) !== null;
              going = { date: usable ? toFields(number) : { ...going.date, day: "" }, number };
              kit.draw();
            },
          })),
        ),
      ),
      h("p", { role: "status", class: n === null ? "wrong" : "result" }, n === null ? (going.date.day === "" ? t("Tag, Monat und Jahr gehören dazu.", "A day, a month and a year are needed.") : noDate(going.date)) : C.format(cal, n)),
      h("div", { class: "kit-row" }, button(t("Im Kalender zeigen", "Show in the calendar"), show, { class: "fp-button primary", disabled: n === null }), !kit.readOnly && button(t("Als Heute der Geschichte setzen", "Set as the story's today"), () => setToday(n), { disabled: n === null }), button(t("Schließen", "Close"), toggleGo)),
    );
  }
  function toggleGo() {
    if (going) {
      going = null;
      kit.focus("open-go");
    } else {
      const n = selected ?? storyToday() ?? C.firstOf(cal, place0());
      going = { date: toFields(n), number: n };
      kit.focus("go");
    }
    kit.draw();
  }

  // ---- Settings ----
  const pieces = () => ({
    day: t("Tag des Monats", "Day of the month"),
    weekday: t("Name des Wochentags", "Name of the weekday"),
    weekdayNumber: t("Nummer des Wochentags", "Number of the weekday"),
    week: t("Woche des Monats", "Week of the month"),
    month: t("Name des Monats", "Name of the month"),
    monthNumber: t("Nummer des Monats", "Number of the month"),
    year: t("Jahr", "Year"),
    yearName: t("Name des Jahres", "Name of the year"),
    era: t("Zeitalter", "Era"),
  });
  const wrongText = ([code, i]) =>
    ({
      week: t("Eine Woche braucht mindestens einen Tag.", "A week needs at least one day."),
      months: t("Ein Jahr braucht mindestens einen Monat.", "A year needs at least one month."),
      weekday: t(`Wochentag ${i + 1} hat noch keinen Namen.`, `Weekday ${i + 1} has no name yet.`),
      month: t(`Monat ${i + 1} hat noch keinen Namen.`, `Month ${i + 1} has no name yet.`),
      days: t(`Monat ${i + 1} braucht 1 bis ${C.LIMITS.days} Tage.`, `Month ${i + 1} needs 1 to ${C.LIMITS.days} days.`),
      first: t("Das erste Jahr muss eine ganze Zahl sein.", "The first year must be a whole number."),
      namedYear: t(`Der Name in Zeile ${i + 1} braucht ein Jahr.`, `The name in line ${i + 1} needs a year.`),
      yearName: t(`Das Jahr ${draft.years?.[i]?.y} hat noch keinen Namen.`, `Year ${draft.years?.[i]?.y} has no name yet.`),
      yearTwice: t(`Das Jahr ${draft.years?.[i]?.y} steht zweimal da.`, `Year ${draft.years?.[i]?.y} is there twice.`),
      era: t(`Zeitalter ${i + 1} hat noch keinen Namen.`, `Era ${i + 1} has no name yet.`),
      eraFrom: t(`Zeitalter ${i + 1} braucht ein erstes Jahr.`, `Era ${i + 1} needs a first year.`),
      eraTo: t(`Zeitalter ${i + 1} braucht ein letztes Jahr, weil ein anderes folgt.`, `Era ${i + 1} needs a last year, because another one follows.`),
      format: t("Das Datum braucht mindestens ein Stück.", "The date needs at least one piece."),
    })[code] || t("Der Kalender ist noch nicht vollständig.", "The calendar is not complete yet.");
  // Each change is a function of the draft, drawn at once.
  const edit = (change) => {
    change(draft);
    draft.start = Math.min(draft.start, Math.max(0, draft.week.length - 1));
    kit.draw();
  };
  const input = (label, value, onchange, more) => h("input", { class: "fp-input", "aria-label": label, value, autocomplete: "off", maxlength: 60, oninput: (e) => edit((d) => onchange(d, e.target.type === "number" ? typed(e) : e.target.value)), ...more });
  const icon = (label, sign, onclick, more) => h("button", { type: "button", class: "kit-icon", "aria-label": label, title: label, onclick, ...more }, sign);
  const swap = (items, i, by) => ([items[i], items[i + by]] = [items[i + by], items[i]]);
  // The arrow that moved something goes along with it, as far as it can.
  const order = (what, key, i, items) => {
    const last = items.length - 1;
    const move = (by) => () => {
      const to = i + by;
      kit.focus(`${key}-${(by < 0 && to > 0) || to === last ? "up" : "down"}-${to}`);
      edit((d) => swap(d[key], i, by));
    };
    return [
      icon(t(`${what} nach oben`, `Move ${what} up`), "↑", move(-1), { disabled: i === 0, "data-focus": `${key}-up-${i}` }),
      icon(t(`${what} nach unten`, `Move ${what} down`), "↓", move(1), { disabled: i === last, "data-focus": `${key}-down-${i}` }),
    ];
  };

  // What saving does to the dates that are there: said before it happens.
  function consequences(next, dated) {
    if (!cal || !next) return [];
    // Dates that are in the record as year, month and day stay as written.
    const after = (e) => C.resolve(next, e.values, linked()).start ?? e.start;
    const moved = dated.filter((e) => C.shifts(cal, next, e.start, after(e)));
    const free = linked().some((k) => k !== "era");
    const lines = [];
    if (moved.length) {
      const e = moved[0];
      lines.push(
        free ? t(
          `${moved.length === 1 ? "1 Ereignis bekommt" : `${kit.number(moved.length)} Ereignisse bekommen`} ein anderes Datum, zum Beispiel ${quoted(kit.clip(e.title, 60))}: bisher ${C.format(cal, e.start)}, danach ${C.format(next, after(e))}.`,
          `${moved.length === 1 ? "1 event gets" : `${kit.number(moved.length)} events get`} another date, for example ${quoted(kit.clip(e.title, 60))}: ${C.format(cal, e.start)} until now, ${C.format(next, after(e))} afterwards.`,
        ) : t(
          `Die Tagesnummern bleiben, deshalb ${moved.length === 1 ? "bekommt 1 Ereignis" : `bekommen ${kit.number(moved.length)} Ereignisse`} ein anderes Datum, zum Beispiel ${quoted(kit.clip(e.title, 60))}: bisher ${C.format(cal, e.start)}, danach ${C.format(next, e.start)}.`,
          `Day numbers stay the same, so ${moved.length === 1 ? "1 event gets" : `${kit.number(moved.length)} events get`} another date, for example ${quoted(kit.clip(e.title, 60))}: ${C.format(cal, e.start)} until now, ${C.format(next, e.start)} afterwards.`,
        ),
      );
    } else if (!free && [0, cal.length, -1, cal.length * 7 + 3].some((n) => C.shifts(cal, next, n)))
      lines.push(t("Die Tagesnummern bleiben. Ereignisse, die in einer Datenbank stehen, zeigen danach ein anderes Datum.", "Day numbers stay the same. Events kept in a database will show another date afterwards."));
    const n = storyToday();
    if (n !== null && C.shifts(cal, next, n)) lines.push(t(`Das Heute der Geschichte ist danach: ${C.format(next, n)}.`, `The story's today will be: ${C.format(next, n)}.`));
    return lines;
  }
  // The settings as a text, to have the same calendar in another block too: on
  // a page and as a view of the database, say. Only what a calendar knows is
  // taken from a pasted one.
  function pasted(value) {
    try {
      const { week, start, months, first, era, before, format, years, eras, zero, short, third, show, wrap } = JSON.parse(value);
      const next = { week, start, months, first, era, before, format, ...(years ? { years } : {}), ...(eras ? { eras, zero } : {}), ...(short ? { short } : {}), ...(third ? { third } : {}), ...(show ? { show } : {}), ...(wrap ? { wrap } : {}) };
      return C.make(next) ? next : null;
    } catch {
      return null;
    }
  }
  let unread = false; // what was pasted is no calendar
  const transfer = (own, take) =>
    h(
      "details",
      { key: "transfer" },
      h("summary", null, own ? t("Einstellungen in einen anderen Kalender übernehmen", "Take these settings to another calendar") : t("Einstellungen aus einem anderen Kalender übernehmen", "Take the settings of another calendar")),
      h("p", { class: "fp-muted kit-small" }, own ? t("Kopiere diesen Text in dasselbe Feld des anderen Kalenders. Oder füge hier den Text von dort ein.", "Copy this text into the same field of the other calendar. Or paste the text from there here.") : t("Im anderen Kalender steht der Text unter „Einrichten“. Füge ihn hier ein.", "In the other calendar the text is under “Set up”. Paste it here.")),
      h("textarea", {
        class: "fp-input transfer",
        rows: 4,
        spellcheck: "false",
        "aria-label": t("Einstellungen als Text", "Settings as text"),
        value: own ? JSON.stringify(own) : "",
        onfocus: (e) => e.target.select(),
        oninput: (e) => {
          const next = pasted(e.target.value);
          // What cannot be read stays in the field.
          unread = e.target.dirty = !next && !!e.target.value.trim();
          if (next) take(next);
          else kit.draw();
        },
      }),
      h("p", { class: "wrong", role: "status" }, unread ? t("Das ist kein vollständiger Text eines Kalenders.", "This is not the complete text of a calendar.") : ""),
    );
  function openSettings() {
    unread = false;
    draft = structuredClone(state.data.cal);
    selected = going = namesFound = null;
    namesOpen = false;
    kit.focus("settings");
    kit.draw();
  }
  function closeSettings() {
    draft = null;
    kit.focus("open-settings");
    kit.draw();
  }
  function saveSettings() {
    const next = structuredClone(draft);
    const made = C.make(next);
    if (!made) return;
    const when = (y) => C.yearOf(made, y.y, y.e) ?? Infinity;
    next.years?.sort((a, b) => (when(a) === when(b) ? a.y - b.y : when(a) - when(b)));
    const before = state.data.cal;
    // Where the calendar stood may be a month that no longer exists.
    if (!state.change((d) => (d.cal = next))) return;
    shown = null;
    cursor = null;
    closeSettings();
    kit.notice(t("Kalender gespeichert.", "Calendar saved."), before && (() => ((shown = cursor = selected = null), state.change((d) => (d.cal = before)))));
  }
  // Eras in the order of time. The first one added turns the calendar's
  // years into an era of their own, so that every date stays where it is.
  function addEra(earlier) {
    edit((d) => {
      if (!d.eras) {
        d.eras = [{ k: 1, n: d.era || "", from: d.first, to: "" }];
        d.zero = 1;
        for (const y of d.years ?? []) y.e = 1;
        if (!d.format.some((f) => f.p === "era") && d.format.length < C.LIMITS.format) {
          d.format.at(-1).a ||= " ";
          d.format.push({ p: "era" });
        }
      }
      const era = { k: Math.max(...d.eras.map((e) => e.k)) + 1, n: "", from: 1, to: "" };
      if (earlier) d.eras.unshift(era);
      else d.eras.push(era);
      kit.focus(`era-${era.k}`);
    });
    kit.draw();
  }
  function dropEra(i) {
    edit((d) => {
      const [gone] = d.eras.slice(i, i + 1);
      if (gone.k === d.zero) {
        // Another one carries on the count, at the place it has now.
        const { k } = d.eras[i + 1] ?? d.eras[i - 1];
        Object.assign(d, C.anchor(d, k) ?? { zero: k });
      }
      d.eras.splice(i, 1);
    });
  }
  const eras = () => [
    h("p", { class: "fp-muted kit-small" }, t("Der Reihe nach, das früheste zuerst. Jedes zählt seine eigenen Jahre. Von einem hohen Jahr zu einem niedrigen zählt es rückwärts, zum Beispiel von 5000 bis 1.", "One after the other, the earliest first. Each counts its own years. From a high year to a low one it counts backwards, such as from 5000 to 1.")),
    h(
      "ol",
      { class: "eras" },
      draft.eras.map((e, i) =>
        h(
          "li",
          { key: `era-${e.k}` },
          input(t(`Name von Zeitalter ${i + 1}`, `Name of era ${i + 1}`), e.n, (d, v) => (d.eras[i].n = v), { placeholder: t("Name", "Name"), "data-focus": `era-${e.k}` }),
          h("span", { class: "span" }, input(t(`Erstes Jahr von Zeitalter ${i + 1}`, `First year of era ${i + 1}`), e.from, (d, v) => (d.eras[i].from = v), { type: "number", step: 1, class: "fp-input numbered", placeholder: i ? undefined : t("offen", "open") }), h("span", { class: "fp-muted kit-small", "aria-hidden": "true" }, t("bis", "to")), input(t(`Letztes Jahr von Zeitalter ${i + 1}`, `Last year of era ${i + 1}`), e.to, (d, v) => (d.eras[i].to = v), { type: "number", step: 1, class: "fp-input numbered", placeholder: i < draft.eras.length - 1 ? undefined : t("offen", "open") })),
          h("span", { class: "tools" }, order(t(`Zeitalter ${i + 1}`, `era ${i + 1}`), "eras", i, draft.eras), icon(t(`Zeitalter ${i + 1} löschen`, `Delete era ${i + 1}`), "×", () => dropEra(i), { disabled: draft.eras.length < 2 })),
        ),
      ),
    ),
    h(
      "div",
      { class: "kit-row zero" },
      h("label", { class: "kit-row" }, t("Der erste Tag des Kalenders (Tag 0) liegt im Jahr", "The calendar's first day (day 0) is in year"), input(t("Jahr von Tag 0", "Year of day 0"), draft.first, (d, v) => (d.first = v), { type: "number", step: 1, class: "fp-input numbered" })),
      kit.select({ value: draft.zero, label: t("Zeitalter von Tag 0", "Era of day 0"), options: eraNames(), onpick: (v) => edit((d) => Object.assign(d, C.anchor(d, Number(v)) ?? { zero: Number(v) })) }),
    ),
  ];
  const eraNames = () => draft.eras.map((e, i) => [e.k, e.n || t(`Zeitalter ${i + 1}`, `Era ${i + 1}`)]);

  // Names of years: the story's year first, then one after the other.
  function nameYear(next) {
    const years = draft.years ?? [];
    const c = next ?? cal;
    const now = c && storyToday() !== null ? C.shown(c, C.toDate(c, storyToday()).year) : { number: draft.first, key: draft.zero };
    const era = draft.eras?.some((e) => e.k === now.key) ? now.key : draft.zero;
    const used = years.filter((y) => !draft.eras || y.e === era).map((y) => y.y).filter(Number.isInteger);
    const year = { y: used.includes(now.number) || !Number.isInteger(now.number) ? Math.max(...used, 0) + 1 : now.number, n: "", ...(draft.eras ? { e: era } : {}) };
    namesOpen = true;
    namesFound?.add(year);
    kit.focus(`year-name-${years.length}`);
    edit((d) => (d.years = [...years, year]));
  }
  // Found once, when the search changes: a line being edited stays.
  const nameSearch = (years) =>
    h("input", {
      class: "fp-input search",
      type: "search",
      placeholder: t("Jahr oder Name suchen", "Search a year or a name"),
      "aria-label": t("Jahr oder Name suchen", "Search a year or a name"),
      oninput(e) {
        const wanted = e.target.value.trim().toLocaleLowerCase(kit.locale());
        namesFound = wanted ? new Set(years.filter((y) => `${y.y} ${y.n}`.toLocaleLowerCase(kit.locale()).includes(wanted))) : null;
        kit.draw();
      },
    });
  function nameList(years, next) {
    const lines = years.map((y, i) => [y, i]).filter(([y]) => years.length <= MANY || !namesFound || namesFound.has(y));
    if (!lines.length) return h("p", { class: "fp-muted kit-small", role: "status" }, t("Kein Jahr gefunden.", "No year found."));
    return h(
      "ol",
      { class: `years${draft.eras ? " wide" : ""}` },
      lines.map(([y, i]) =>
        h(
          "li",
          { key: `name-${i}` },
          input(t(`Jahr in Zeile ${i + 1}`, `Year in line ${i + 1}`), y.y, (d, v) => (d.years[i].y = v), { type: "number", step: 1, class: "fp-input numbered", "data-focus": `year-${i}` }),
          draft.eras && kit.select({ value: y.e, label: t(`Zeitalter in Zeile ${i + 1}`, `Era in line ${i + 1}`), options: [...(draft.eras.some((e) => e.k === y.e) ? [] : [[y.e, "?"]]), ...eraNames()], onpick: (v) => edit((d) => (d.years[i].e = Number(v))) }),
          input(t(`Name in Zeile ${i + 1}`, `Name in line ${i + 1}`), y.n, (d, v) => (d.years[i].n = v), { placeholder: t("Jahr der Schreie", "Year of Screams"), "data-focus": `year-name-${i}` }),
          icon(t(`Name in Zeile ${i + 1} löschen`, `Delete the name in line ${i + 1}`), "×", () => edit((d) => d.years.splice(i, 1))),
          next?.eras && C.yearOf(next, y.y, y.e) === null && h("small", { class: "wrong", role: "status" }, t("Dieses Jahr gibt es dort nicht.", "There is no such year there.")),
        ),
      ),
    );
  }
  // How a date is written, piece by piece; "short" and "third": more
  // dates as text. Until somebody changes them, they follow the first.
  function wording(key, next) {
    const own = { short: [t("So steht das kurze Datum da", "How the short date is written"), t("Für die Eigenschaft „Short date as text“.", "For the property “Short date as text”."), t(" des kurzen Datums", " of the short date"), t("Text vor dem kurzen Datum", "Text before the short date"), t("Stück zum kurzen Datum hinzufügen", "Add a piece to the short date")], third: [t("So steht das dritte Datum da", "How the third date is written"), t("Für die Eigenschaft „Third date as text“.", "For the property “Third date as text”."), t(" des dritten Datums", " of the third date"), t("Text vor dem dritten Datum", "Text before the third date"), t("Stück zum dritten Datum hinzufügen", "Add a piece to the third date")] }[key];
    const way = own ? (draft[key] ?? C.brief(draft)) : draft;
    const change = (what) => edit((d) => what(own ? (d[key] ??= C.brief(d)) : d));
    const names = pieces();
    const piece = (i) => t(`Stück ${i + 1}`, `piece ${i + 1}`) + (own ? own[2] : "");
    const line = (label, value, onchange, more) => h("input", { class: "fp-input", "aria-label": label, value, autocomplete: "off", maxlength: 40, oninput: (e) => change((w) => onchange(w, e.target.value)), ...more });
    const last = way.format.length - 1;
    const move = (by, i) => () => {
      const to = i + by;
      kit.focus(`${key}-${(by < 0 && to > 0) || to === last ? "up" : "down"}-${to}`);
      change((w) => swap(w.format, i, by));
    };
    return h(
      "fieldset",
      { key },
      h("legend", null, own ? own[0] : t("So steht ein Datum da", "How a date is written"), h("small", { class: "fp-muted" }, own ? own[1] : t("Stück für Stück, mit deinem Text danach. Leerzeichen zählen mit.", "Piece by piece, with your text after each. Spaces count."))),
      h("p", { class: "result", role: "status" }, next ? C[key](next, storyToday() ?? 0) : "…"),
      h("label", { class: "piece" }, h("span", { class: "fp-muted kit-small" }, t("Text davor", "Text before")), line(own ? own[3] : t("Text vor dem Datum", "Text before the date"), way.before || "", (w, v) => (w.before = v))),
      h(
        "ol",
        { class: "pieces" },
        way.format.map((f, i) =>
          h(
            "li",
            null,
            kit.select({ value: f.p, label: piece(i).replace(/^p/, "P"), focus: `${key}-piece-${i}`, options: Object.entries(names), onpick: (v) => change((w) => (w.format[i].p = v)) }),
            C.NUMBERS.includes(f.p) ? kit.select({ value: f.s || "plain", label: t(`Schreibweise von ${piece(i)}`, `Style of ${piece(i)}`), class: "style", options: [["plain", "1"], ["th", "1st"], ["dot", "1."]], onpick: (v) => change((w) => (w.format[i].s = v)) }) : h("span", { class: "style" }),
            line(t(`Text nach ${piece(i)}`, `Text after ${piece(i)}`), f.a || "", (w, v) => (w.format[i].a = v), { placeholder: t("Text danach", "Text after it") }),
            icon(t(`${piece(i)} nach oben`, `Move ${piece(i)} up`), "↑", move(-1, i), { disabled: i === 0, "data-focus": `${key}-up-${i}` }),
            icon(t(`${piece(i)} nach unten`, `Move ${piece(i)} down`), "↓", move(1, i), { disabled: i === last, "data-focus": `${key}-down-${i}` }),
            last > 0 && icon(t(`${piece(i)} löschen`, `Delete ${piece(i)}`), "×", () => change((w) => w.format.splice(i, 1))),
          ),
        ),
      ),
      button(t("Stück hinzufügen", "Add a piece"), () => (kit.focus(`${key}-piece-${way.format.length}`), change((w) => w.format.push({ p: "day", a: " " }))), { disabled: way.format.length >= C.LIMITS.format, ...(own ? { "aria-label": own[4] } : {}) }),
    );
  }
  const monthView = () =>
    h(
      "fieldset",
      { key: "view" },
      h("legend", null, t("Ereignisse im Monat", "Events in the month")),
      h("label", { class: "kit-row" }, t("Ereignisse je Tag", "Events per day"), kit.select({ value: C.SHOWN.includes(draft.show) ? draft.show : C.SHOWN[0], label: t("Ereignisse je Tag", "Events per day"), options: C.SHOWN.map((n) => [n, String(n)]), onpick: (v) => edit((d) => (d.show = Number(v))) })),
      h("label", { class: "kit-row" }, h("input", { type: "checkbox", checked: !!draft.wrap, onchange: (e) => edit((d) => (d.wrap = e.target.checked)) }), t("Lange Namen in mehreren Zeilen zeigen", "Show long names on several lines")),
    );
  function settings(dated) {
    const wrong = C.problem(draft);
    const next = C.make(draft);
    const sum = draft.months.reduce((n, m) => n + (Number(m.d) || 0), 0);
    const after = wrong ? [] : consequences(next, dated);
    const years = draft.years ?? [];
    return h(
      "section",
      { key: "settings", class: "settings", "aria-label": t("Kalender einrichten", "Set up the calendar") },
      h("h2", { tabindex: "-1", "data-focus": "settings" }, t("Kalender einrichten", "Set up the calendar")),
      h("details", { key: "presets" }, h("summary", null, t("Mit einem fertigen Kalender neu anfangen", "Start over from a ready-made calendar")), presetButtons((p) => edit(() => (draft = structuredClone(p.cal))))),
      transfer(draft, (next) => edit(() => (draft = next))),
      h(
        "fieldset",
        { key: "week" },
        h("legend", null, t("Woche", "Week"), h("small", { class: "fp-muted" }, count(draft.week.length, t("1 Tag", "1 day"), t("# Tage", "# days")))),
        h(
          "ol",
          { class: "week" },
          draft.week.map((name, i) => h("li", null, h("span", { class: "fp-muted", "aria-hidden": "true" }, String(i + 1)), input(t(`Name von Wochentag ${i + 1}`, `Name of weekday ${i + 1}`), name, (d, v) => (d.week[i] = v), { "data-focus": `week-${i}` }), draft.week.length > 1 && icon(t(`Wochentag ${i + 1} löschen`, `Delete weekday ${i + 1}`), "×", () => edit((d) => d.week.splice(i, 1))))),
        ),
        h(
          "div",
          { class: "kit-row" },
          button(t("Wochentag hinzufügen", "Add a weekday"), () => (kit.focus(`week-${draft.week.length}`), edit((d) => d.week.push(""))), { disabled: draft.week.length >= C.LIMITS.week }),
          h("label", { class: "kit-row" }, t("Der erste Tag des Kalenders ist", "The calendar's first day is"), kit.select({ value: draft.start, label: t("Wochentag des ersten Tages", "Weekday of the first day"), options: draft.week.map((n, i) => [i, n || String(i + 1)]), onpick: (v) => edit((d) => (d.start = Number(v))) })),
        ),
      ),
      h(
        "fieldset",
        { key: "months" },
        h("legend", null, t("Monate", "Months"), h("small", { class: "fp-muted" }, `${count(draft.months.length, t("1 Monat", "1 month"), t("# Monate", "# months"))}, ${count(sum, t("1 Tag im Jahr", "1 day a year"), t("# Tage im Jahr", "# days a year"))}`)),
        h(
          "ol",
          { class: "months" },
          draft.months.map((m, i) =>
            h(
              "li",
              null,
              h("span", { class: "fp-muted", "aria-hidden": "true" }, String(i + 1)),
              input(t(`Name von Monat ${i + 1}`, `Name of month ${i + 1}`), m.n, (d, v) => (d.months[i].n = v), { "data-focus": `month-${i}` }),
              input(t(`Tage in Monat ${i + 1}`, `Days in month ${i + 1}`), m.d, (d, v) => (d.months[i].d = v), { type: "number", min: 1, max: C.LIMITS.days, class: "fp-input days" }),
              h("span", { class: "unit fp-muted kit-small", "aria-hidden": "true" }, t("Tage", "days")),
              order(t(`Monat ${i + 1}`, `month ${i + 1}`), "months", i, draft.months),
              draft.months.length > 1 && icon(t(`Monat ${i + 1} löschen`, `Delete month ${i + 1}`), "×", () => edit((d) => d.months.splice(i, 1))),
            ),
          ),
        ),
        h("div", { class: "kit-row" }, button(t("Monat hinzufügen", "Add a month"), () => (kit.focus(`month-${draft.months.length}`), edit((d) => d.months.push({ n: "", d: d.months.at(-1)?.d || 30 }))), { disabled: draft.months.length >= C.LIMITS.months }), h("small", { class: "fp-muted" }, t("Feiertage zwischen den Monaten sind ein Monat mit einem Tag.", "A holiday between two months is a month of one day."))),
      ),
      h(
        "fieldset",
        { key: "years" },
        h("legend", null, t("Jahre", "Years"), draft.eras && h("small", { class: "fp-muted" }, count(draft.eras.length, t("1 Zeitalter", "1 era"), t("# Zeitalter", "# eras")))),
        draft.eras ? eras() : h("div", { class: "date" }, h("label", null, h("span", null, t("Erstes Jahr", "First year")), input(t("Erstes Jahr", "First year"), draft.first, (d, v) => (d.first = v), { type: "number", step: 1 })), h("label", { class: "wide" }, h("span", null, t("Zeitalter (freiwillig)", "Era (optional)")), input(t("Zeitalter", "Era"), draft.era, (d, v) => (d.era = v)))),
        h(
          "div",
          { class: "kit-row" },
          button(t("Früheres Zeitalter hinzufügen", "Add an earlier era"), () => addEra(true), { disabled: draft.eras?.length >= C.LIMITS.eras }),
          button(t("Späteres Zeitalter hinzufügen", "Add a later era"), () => addEra(false), { disabled: draft.eras?.length >= C.LIMITS.eras }),
          draft.eras?.length > 1 && !draft.format.some((f) => f.p === "era") && h("small", { class: "fp-muted" }, t("Im Datum steht es mit dem Stück „Zeitalter“.", "Dates show it with the piece “Era”.")),
        ),
        years.length > MANY
          ? h("details", { key: "names", open: namesOpen, ontoggle: (e) => (namesOpen = e.target.open) }, h("summary", null, t(`${years.length} Jahre mit Namen`, `${years.length} years with a name`)), nameSearch(years), nameList(years, next))
          : years.length > 0 && nameList(years, next),
        h(
          "div",
          { class: "kit-row" },
          button(t("Einem Jahr einen Namen geben", "Give a year a name"), () => nameYear(next), { disabled: years.length >= C.LIMITS.years }),
          years.length > 0 && !draft.format.some((f) => f.p === "yearName") && h("small", { class: "fp-muted" }, t("Im Datum steht er mit dem Stück „Name des Jahres“.", "Dates show it with the piece “Name of the year”.")),
        ),
      ),
      wording("format", next),
      mapped("shortText") && wording("short", next),
      mapped("thirdText") && wording("third", next),
      list && monthView(),
      h(
        "footer",
        { key: "save" },
        h("div", { role: "status", class: wrong ? "wrong" : after.length ? "warning" : "" }, wrong ? wrongText(wrong) : after.map((line) => h("p", null, line))),
        h("div", { class: "kit-row" }, button(after.length ? t("Speichern und Daten verschieben", "Save and shift dates") : t("Speichern", "Save"), saveSettings, { class: "fp-button primary", disabled: !!wrong }), button(t("Abbrechen", "Cancel"), closeSettings)),
      ),
    );
  }

  // ---- Everything around the calendar ----
  // The month on the screen: where somebody went, else the story's today,
  // else the first event, else the calendar's beginning.
  let firstEvent = null;
  function place0() {
    if (shown && cal.months[shown.month]) return shown;
    const { year: y, month: m } = C.toDate(cal, storyToday() ?? firstEvent ?? 0);
    return { year: y, month: m };
  }
  function toolbar(at) {
    const byYear = view === "year";
    const step = (by) => () => go(byYear ? { ...at, year: at.year + by } : C.addMonths(cal, at, by));
    const n = storyToday();
    const pick = (to) => () => {
      view = to;
      selected = null;
      kit.draw();
    };
    return h(
      "div",
      { key: "bar", class: "bar" },
      h(
        "div",
        { class: "where" },
        icon(byYear ? t("Jahr davor", "Previous year") : t("Monat davor", "Previous month"), "‹", step(-1)),
        h("h2", { "aria-live": "polite", tabindex: "-1", "data-focus": "title" }, byYear ? C.heading(cal, { year: at.year }) : monthName(at)),
        icon(byYear ? t("Jahr danach", "Next year") : t("Monat danach", "Next month"), "›", step(1)),
      ),
      h(
        "div",
        { class: "kit-row" },
        n !== null &&
          button(t("Heute", "Today"), () => {
            const d = C.toDate(cal, n);
            placed = null;
            go({ year: d.year, month: d.month });
          }, { title: t(`Heute in der Geschichte: ${C.format(cal, n)}`, `The story's today: ${C.format(cal, n)}`) }),
        h("div", { class: "switch", role: "group", "aria-label": t("Ansicht", "View") }, button(t("Monat", "Month"), pick("month"), { "aria-pressed": byYear ? "false" : "true" }), button(t("Jahr", "Year"), pick("year"), { "aria-pressed": byYear ? "true" : "false" })),
        button(t("Zu Datum", "Go to date"), toggleGo, { "aria-expanded": going ? "true" : "false", "data-focus": "open-go" }),
        !kit.readOnly && button(t("Einrichten", "Set up"), openSettings, { "data-focus": "open-settings" }),
      ),
    );
  }
  const PROPERTIES = () => [
    ["Event", t("Titel des Ereignisses (Text)", "the event's title (text)")],
    ["Day", t("Tagesnummer (Zahl), trägt der Kalender ein", "its day number (number), the calendar fills it in")],
    ["End day", t("freiwillig: letzter Tag (Zahl)", "optional: the last day (number)")],
    ["Kind", t("freiwillig: Auswahl für die Farbe", "optional: a select for the colour")],
    ["Date as text", t("freiwillig: Text, bekommt das fertige Datum für deine Tabellen", "optional: a text that gets the written date, for your tables")],
    ["Short date as text", t("freiwillig: noch ein Text, für eine kürzere Schreibweise", "optional: another text, for a shorter way of writing it")],
    ["Third date as text", t("freiwillig: und einer mehr, wieder anders geschrieben", "optional: and one more, written another way again")],
    ["Year, Month, Day of month", t("freiwillig: Zahlen, um das Datum im Eintrag oder in der Tabelle zu ändern", "optional: numbers, to change the date in the record or the table")],
    ["Week, Weekday", t("freiwillig: Zahlen, statt „Day of month“", "optional: numbers, instead of “Day of month”")],
    ["Era", t("freiwillig: Auswahl mit den Namen deiner Zeitalter", "optional: a select with the names of your eras")],
  ];
  function source() {
    if (!list) {
      if (kit.readOnly) return null;
      return h("details", { key: "connect" }, h("summary", null, t("Ereignisse aus einer Datenbank zeigen", "Show events from a database")), h("p", null, t("Der Kalender läuft auch allein. Für Ereignisse wähle in der Zeile des Blocks unter „Datenquellen“ eine Datenbank und ordne diese Eigenschaften zu. Gleichnamige sind schon ausgewählt.", "The calendar works on its own. For events, choose a database under “Data sources” in the block's caption and match these properties. Ones with the same name are already selected.")), h("ul", { class: "kit-list" }, PROPERTIES().map(([name, text]) => h("li", null, h("b", null, name), ": " + text))));
    }
    if (missing.length) return kit.message(t("Es fehlt noch eine Eigenschaft", "A property is still missing"), h("p", null, t("Der Kalender zeigt Ereignisse, sobald unter „Datenquellen“ zugeordnet ist:", "The calendar shows events once this is matched under “Data sources”:")), h("ul", { class: "kit-list" }, PROPERTIES().filter(([name]) => missing.includes(name)).map(([name, text]) => h("li", null, h("b", null, name), ": " + text))));
    if (list.error) return kit.message(t("Keine Ereignisse", "No events"), h("p", null, list.error), h("p", { class: "fp-muted" }, t("Vielleicht darfst du die verknüpfte Datenbank nicht öffnen.", "You may not have access to the connected database.")), button(t("Noch einmal versuchen", "Try again"), () => list.start()));
    if (list.loading && !list.rows.length) return h("p", { key: "loading", class: "fp-muted", role: "status" }, t("Ereignisse werden geladen …", "Loading events …"));
    return list.more ? h("p", { key: "more", class: "fp-muted kit-small" }, t(`${kit.number(list.more)} weitere Einträge sind nicht dabei: Es zählen die ersten 1.000. Eine Ansicht mit Filter grenzt sie ein.`, `${kit.number(list.more)} more entries are left out: the first 1,000 count. A view with a filter narrows them down.`)) : null;
  }
  // What a record holds besides its day no longer says what the calendar
  // says: after a date was typed into it or the calendar changed.
  function stale(e) {
    if (e.wrong) return null;
    const wanted = values(e.start, C.read(e.values.end) === null ? null : e.end);
    const old = Object.entries(wanted).filter(([k, v]) => (typeof v === "string" ? String(e.values[k] ?? "").trim() !== v : (e.values[k] || null) !== (v || null)));
    return old.length ? Object.fromEntries(old) : null;
  }
  // A date typed into a record goes into its other properties by itself. A
  // whole table of them (after new settings) waits for the button.
  const BY_ITSELF = 10;
  function follow(old) {
    const typed = old.filter(({ e }) => C.read(e.values.day) !== e.start);
    const next = typed.filter(({ e, change }) => written.get(e.id) !== JSON.stringify(change));
    if (writing || busy || !next.length || typed.length > BY_ITSELF) return;
    writing = true;
    setTimeout(async () => {
      for (const { e, change } of next) {
        written.set(e.id, JSON.stringify(change));
        await update(e.id, change).catch(kit.fail);
      }
      writing = false;
      kit.draw();
    });
  }
  function outdated(dated) {
    const wrong = dated.filter((e) => e.wrong);
    const hints = wrong.slice(0, 3).map((e) => h("div", { key: `wrong-${e.id}`, class: "kit-row hint" }, h("span", null, t(`Das Datum im Eintrag ${quoted(kit.clip(e.title, 60))} gibt es nicht. Im Kalender bleibt es bei: ${C.format(cal, e.start)}.`, `The date in the record ${quoted(kit.clip(e.title, 60))} does not exist. The calendar keeps: ${C.format(cal, e.start)}.`)), !inRecord() && button(t("Eintrag öffnen", "Open the record"), () => openRecord(e.id))));
    if (!canChange()) return hints;
    if (lost.size && linked().includes("era")) {
      const names = [...lost].map((n) => quoted(kit.clip(n, 40))).join(", ");
      hints.push(h("div", { key: "lost", class: "kit-row hint" }, h("span", null, t(`Die verknüpfte Eigenschaft für das Zeitalter kennt ${names} nicht. Lege den Namen dort als Option an.`, `The property connected for the era does not know ${names}. Add the name there as an option.`)), button(t("Noch einmal versuchen", "Try again"), () => { lost.clear(); written.clear(); kit.draw(); })));
    }
    const old = dated.map((e) => ({ e, change: stale(e) })).filter((x) => x.change);
    follow(old);
    // Those that are on their way need no button.
    if (!old.length || (writing && old.length <= BY_ITSELF)) return hints;
    const run = async () => {
      busy = true;
      kit.draw();
      try {
        for (const { e, change } of old) await update(e.id, change);
        kit.notice(t("Die Einträge stimmen wieder mit dem Kalender überein.", "The records match the calendar again."));
      } catch (error) {
        kit.fail(error);
      }
      busy = false;
      kit.draw();
    };
    return [...hints, h("div", { key: "outdated", class: "kit-row hint" }, h("span", null, inRecord() ? t("Die anderen Angaben zum Datum in diesem Eintrag fehlen oder passen nicht dazu.", "The other date properties of this record are missing or do not match it.") : t(`Bei ${count(old.length, "1 Ereignis", "# Ereignissen")} fehlt das Datum im Eintrag oder es passt nicht zum Kalender.`, `The date in the record of ${count(old.length, "1 event", "# events")} is missing or does not match the calendar.`)), button(busy ? t("Wird übernommen …", "Updating …") : t("Datum eintragen", "Write the date"), run, { disabled: busy }))];
  }
  function draws() {
    if (inRecord()) return record();
    if (!current()) {
      if (kit.readOnly) return kit.message(t("Noch nicht eingerichtet", "Not set up yet"), h("p", null, t("Wer die Seite bearbeiten darf, legt hier einen Kalender an.", "Somebody who may edit this page sets up a calendar here.")));
      return kit.message(
        t("Wie zählt deine Welt die Tage?", "How does your world count its days?"),
        h("p", { class: "fp-muted" }, t("Fang mit einem Kalender an. Namen, Längen und die Schreibweise änderst du danach, wie du willst.", "Start with a calendar. Change names, lengths and the way dates are written as you like afterwards.")),
        presetButtons((p) => state.change((d) => (d.cal = p.cal))),
        transfer(null, (next) => state.change((d) => (d.cal = next))),
      );
    }
    const found = events();
    types = found.types;
    firstEvent = found.dated.length ? Math.min(...found.dated.map((e) => e.start)) : null;
    if (draft) return settings(found.dated);
    const at = place0();
    const used = view === "month" ? C.lanes(found.dated, C.firstOf(cal, at), C.firstOf(cal, at) + cal.months[at.month].days - 1) : found.dated;
    const legend = types.filter((x) => used.some((e) => e.type === x));
    const around = storyToday() ?? C.firstOf(cal, at);
    return [
      toolbar(at),
      going && goPanel(),
      view === "year" ? year(at, found.dated) : month(at, found.dated),
      legend.length ? h("ul", { key: "legend", class: "legend", "aria-label": t("Farben", "Colours") }, legend.map((x) => h("li", { style: { "--c": colour(x) } }, x))) : null,
      found.undated.length ? h("details", { key: "undated" }, h("summary", null, count(found.undated.length, t("1 Eintrag ohne Tag", "1 entry without a day"), t("# Einträge ohne Tag", "# entries without a day"))), h("ul", { class: "events" }, found.undated.slice(0, 50).map((e) => eventItem(e, around)))) : null,
      ...outdated(found.dated),
      source(),
      kit.meter(),
    ];
  }

  // The kit would insist on a database; here it is optional, so the records
  // are followed next to it.
  kit.start({ text: (d) => (d.cal?.months || []).map((m) => m.n).join(" "), view: draws });
  flowlet.ready.then((info) => {
    document.body.classList.toggle("in-record", inRecord());
    if (!info.bindings[SOURCE]?.bound) return;
    missing = [["title", "Event"], ["day", "Day"]].filter(([key]) => !mapped(key)).map(([, name]) => name);
    list = kit.follow(SOURCE, mapped("day") ? [{ property: "day", direction: "asc" }] : undefined);
    if (missing.length) kit.draw();
    else list.start();
  });
})();
