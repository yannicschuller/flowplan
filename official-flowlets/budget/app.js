// Budget overview: planned and actual amounts of a database, added up per
// category. It only reads; the block's state holds the currency: { cur }.
(function () {
  "use strict";
  const { h, t, state } = kit;
  const CURRENCIES = ["EUR", "CHF", "USD", "GBP", ""];
  const opened = new Set();
  let whole = true;
  const currency = () => (CURRENCIES.includes(state.data.cur) ? state.data.cur : "EUR");
  const money = (n) => kit.number(n, { ...(currency() ? { style: "currency", currency: currency() } : {}), minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 });
  // Amounts in cents: 0.1 + 0.2 is 0.3 here.
  const cents = (n) => (typeof n === "number" && Number.isFinite(n) ? Math.round(n * 100) : 0);

  function categories(rows) {
    const by = new Map();
    for (const { id, values: v } of rows) {
      const name = v.category || "";
      if (!by.has(name)) by.set(name, { name, plan: 0, actual: 0, items: [] });
      const c = by.get(name);
      const item = { id, title: v.title || t("Ohne Titel", "Untitled"), plan: cents(v.plan), actual: cents(v.actual) };
      c.plan += item.plan;
      c.actual += item.actual;
      c.items.push(item);
    }
    return [...by.values()].sort((a, b) => b.plan - a.plan || b.actual - a.actual);
  }
  const isOver = (x) => x.actual > x.plan;
  // What is left, or by how much it is over.
  const rest = (x) => h("span", { class: `rest${isOver(x) ? " over" : ""}` }, isOver(x) ? t(`${money((x.actual - x.plan) / 100)} zu viel`, `${money((x.actual - x.plan) / 100)} over`) : t(`${money((x.plan - x.actual) / 100)} übrig`, `${money((x.plan - x.actual) / 100)} left`));
  // The bar fills up to the plan; beyond it the part that is too much
  // follows a mark. `most`: the longest bar of the list.
  const bar = (x, most) => {
    const width = (n) => `${most > 0 ? Math.max(0, Math.min(100, (n / most) * 100)) : 0}%`;
    return h(
      "span",
      { class: "track", "aria-hidden": "true" },
      h("span", { class: "room", style: { width: width(x.plan) } }),
      h("span", { class: "spent", style: { width: width(Math.min(x.actual, x.plan)) } }),
      isOver(x) && h("span", { class: "excess", style: { left: width(x.plan), width: width(x.actual - x.plan) } }),
    );
  };
  const numbers = (x) => h("span", { class: "numbers" }, h("b", null, money(x.actual / 100)), h("span", { class: "fp-muted" }, t(` von ${money(x.plan / 100)}`, ` of ${money(x.plan / 100)}`)));

  function category(c, most) {
    const name = c.name || t("Ohne Kategorie", "No category");
    const isOpen = opened.has(c.name);
    return h(
      "li",
      { key: `c${c.name}`, class: isOver(c) ? "is-over" : "" },
      h(
        "button",
        {
          type: "button",
          class: "category",
          "aria-expanded": String(isOpen),
          onclick() {
            if (isOpen) opened.delete(c.name);
            else opened.add(c.name);
            kit.draw();
          },
        },
        h("span", { class: "label" }, h("span", { class: "arrow", "aria-hidden": "true" }, "›"), h("strong", null, name)),
        numbers(c),
        bar(c, most),
        rest(c),
      ),
      isOpen &&
        h(
          "ul",
          { class: "items" },
          c.items.map((x) =>
            h("li", { key: x.id }, h("button", { type: "button", class: "title", title: t("Eintrag öffnen", "Open the entry"), onclick: () => flowlet.openRecord("budget", x.id).catch(kit.fail) }, x.title), numbers(x), rest(x)),
          ),
        ),
    );
  }

  kit.start({
    source: "budget",
    need: [["category"], ["plan"], ["actual"]],
    bind: {
      title: ["Posten", "wofür das Geld ist", "what the money is for"],
      category: ["Kategorie", "Auswahl, nach ihr wird summiert", "category: a select, amounts are added up by it"],
      plan: ["Plan", "geplanter Betrag, eine Zahl", "planned amount, a number"],
      actual: ["Ist", "ausgegebener Betrag, eine Zahl", "actual amount, a number"],
    },
    view({ rows }) {
      if (!rows.length) return kit.message(t("Noch keine Posten", "No entries yet"), h("p", { class: "fp-muted" }, t("Neue Einträge der Datenbank erscheinen hier von selbst.", "New entries of the database show up here by themselves.")));
      whole = rows.every(({ values: v }) => cents(v.plan) % 100 === 0 && cents(v.actual) % 100 === 0);
      const list = categories(rows);
      const total = list.reduce((sum, c) => ({ plan: sum.plan + c.plan, actual: sum.actual + c.actual }), { plan: 0, actual: 0 });
      const over = list.filter(isOver);
      const most = Math.max(...list.map((c) => Math.max(c.plan, c.actual)));
      const share = total.plan > 0 ? kit.number(total.actual / total.plan, { style: "percent", maximumFractionDigits: 0 }) : null;
      return [
        h(
          "section",
          { key: "total", class: `total fp-card${isOver(total) ? " is-over" : ""}`, "aria-label": t("Summe", "Total") },
          h(
            "dl",
            null,
            [
              [t("Geplant", "Planned"), money(total.plan / 100)],
              [t("Ausgegeben", "Spent"), money(total.actual / 100)],
              [isOver(total) ? t("Zu viel", "Over") : t("Übrig", "Left"), money(Math.abs(total.plan - total.actual) / 100), isOver(total)],
            ].map(([name, value, bad]) => h("div", null, h("dt", null, name), h("dd", { class: bad ? "over" : "" }, value))),
          ),
          bar(total, Math.max(total.plan, total.actual)),
          h(
            "p",
            null,
            share && t(`${share} des Budgets ausgegeben. `, `${share} of the budget spent. `),
            over.length
              ? h("span", { class: "over" }, over.length === 1 ? t(`Über dem Plan: ${over[0].name || "Ohne Kategorie"}.`, `Over plan: ${over[0].name || "No category"}.`) : t(`${over.length} Kategorien liegen über dem Plan.`, `${over.length} categories are over plan.`))
              : t("Alle Kategorien liegen im Plan.", "Every category is within plan."),
          ),
        ),
        h("ul", { key: "list", class: "categories" }, list.map((c) => category(c, most))),
        !kit.readOnly &&
          h(
            "label",
            { key: "currency", class: "kit-row kit-small fp-muted" },
            t("Währung", "Currency"),
            kit.select({ value: currency(), label: t("Währung", "Currency"), options: CURRENCIES.map((c) => [c, c || t("ohne", "none")]), onpick: (v) => state.change((d) => (d.cur = v)) }),
          ),
      ];
    },
  });
})();
