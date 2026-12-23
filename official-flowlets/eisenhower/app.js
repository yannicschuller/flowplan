// Eisenhower matrix: the open tasks of a database in four quadrants.
// Important is a high priority, urgent is due within a few days or overdue.
// Moving a task changes exactly these two properties, and only as far as
// the new quadrant needs it. The block's state holds the days: { days }.
(function () {
  "use strict";
  const { h, t, day, state } = kit;
  const plain = (text) => String(text || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N} ]/gu, "").trim();
  const DONE = /^(erledigt|fertig|abgeschlossen|gelost|geschlossen|verworfen|done|closed|resolved|completed?|cancelled|canceled|termine|termine|fait|fini|clos|ferme|resolu|已完成|完成|已关闭|已解决|已结束)$/;
  const HIGH = /^(sehr )?(hoch|hochste|wichtig|dringend|kritisch|very high|high|highest|important|urgent|critical|haute|elevee|importante?|critique|高|紧急|重要|最高|p0|p1|a)$/;
  const MEDIUM = /^(mittel|normal|medium|moderate|moyenne|normale|中|普通|p2|b)$/;
  const days = () => state.data.days ?? 3;
  let list = null;
  let dragged = null;

  const isDone = (v) => v.done === true || DONE.test(plain(v.status));
  const isImportant = (v) => HIGH.test(plain(v.priority));
  const isUrgent = (v) => {
    const due = day.read(v.due);
    return !!due && day.between(day.today(), due) <= days();
  };
  const quadrants = () => [
    { id: "do", important: true, urgent: true, name: t("Sofort erledigen", "Do now"), hint: t("wichtig und dringend", "important and urgent") },
    { id: "plan", important: true, urgent: false, name: t("Einplanen", "Schedule"), hint: t("wichtig, nicht dringend", "important, not urgent") },
    { id: "delegate", important: false, urgent: true, name: t("Abgeben", "Delegate"), hint: t("dringend, nicht wichtig", "urgent, not important") },
    { id: "later", important: false, urgent: false, name: t("Später oder streichen", "Later or drop"), hint: t("weder wichtig noch dringend", "neither important nor urgent") },
  ];
  const quadrantOf = (v) => quadrants().find((q) => q.important === isImportant(v) && q.urgent === isUrgent(v)).id;

  // The options a database really has are not told to a Flowlet: first the
  // ones other tasks use, most used first, then the usual names.
  function priorities(important) {
    const seen = new Map();
    for (const { values } of list.rows) {
      const p = values.priority;
      if (p && HIGH.test(plain(p)) === important) seen.set(p, (seen.get(p) || 0) + 1 + (!important && MEDIUM.test(plain(p)) ? 10000 : 0));
    }
    const german = [...(important ? ["Hoch"] : ["Mittel", "Normal", "Niedrig"])];
    const english = [...(important ? ["High"] : ["Medium", "Normal", "Low"])];
    return [...new Set([...[...seen].sort((a, b) => b[1] - a[1]).map(([p]) => p), ...(kit.locale().startsWith("de") ? [...german, ...english] : [...english, ...german])])].slice(0, 6);
  }
  // Shown at once, taken back when Flowplan refuses it.
  async function update(id, values) {
    const row = list.rows.find((r) => r.id === id);
    if (!row) return;
    const before = Object.fromEntries(Object.keys(values).map((k) => [k, row.values[k]]));
    list.open.set(id, { ...list.open.get(id), ...values });
    Object.assign(row.values, values);
    kit.draw();
    try {
      await flowlet.records.update("tasks", id, values);
    } catch (error) {
      const now = list.rows.find((r) => r.id === id);
      if (now) Object.assign(now.values, before);
      throw error;
    } finally {
      list.open.delete(id);
      kit.draw();
    }
  }
  async function move(id, target) {
    const row = list.rows.find((r) => r.id === id);
    const q = quadrants().find((x) => x.id === target);
    if (!row || !q || quadrantOf(row.values) === target) return;
    const before = { priority: row.values.priority ?? null, due: row.values.due ?? null };
    const change = {};
    if (isUrgent(row.values) !== q.urgent) {
      // A time of day stays.
      const time = String(before.due || "").slice(10);
      change.due = day.add(day.today(), q.urgent ? 0 : days() + 7) + time;
    }
    const tries = isImportant(row.values) === q.important ? [null] : priorities(q.important);
    kit.focus(`move-${id}`);
    for (const [i, priority] of tries.entries())
      try {
        await update(id, { ...change, ...(priority ? { priority } : {}) });
        const what = [priority && `${t("Priorität", "priority")} ${priority}`, change.due && `${t("fällig am", "due")} ${day.short(day.read(change.due))}`].filter(Boolean).join(", ");
        return kit.notice(`${kit.clip(row.values.title || t("Ohne Titel", "Untitled"), 60)}: ${what}`, () => {
          kit.focus(`move-${id}`);
          update(id, Object.fromEntries(Object.keys({ ...change, ...(priority ? { priority } : {}) }).map((k) => [k, before[k]]))).catch(kit.fail);
        });
      } catch (error) {
        // A priority this database does not know: the next name.
        if (i === tries.length - 1 || !priority || !/auswahl|choice|option|选/i.test(error.message)) return void kit.fail(error);
      }
  }

  function dueText(v) {
    const due = day.read(v.due);
    if (!due) return null;
    const n = day.between(day.today(), due);
    const text = n === 0 ? t("heute", "today") : n === 1 ? t("morgen", "tomorrow") : n === -1 ? t("gestern", "yesterday") : day.short(due);
    return h("small", { class: n < 0 ? "late" : "fp-muted" }, n < 0 ? t(`überfällig: ${text}`, `overdue: ${text}`) : text);
  }
  function task(row, movable) {
    const title = row.values.title || t("Ohne Titel", "Untitled");
    return h(
      "li",
      {
        key: row.id,
        draggable: movable ? "true" : undefined,
        ondragstart(e) {
          dragged = row.id;
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", title);
        },
        ondragend: () => (dragged = null),
      },
      h("button", { type: "button", class: "title", title: t("Aufgabe öffnen", "Open the task"), onclick: () => flowlet.openRecord("tasks", row.id).catch(kit.fail) }, title),
      dueText(row.values),
      movable &&
        kit.select({ value: quadrantOf(row.values), label: t(`„${title}“ verschieben`, `Move “${title}”`), class: "kit-move", focus: `move-${row.id}`, options: quadrants().map((q) => [q.id, q.name]), onpick: (q) => move(row.id, q) }),
    );
  }
  function quadrant(q, tasks, movable) {
    return h(
      "section",
      {
        key: q.id,
        class: `quadrant ${q.id}`,
        "aria-label": `${q.name}: ${q.hint}`,
        ondragover(e) {
          if (!dragged) return;
          e.preventDefault();
          e.currentTarget.classList.add("over");
        },
        ondragleave: (e) => e.currentTarget.contains(e.relatedTarget) || e.currentTarget.classList.remove("over"),
        ondrop(e) {
          e.preventDefault();
          e.currentTarget.classList.remove("over");
          if (dragged) move(dragged, q.id);
        },
      },
      h("header", null, h("h3", null, q.name), h("small", { class: "fp-muted" }, q.hint), h("span", { class: "count" }, String(tasks.length))),
      tasks.length ? h("ul", null, tasks.map((r) => task(r, movable))) : h("p", { class: "none fp-muted" }, t("Nichts hier.", "Nothing here.")),
    );
  }

  kit.start({
    source: "tasks",
    sort: [{ property: "due", direction: "asc" }],
    need: [["title"], ["priority"], ["due"]],
    bind: {
      title: ["Aufgabe", "Titel der Aufgabe", "the task's title"],
      priority: ["Priorität", "Auswahl, zum Beispiel Hoch, Mittel, Niedrig", "priority: a select such as High, Medium, Low"],
      due: ["Fällig am", "Fälligkeitsdatum", "due date"],
      status: ["Status", "freiwillig: „Erledigt“ blendet Aufgaben aus", "optional: “Done” hides a task"],
      done: ["Erledigt", "freiwillig, ein Kontrollkästchen", "done: optional, a checkbox"],
    },
    view(records) {
      list = records;
      const open = list.rows.filter((r) => !isDone(r.values));
      const movable = kit.can("records.update");
      if (!open.length) return kit.message(list.rows.length ? t("Alles erledigt", "All done") : t("Noch keine Aufgaben", "No tasks yet"), h("p", { class: "fp-muted" }, t("Neue Aufgaben der Datenbank erscheinen hier von selbst.", "New tasks of the database show up here by themselves.")));
      const by = Object.groupBy ? Object.groupBy(open, (r) => quadrantOf(r.values)) : open.reduce((o, r) => ((o[quadrantOf(r.values)] ??= []).push(r), o), {});
      return [
        h("div", { key: "matrix", class: "matrix" }, quadrants().map((q) => quadrant(q, by[q.id] || [], movable))),
        h(
          "div",
          { key: "bar", class: "kit-row kit-small fp-muted" },
          kit.readOnly
            ? h("span", null, t(`Dringend: überfällig oder in höchstens ${days()} Tagen fällig.`, `Urgent: overdue or due within ${days()} days.`))
            : h(
                "label",
                { class: "kit-row" },
                t("Dringend ist, was fällig ist in höchstens", "Urgent is what is due within"),
                kit.select({ value: days(), label: t("Tage, ab denen eine Aufgabe dringend ist", "Days from which a task is urgent"), options: [0, 1, 2, 3, 5, 7, 14].map((n) => [n, n === 1 ? t("1 Tag", "1 day") : t(`${n} Tagen`, `${n} days`)]), onpick: (v) => state.change((d) => (d.days = Number(v))) }),
              ),
        ),
      ];
    },
  });
})();
