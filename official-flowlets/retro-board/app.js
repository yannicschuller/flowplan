// Retro board: columns, cards and votes, all in the block's state:
//   { c: { id: column name }, k: { id: { c: column, t: text, v: { voter: 1 } } }, m: votes per person (0: no limit) }
// A voter is the start of the person's id when they are known (the optional
// permission user.self), else this frame until the page loads again.
(function () {
  "use strict";
  const { h, t, state } = kit;
  const MAX_COLUMNS = 6;
  const MAX_TEXT = 500;
  let voter = kit.id();
  let known = false;
  let editing = null;
  let byVotes = false;
  let dragged = null;
  const columns = () => Object.entries(state.data.c || {});
  const cards = () => Object.entries(state.data.k || {});
  const votes = (card) => Object.keys(card.v || {}).length;
  const limit = () => state.data.m ?? 5;
  const used = () => cards().filter(([, card]) => card.v?.[voter]).length;
  const cardsOf = (column) => {
    const list = cards().filter(([, card]) => card.c === column);
    return byVotes ? list.sort((a, b) => votes(b[1]) - votes(a[1])) : list;
  };

  // The columns' colours (kit.css): what went well is green, what did not amber.
  const COLOURS = [2, 3, 1, 4, 5, 6];
  const formats = () => [
    [t("Lief gut", "Went well"), t("Lief nicht gut", "Didn't go well"), t("Maßnahmen", "Actions")],
    [t("Anfangen", "Start"), t("Aufhören", "Stop"), t("Weitermachen", "Continue")],
    [t("Froh", "Glad"), t("Traurig", "Sad"), t("Wütend", "Mad")],
  ];
  const begin = (names) => {
    const ids = names.map(kit.id);
    state.change((d) => {
      d.c = Object.fromEntries(names.map((n, i) => [ids[i], n]));
      d.k ??= {};
    });
    kit.focus(`new-${ids[0]}`);
    kit.draw();
  };

  function vote(id) {
    const mine = state.data.k?.[id]?.v?.[voter];
    if (!mine && limit() && used() >= limit()) return kit.notice(t(`Du hast deine ${limit()} Stimmen vergeben. Nimm erst eine zurück.`, `You have used your ${limit()} votes. Take one back first.`));
    state.change((d) => {
      const card = d.k?.[id];
      if (!card) return;
      if (mine) delete card.v?.[voter];
      else (card.v ??= {})[voter] = 1;
    });
  }
  function move(id, column) {
    const from = state.data.k?.[id]?.c;
    if (!from || from === column) return;
    kit.focus(`move-${id}`);
    state.change((d) => d.k?.[id] && d.c?.[column] !== undefined && (d.k[id].c = column));
  }
  function removeCard(id, card) {
    state.change((d) => delete d.k?.[id]);
    kit.notice(t(`Karte „${kit.clip(card.t, 60)}“ gelöscht.`, `Deleted the card “${kit.clip(card.t, 60)}”.`), () => state.change((d) => ((d.k ??= {})[id] = card)));
  }
  function removeColumn(id, name) {
    const gone = cards().filter(([, card]) => card.c === id);
    state.change((d) => {
      delete d.c?.[id];
      for (const [k] of gone) delete d.k?.[k];
    });
    kit.notice(gone.length ? t(`Spalte „${name}“ mit ${gone.length} Karten gelöscht.`, `Deleted the column “${name}” with ${gone.length} cards.`) : t(`Spalte „${name}“ gelöscht.`, `Deleted the column “${name}”.`), () =>
      state.change((d) => {
        (d.c ??= {})[id] = name;
        for (const [k, card] of gone) (d.k ??= {})[k] = card;
      }),
    );
  }
  const addColumn = (name) => {
    if (columns().length >= MAX_COLUMNS) return kit.notice(t(`Mehr als ${MAX_COLUMNS} Spalten passen nicht auf das Board.`, `The board holds at most ${MAX_COLUMNS} columns.`)), false;
    const id = kit.id();
    return state.change((d) => ((d.c ??= {})[id] = name));
  };

  function editor(id, card) {
    const save = (e) => {
      const text = e.target.value.trim();
      editing = null;
      if (text && text !== card.t) state.change((d) => d.k?.[id] && (d.k[id].t = text));
      else kit.draw();
    };
    return h("textarea", {
      class: "fp-input",
      "data-focus": `edit-${id}`,
      "aria-label": t("Text der Karte", "Text of the card"),
      maxlength: MAX_TEXT,
      rows: Math.min(8, Math.ceil(card.t.length / 28) + 1),
      value: card.t,
      oninput: (e) => (e.target.dirty = true),
      onkeydown(e) {
        if ((e.key === "Enter" && !e.shiftKey && !e.isComposing) || e.key === "Escape") {
          e.preventDefault();
          if (e.key === "Escape") e.target.value = card.t;
          kit.focus(`text-${id}`);
          e.target.blur();
        }
      },
      onblur: save,
    });
  }
  function cardView([id, card]) {
    const n = votes(card);
    const mine = !!card.v?.[voter];
    const text = kit.clip(card.t, 60);
    return h(
      "li",
      {
        key: id,
        class: "card",
        draggable: !kit.readOnly && editing !== id ? "true" : undefined,
        ondragstart(e) {
          dragged = id;
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", card.t);
        },
        ondragend: () => (dragged = null),
      },
      editing === id
        ? editor(id, card)
        : kit.readOnly
          ? h("p", { class: "text" }, card.t)
          : h(
              "button",
              {
                type: "button",
                class: "text",
                title: t("Bearbeiten", "Edit"),
                "data-focus": `text-${id}`,
                onclick() {
                  editing = id;
                  kit.focus(`edit-${id}`);
                  kit.draw();
                },
              },
              card.t,
            ),
      h(
        "div",
        { class: "foot" },
        h(
          "button",
          {
            type: "button",
            class: "vote",
            disabled: kit.readOnly,
            "aria-pressed": String(mine),
            "aria-label": t(`Für „${text}“ stimmen, ${n} Stimmen`, `Vote for “${text}”, ${n} votes`),
            onclick: () => vote(id),
          },
          h("span", { "aria-hidden": "true" }, "▲"),
          String(n),
        ),
        !kit.readOnly && columns().length > 1 && kit.select({ value: card.c, label: t(`Spalte von „${text}“`, `Column of “${text}”`), class: "kit-move", focus: `move-${id}`, options: columns(), onpick: (c) => move(id, c) }),
        !kit.readOnly && kit.remove(t(`Karte „${text}“ löschen`, `Delete the card “${text}”`), () => removeCard(id, card)),
      ),
    );
  }
  function column([id, name], i) {
    const list = cardsOf(id);
    return h(
      "section",
      {
        key: id,
        class: "column",
        "aria-label": name,
        style: { "--c": `var(--kit-${COLOURS[i % 6]})` },
        ondragover(e) {
          if (!dragged) return;
          e.preventDefault();
          e.currentTarget.classList.add("over");
        },
        ondragleave: (e) => e.currentTarget.contains(e.relatedTarget) || e.currentTarget.classList.remove("over"),
        ondrop(e) {
          e.preventDefault();
          e.currentTarget.classList.remove("over");
          if (dragged) move(dragged, id);
        },
      },
      h(
        "header",
        null,
        h("h3", null, kit.field({ value: name, label: t("Name der Spalte", "Name of the column"), max: 40, onsave: (v) => state.change((d) => d.c?.[id] !== undefined && (d.c[id] = v)) })),
        h("span", { class: "fp-muted", "aria-label": t(`${list.length} Karten`, `${list.length} cards`) }, String(list.length)),
        !kit.readOnly && kit.remove(t(`Spalte „${name}“ löschen`, `Delete the column “${name}”`), () => removeColumn(id, name)),
      ),
      list.length ? h("ul", null, list.map(cardView)) : h("p", { class: "none fp-muted" }, t("Noch keine Karten.", "No cards yet.")),
      !kit.readOnly &&
        kit.adder({
          label: t("Neue Karte", "New card"),
          button: "+",
          max: MAX_TEXT,
          focus: `new-${id}`,
          onadd(text) {
            const card = kit.id();
            return state.change((d) => ((d.k ??= {})[card] = { c: id, t: text }));
          },
        }),
    );
  }
  const toolbar = () =>
    h(
      "div",
      { key: "bar", class: "bar" },
      !kit.readOnly &&
        h("p", { role: "status" }, limit() ? t(`Noch ${Math.max(0, limit() - used())} von ${limit()} Stimmen`, `${Math.max(0, limit() - used())} of ${limit()} votes left`) : t(`${used()} Stimmen vergeben`, `${used()} votes given`)),
      h("label", null, h("input", { type: "checkbox", checked: byVotes, onchange: (e) => ((byVotes = e.target.checked), kit.draw()) }), t("Meiste Stimmen zuerst", "Most votes first")),
      !kit.readOnly &&
        h(
          "label",
          null,
          t("Stimmen je Person", "Votes per person"),
          kit.select({ value: limit(), label: t("Stimmen je Person", "Votes per person"), options: [[3, "3"], [5, "5"], [10, "10"], [0, t("beliebig", "any number")]], onpick: (v) => state.change((d) => (d.m = Number(v))) }),
        ),
    );

  kit.start({
    text: (d) => [...Object.values(d.c || {}), ...Object.values(d.k || {}).map((card) => card.t)].join(" · "),
    view() {
      if (!columns().length)
        return kit.readOnly
          ? kit.message(t("Noch leer", "Still empty"), h("p", { class: "fp-muted" }, t("Diese Retro hat noch niemand begonnen.", "Nobody has started this retro yet.")))
          : kit.message(
              t("Womit blickt ihr zurück?", "How do you look back?"),
              h("p", null, t("Wähle Spalten. Umbenennen, löschen und ergänzen kannst du sie danach.", "Pick the columns. You can rename, delete and add some afterwards.")),
              h("div", { class: "formats" }, formats().map((names) => h("button", { type: "button", class: "fp-button", onclick: () => begin(names) }, names.join(" · ")))),
            );
      return [
        toolbar(),
        h("div", { key: "board", class: "board" }, columns().map(column)),
        !kit.readOnly && columns().length < MAX_COLUMNS && kit.adder({ key: "add", label: t("Neue Spalte", "New column"), max: 40, onadd: addColumn }),
        kit.meter(),
        kit.readOnly
          ? h("p", { key: "hint", class: "fp-muted kit-small" }, t("Karten schreiben und abstimmen kann, wer die Seite bearbeiten darf.", "Whoever may edit the page can write cards and vote."))
          : !known && h("p", { key: "hint", class: "fp-muted kit-small" }, t("Deine Stimmen gehören zu diesem geöffneten Board: Nach dem Neuladen zählst du als neue Person. Mit der Berechtigung „Deinen Namen sehen“ erkennt es dich wieder.", "Your votes belong to this open board: after reloading you count as a new person. With the permission “See your name” it recognises you.")),
      ];
    },
  });

  flowlet.ready.then(async (info) => {
    if (!info.grants.includes("user.self")) return;
    const user = (await flowlet.context().catch(() => null))?.user;
    if (!user?.id) return;
    // Enough to tell the people of a workspace apart.
    voter = "u" + String(user.id).replace(/-/g, "").slice(0, 10);
    known = true;
    kit.draw();
  });

  // The still picture for exports and published pages: the columns as lists.
  flowlet.snapshot.provide(() =>
    columns().length
      ? {
          parts: columns().flatMap(([id, name]) => {
            const list = cardsOf(id).slice(0, 100);
            return [
              { type: "heading", level: 3, text: name },
              list.length
                ? { type: "list", items: list.map(([, card]) => ({ text: kit.clip(card.t, 450) + (votes(card) ? ` (▲ ${votes(card)})` : "") })) }
                : { type: "text", text: t("Keine Karten.", "No cards."), tone: "muted" },
            ];
          }),
        }
      : null,
  );
})();
