// Decision matrix: options rated 1 to 5 per criterion, criteria weighted 1
// to 5, the ranking follows at once. All of it is the block's state:
//   { q, o: { id: name }, c: { id: { n: name, w: weight } }, s: { option: { criterion: rating } } }
(function () {
  "use strict";
  const { h, t, state } = kit;
  const MAX_OPTIONS = 8;
  const MAX_CRITERIA = 25;
  const SCALE = [1, 2, 3, 4, 5];
  const options = () => Object.entries(state.data.o || {});
  const criteria = () => Object.entries(state.data.c || {});
  const rating = (option, criterion) => Number(state.data.s?.[option]?.[criterion]) || 0;
  const weight = (c) => Number(c.w) || 1;

  // An option's score is the weighted average of the ratings it has, as a
  // share of the best possible one. While ratings are missing there is a
  // ranking but no winner yet.
  function ranking() {
    const rows = options().map(([id, name]) => {
      let sum = 0;
      let weights = 0;
      let open = 0;
      for (const [cid, c] of criteria()) {
        const value = rating(id, cid);
        if (!value) open++;
        else {
          sum += value * weight(c);
          weights += weight(c);
        }
      }
      return { id, name, open, score: weights ? sum / weights / 5 : null };
    });
    rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    rows.forEach((r, i) => (r.rank = i && r.score === rows[i - 1].score ? rows[i - 1].rank : i + 1));
    return rows;
  }
  const percent = (score) => (score === null ? "–" : kit.number(score, { style: "percent", maximumFractionDigits: 0 }));
  const isDone = (rows) => rows.length > 1 && criteria().length > 0 && rows.every((r) => !r.open);
  function verdict(rows) {
    const open = rows.reduce((n, r) => n + r.open, 0);
    if (rows.length < 2) return t("Trage mindestens zwei Optionen ein.", "Add at least two options.");
    if (!criteria().length) return t("Trage ein, was dir wichtig ist: deine Kriterien.", "Add what matters to you: your criteria.");
    if (open) return open === 1 ? t("Zwischenstand: Eine Bewertung fehlt noch.", "So far: one rating is still missing.") : t(`Zwischenstand: ${open} Bewertungen fehlen noch.`, `So far: ${open} ratings are still missing.`);
    const best = rows.filter((r) => r.rank === 1);
    if (best.length > 1) return t(`Gleichstand: ${best.map((r) => r.name).join(", ")}. Prüfe die Gewichte.`, `A tie: ${best.map((r) => r.name).join(", ")}. Check the weights.`);
    const lead = Math.round((best[0].score - rows[1].score) * 100);
    if (lead < 5) return t(`${best[0].name} liegt knapp vor ${rows[1].name}.`, `${best[0].name} is just ahead of ${rows[1].name}.`);
    return t(`${best[0].name} gewinnt mit ${lead} Prozentpunkten Vorsprung vor ${rows[1].name}.`, `${best[0].name} wins, ${lead} percentage points ahead of ${rows[1].name}.`);
  }

  const addOption = (name) => {
    if (options().length >= MAX_OPTIONS) return kit.notice(t(`Mehr als ${MAX_OPTIONS} Optionen passen nicht in eine Matrix.`, `A matrix holds at most ${MAX_OPTIONS} options.`)), false;
    const id = kit.id();
    return state.change((d) => ((d.o ??= {})[id] = name));
  };
  const addCriterion = (name) => {
    if (criteria().length >= MAX_CRITERIA) return kit.notice(t(`Mehr als ${MAX_CRITERIA} Kriterien passen nicht in eine Matrix.`, `A matrix holds at most ${MAX_CRITERIA} criteria.`)), false;
    const id = kit.id();
    return state.change((d) => ((d.c ??= {})[id] = { n: name, w: 3 }));
  };
  function removeOption(id, name) {
    const ratings = state.data.s?.[id];
    state.change((d) => {
      delete d.o?.[id];
      delete d.s?.[id];
    });
    kit.notice(t(`Option „${name}“ entfernt.`, `Removed the option “${name}”.`), () =>
      state.change((d) => {
        (d.o ??= {})[id] = name;
        if (ratings) (d.s ??= {})[id] = ratings;
      }),
    );
  }
  function removeCriterion(id, c) {
    const ratings = options().map(([o]) => [o, rating(o, id)]);
    state.change((d) => {
      delete d.c?.[id];
      for (const values of Object.values(d.s || {})) delete values[id];
    });
    kit.notice(t(`Kriterium „${c.n}“ entfernt.`, `Removed the criterion “${c.n}”.`), () =>
      state.change((d) => {
        (d.c ??= {})[id] = c;
        for (const [o, value] of ratings) if (value && d.o?.[o]) ((d.s ??= {})[o] ??= {})[id] = value;
      }),
    );
  }

  const result = (rows) =>
    h(
      "section",
      { key: "result", class: "result fp-card", "aria-label": t("Ergebnis", "Result") },
      h("p", { class: "verdict", role: "status" }, verdict(rows)),
      h(
        "ol",
        null,
        rows.map((r) => {
          const winner = isDone(rows) && r.rank === 1;
          return h(
            "li",
            { key: r.id, class: winner ? "winner" : "" },
            h("span", { class: "rank" }, winner ? "★" : r.score === null ? "–" : String(r.rank)),
            h("span", { class: "name" }, r.name),
            h("span", { class: "track", "aria-hidden": "true" }, h("span", { style: { width: `${Math.round((r.score || 0) * 100)}%` } })),
            h("span", { class: "score" }, percent(r.score)),
          );
        }),
      ),
    );

  function table() {
    const total = criteria().reduce((n, [, c]) => n + weight(c), 0);
    const scale = [["", "–"], ...SCALE.map((n) => [String(n), String(n)])];
    return h(
      "div",
      { key: "table", class: "scroll", role: "region", tabindex: "0", "aria-label": t("Bewertungen", "Ratings") },
      h(
        "table",
        { style: { "--n": options().length } },
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            h("th", { scope: "col", class: "criterion" }, t("Kriterium", "Criterion")),
            h("th", { scope: "col", class: "weight" }, t("Gewicht", "Weight")),
            options().map(([id, name]) =>
              h(
                "th",
                { key: id, scope: "col", class: "option" },
                h("div", null, kit.field({ value: name, label: t("Name der Option", "Name of the option"), max: 60, onsave: (v) => state.change((d) => d.o?.[id] !== undefined && (d.o[id] = v)) }), !kit.readOnly && kit.remove(t(`Option „${name}“ entfernen`, `Remove the option “${name}”`), () => removeOption(id, name))),
              ),
            ),
          ),
        ),
        h(
          "tbody",
          null,
          criteria().map(([id, c]) =>
            h(
              "tr",
              { key: id },
              h(
                "th",
                { scope: "row", class: "criterion" },
                h("div", null, kit.field({ value: c.n, label: t("Name des Kriteriums", "Name of the criterion"), max: 80, onsave: (v) => state.change((d) => d.c?.[id] && (d.c[id].n = v)) }), !kit.readOnly && kit.remove(t(`Kriterium „${c.n}“ entfernen`, `Remove the criterion “${c.n}”`), () => removeCriterion(id, c))),
              ),
              h(
                "td",
                { class: "weight" },
                h(
                  "div",
                  null,
                  kit.readOnly
                    ? h("b", null, String(weight(c)))
                    : kit.select({ value: weight(c), label: t(`Gewicht von „${c.n}“`, `Weight of “${c.n}”`), options: SCALE.map((n) => [n, `× ${n}`]), onpick: (v) => state.change((d) => d.c?.[id] && (d.c[id].w = Number(v))) }),
                  h("small", { class: "fp-muted", title: t("Anteil am Ergebnis", "Share of the result") }, kit.number(weight(c) / total, { style: "percent", maximumFractionDigits: 0 })),
                ),
              ),
              options().map(([o, name]) => {
                const value = rating(o, id);
                return h(
                  "td",
                  { key: o, class: `rating r${value}` },
                  kit.readOnly
                    ? h("b", null, value ? String(value) : "–")
                    : kit.select({
                        value: value || "",
                        label: t(`„${name}“ bei „${c.n}“`, `“${name}” for “${c.n}”`),
                        options: scale,
                        onpick: (v) =>
                          state.change((d) => {
                            if (!d.o?.[o] || !d.c?.[id]) return;
                            const row = ((d.s ??= {})[o] ??= {});
                            if (v) row[id] = Number(v);
                            else delete row[id];
                          }),
                      }),
                );
              }),
            ),
          ),
        ),
      ),
    );
  }

  function example() {
    const ids = Array.from({ length: 6 }, kit.id);
    state.change((d) => {
      d.o = { [ids[0]]: t("Option A", "Option A"), [ids[1]]: t("Option B", "Option B") };
      d.c = { [ids[2]]: { n: t("Kosten", "Cost"), w: 4 }, [ids[3]]: { n: t("Nutzen", "Benefit"), w: 5 }, [ids[4]]: { n: t("Aufwand", "Effort"), w: 3 }, [ids[5]]: { n: t("Risiko", "Risk"), w: 2 } };
    });
  }

  kit.start({
    text: (d) => [d.q, ...Object.values(d.o || {}), ...Object.values(d.c || {}).map((c) => c.n)].filter(Boolean).join(" · "),
    view() {
      const empty = !options().length && !criteria().length;
      if (empty && kit.readOnly) return kit.message(t("Noch keine Entscheidung", "No decision yet"), h("p", { class: "fp-muted" }, t("Hier hat noch niemand Optionen eingetragen.", "Nobody has added options here yet.")));
      const question = (!kit.readOnly || state.data.q) && kit.field({ key: "q", value: state.data.q || "", label: t("Worum geht es?", "What is it about?"), placeholder: t("Worum geht es? Zum Beispiel: Welches Büro mieten wir?", "What is it about? For example: which office do we rent?"), max: 160, class: "question", onsave: (v) => state.change((d) => (d.q = v)) });
      const adders =
        !kit.readOnly &&
        h("div", { key: "add", class: "adders" }, kit.adder({ label: t("Neues Kriterium", "New criterion"), max: 80, onadd: addCriterion }), kit.adder({ label: t("Neue Option", "New option"), max: 60, onadd: addOption }));
      if (empty)
        return [
          question,
          kit.message(
            t("Was steht zur Wahl, und was zählt?", "What are the choices, and what counts?"),
            h("p", null, t("Trage Optionen und Kriterien ein, gewichte die Kriterien und bewerte jede Option von 1 (schlecht) bis 5 (sehr gut).", "Add options and criteria, weight the criteria and rate every option from 1 (poor) to 5 (very good).")),
            h("button", { type: "button", class: "fp-button primary", onclick: example }, t("Mit einem Gerüst starten", "Start with an outline")),
          ),
          adders,
        ];
      return [
        question,
        options().length ? result(ranking()) : null,
        table(),
        h("p", { key: "help", class: "fp-muted kit-small" }, t("1 = schlecht, 5 = sehr gut. Bei Kosten oder Aufwand heißt 5 also: günstig, wenig Aufwand.", "1 = poor, 5 = very good. For cost or effort, 5 means cheap or little effort.")),
        adders,
        kit.meter(),
      ];
    },
  });

  // The still picture for exports and published pages.
  flowlet.snapshot.provide(() => {
    const rows = ranking();
    if (!rows.length) return null;
    const names = options();
    return {
      parts: [
        ...(state.data.q ? [{ type: "heading", level: 3, text: state.data.q }] : []),
        { type: "text", text: kit.clip(verdict(rows), 1000) },
        { type: "bars", unit: "%", items: rows.map((r) => ({ label: r.name, value: Math.round((r.score || 0) * 100) })) },
        ...(criteria().length
          ? [
              {
                type: "table",
                columns: [t("Kriterium", "Criterion"), t("Gewicht", "Weight"), ...names.map(([, n]) => n)],
                rows: criteria().map(([id, c]) => [c.n, weight(c), ...names.map(([o]) => rating(o, id) || "–")]),
              },
            ]
          : []),
      ],
    };
  });
})();
