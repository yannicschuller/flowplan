// What the official Flowlets share, on top of Flowplan's SDK
// (/ext/sdk/1/flowlet.js): drawing without losing the focus, German and
// English texts, the block's state with several people at once, and the
// states every Flowlet needs (loading, not bound, no access, read only).
// Records are in records.js, for the Flowlets with a data source. Text
// always ends in text nodes and attributes, never in HTML.
(function () {
  "use strict";
  const kit = (window.kit = {});
  let locale = "en";
  kit.t = (de, en) => (locale.startsWith("de") ? de : en);
  const t = kit.t;
  kit.locale = () => locale;
  kit.number = (n, options) => new Intl.NumberFormat(locale, options).format(n);
  // "a" to "z" first: a key of digits would move to the front of an object.
  kit.id = () => "k" + Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => (b % 36).toString(36)).join("");
  kit.clip = (text, max) => (text.length > max ? text.slice(0, max - 1) + "…" : text);

  // ---- Days: "2026-12-23", counted without time zones ----
  const DAY = 86400000;
  const day = (kit.day = {
    today() {
      const d = new Date();
      return day.of(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    },
    of: (ms) => new Date(ms).toISOString().slice(0, 10),
    ms: (text) => Date.parse(text + "T00:00:00Z"),
    // The day of a date value, null when it is none.
    read(value) {
      const found = typeof value === "string" ? /^\d{4}-\d{2}-\d{2}/.exec(value) : null;
      return found && Number.isFinite(day.ms(found[0])) ? found[0] : null;
    },
    add: (text, n) => day.of(day.ms(text) + n * DAY),
    between: (from, to) => Math.round((day.ms(to) - day.ms(from)) / DAY),
    // 0 is Monday.
    weekday: (text) => (new Date(day.ms(text)).getUTCDay() + 6) % 7,
    monday: (text) => day.add(text, -day.weekday(text)),
    show: (text, options) => new Intl.DateTimeFormat(locale, { timeZone: "UTC", ...options }).format(day.ms(text)),
    short: (text) => day.show(text, text.slice(0, 4) === day.today().slice(0, 4) ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" }),
  });

  // ---- Drawing ----
  // h() describes, draw() changes only what differs: a field somebody is
  // typing into stays the same element, with its text and its focus.
  const h = (kit.h = (tag, props, ...children) => ({ tag, props: props || {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== "") }));
  let drawing = false;
  const listen = (node, type) =>
    node.addEventListener(type, (event) => {
      // Taking a field away is no leaving of it.
      if (!drawing) node.on[type]?.(event);
    });
  function setProp(node, name, value) {
    if (name === "key") return;
    if (name.startsWith("on")) {
      const type = name.slice(2);
      node.on ??= {};
      if (!(type in node.on)) listen(node, type);
      node.on[type] = value;
    } else if (name === "value") {
      if (!node.dirty && node.value !== String(value ?? "")) node.value = String(value ?? "");
    } else if (name === "checked") node.checked = !!value;
    else if (name === "style") {
      for (const old of [...node.style]) if (!value || !(old in value)) node.style.removeProperty(old);
      for (const [key, v] of Object.entries(value || {})) node.style.setProperty(key, String(v));
    } else if (value === undefined || value === null || value === false) node.removeAttribute(name);
    else node.setAttribute(name, value === true ? "" : String(value));
  }
  function apply(node, v) {
    if (typeof v !== "object") {
      if (node.data !== String(v)) node.data = String(v);
      return;
    }
    for (const name of Object.keys(node.props || {})) if (!(name in v.props)) setProp(node, name, undefined);
    children(node, v.children);
    for (const [name, value] of Object.entries(v.props)) setProp(node, name, value);
    node.props = v.props;
  }
  function create(v) {
    const node = typeof v === "object" ? document.createElement(v.tag) : document.createTextNode("");
    apply(node, v);
    return node;
  }
  const keyOf = (v) => (typeof v === "object" ? v.props.key : undefined);
  const fits = (node, v) => (typeof v === "object" ? node.nodeType === 1 && node.localName === v.tag && node.props?.key === v.props.key : node.nodeType === 3);
  function children(parent, list) {
    const wanted = new Set(list.map(keyOf).filter((k) => k !== undefined));
    const keyed = new Map();
    for (const node of [...parent.childNodes]) {
      const key = node.props?.key;
      if (key === undefined) continue;
      if (wanted.has(key)) keyed.set(key, node);
      else node.remove();
    }
    let at = parent.firstChild;
    for (const v of list) {
      const key = keyOf(v);
      let node = keyed.get(key);
      if (key === undefined) {
        // The next one that fits stays where it is, those before it go:
        // moving a field would cost it the focus.
        for (node = at; node && !fits(node, v); ) node = node.nextSibling;
        while (node && at !== node && at.props?.key === undefined) {
          const next = at.nextSibling;
          at.remove();
          at = next;
        }
      }
      if (node && fits(node, v)) apply(node, v);
      else node = create(v);
      if (node === at) at = at.nextSibling;
      else parent.insertBefore(node, at);
    }
    while (at) {
      const next = at.nextSibling;
      at.remove();
      at = next;
    }
  }
  const app = document.getElementById("app");
  let view = () => null;
  let wanted = null;
  const draw = (kit.draw = () => {
    const active = document.activeElement;
    const tree = [view(), noticeBar()];
    drawing = true;
    try {
      children(app, tree.flat(Infinity).filter(Boolean));
      if (active && active !== document.body && active.isConnected && document.activeElement !== active) active.focus({ preventScroll: true });
    } finally {
      drawing = false;
    }
    if (wanted) {
      const target = app.querySelector(`[data-focus="${CSS.escape(wanted)}"]`);
      wanted = null;
      target?.focus();
    }
  });
  // The element with this data-focus gets the focus with the next drawing.
  kit.focus = (name) => {
    wanted = name;
  };

  // A line at the end that says what just happened, with "Undo".
  let notice = null;
  kit.notice = (text, undo) => {
    clearTimeout(notice?.timer);
    notice = { text, undo, timer: setTimeout(() => ((notice = null), draw()), 12000) };
    draw();
  };
  const noticeBar = () =>
    h(
      "div",
      { key: "notice", class: "kit-notice", role: "status" },
      notice && h("span", null, notice.text),
      notice?.undo &&
        h(
          "button",
          {
            type: "button",
            class: "fp-button",
            onclick() {
              const { undo, timer } = notice;
              clearTimeout(timer);
              notice = null;
              undo();
              draw();
            },
          },
          t("Rückgängig", "Undo"),
        ),
    );
  kit.fail = (error) => flowlet.toast(kit.clip(errorText(error), 200), "error").catch(() => {});
  const errorText = (kit.errorText = (error) => {
    const code = String(error?.message || "");
    if (code === "read-only") return t("Du kannst hier nur lesen.", "You can only read here.");
    if (/^(permission:|bad-patch|too-large|not-bound|error$|http-)/.test(code)) return t("Das hat nicht geklappt. Bitte noch einmal versuchen.", "That didn't work. Please try again.");
    return code || t("Das hat nicht geklappt.", "That didn't work.");
  });

  // ---- Controls ----
  // Forms don't exist in the frame (sandbox): Enter and the button do it.
  const enter = (event) => event.key === "Enter" && !event.isComposing && !event.shiftKey;
  // A text people change in place: saved on Enter or when they leave it.
  kit.field = ({ value, label, max = 80, onsave, class: className = "", key, focus, placeholder }) =>
    kit.readOnly
      ? h("span", { key, class: `kit-text ${className}` }, value)
      : h("input", {
          key,
          class: `kit-field ${className}`,
          "data-focus": focus,
          value,
          maxlength: max,
          placeholder,
          "aria-label": label,
          autocomplete: "off",
          oninput: (e) => (e.target.dirty = true),
          onkeydown(e) {
            if (e.key === "Escape") {
              e.target.dirty = false;
              e.target.value = value;
            }
            if (enter(e) || e.key === "Escape") e.target.blur();
          },
          onblur(e) {
            if (!e.target.dirty) return;
            e.target.dirty = false;
            const next = e.target.value.trim();
            if (next === value || (!next && !placeholder)) e.target.value = value;
            else onsave(next);
          },
        });
  kit.adder = ({ label, button, max = 80, onadd, key, focus }) => {
    const submit = (input) => {
      const text = input.value.trim();
      if (text && onadd(text) !== false) input.value = "";
      input.focus();
    };
    return h(
      "div",
      { key, class: "kit-adder" },
      h("input", { class: "fp-input", placeholder: label, "aria-label": label, maxlength: max, autocomplete: "off", "data-focus": focus, onkeydown: (e) => enter(e) && (e.preventDefault(), submit(e.target)) }),
      h("button", { type: "button", class: "fp-button", onclick: (e) => submit(e.currentTarget.previousSibling) }, button || t("Hinzufügen", "Add")),
    );
  };
  // options: [[value, text], …]
  kit.select = ({ value, options, label, onpick, class: className = "", key, disabled, focus }) =>
    h(
      "select",
      { key, class: `kit-select ${className}`, "aria-label": label, disabled, "data-focus": focus, value, onchange: (e) => onpick(e.target.value) },
      options.map(([v, text]) => h("option", { value: v }, text)),
    );
  kit.remove = (label, onclick) => h("button", { type: "button", class: "kit-icon", "aria-label": label, title: label, onclick }, "×");
  const message = (title, ...more) => h("div", { key: "message", class: "kit-message" }, h("strong", null, title), ...more);
  kit.message = message;

  // ---- The block's state ----
  // Changes are functions of the state: they are made on a copy, and only
  // what differs goes to Flowplan, by path. The page keeps the state as one
  // value, so of two changes in the same moment the later one wins – it
  // names in `w` the last change it saw of everybody (id of a frame → its
  // count). A change of ours the other one had not seen is made again on
  // top; one it had seen and undone stays undone.
  const me = kit.id();
  const AGAIN_MS = 6000;
  const state = (kit.state = { data: {}, limit: 64 * 1024 });
  let count = 0;
  let sent = [];
  const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  const copy = (v) => structuredClone(v);
  const bytes = (v) => new TextEncoder().encode(JSON.stringify(v)).length;
  function differences(before, after, path, ops) {
    for (const key of Object.keys(before)) if (!(key in after)) ops.push({ op: "delete", path: [...path, key] });
    for (const [key, value] of Object.entries(after)) {
      const old = before[key];
      if (isObject(old) && isObject(value)) differences(old, value, [...path, key], ops);
      else if (JSON.stringify(old) !== JSON.stringify(value)) ops.push({ op: "set", path: [...path, key], value });
    }
    return ops;
  }
  state.used = () => bytes(state.data) / state.limit;
  // The words the page's search finds.
  state.text = () => "";
  function write(change, tries) {
    const next = copy(state.data);
    change(next);
    if (!differences(state.data, next, [], []).length) return true;
    const seen = Object.entries(next.w || {}).filter(([who]) => who !== me);
    next.w = Object.fromEntries([...seen.slice(-19), [me, ++count]]);
    // A change that makes it smaller always goes through.
    if (bytes(next) > state.limit && bytes(next) >= bytes(state.data)) return false;
    const ops = differences(state.data, next, [], []);
    const entry = { change, count, tries, at: Date.now() };
    sent.push(entry);
    state.data = next;
    const text = kit.clip(state.text(next) || "", 2000);
    const request = ops.length <= 50 ? flowlet.state.patch(ops, text) : flowlet.state.set(next, text);
    request.catch(async (error) => {
      sent = sent.filter((e) => e !== entry);
      state.data = object(await flowlet.state.get().catch(() => null));
      draw();
      kit.fail(error);
    });
    return true;
  }
  const object = (data) => (isObject(data) ? copy(data) : {});
  // Runs change(draft); false when the state is full (then nothing changed).
  state.change = (change) => {
    const done = !kit.readOnly && write(change, 0);
    if (!done && !kit.readOnly) kit.notice(t("Kein Platz mehr: Lösche zuerst etwas, dann geht es weiter.", "No space left: delete something first, then you can go on."));
    draw();
    return done;
  };
  function received(data) {
    state.data = object(data);
    const seen = Number(state.data.w?.[me] || 0);
    const now = Date.now();
    const lost = sent.filter((e) => e.count > seen && now - e.at < AGAIN_MS && e.tries < 5);
    sent = [];
    for (const e of lost) write(e.change, e.tries + 1);
    draw();
  }
  // Shown once the space gets short.
  kit.meter = () => {
    const used = state.used();
    if (used < 0.8) return null;
    const percent = Math.min(100, Math.round(used * 100));
    return h("p", { key: "meter", class: "kit-meter" }, h("span", { class: "kit-bar", "aria-hidden": "true" }, h("span", { style: { width: percent + "%" } })), used >= 0.97 ? t("Voll: Lösche etwas, bevor du mehr einträgst.", "Full: delete something before you add more.") : t(`${percent} % des Speicherplatzes belegt.`, `${percent}% of the space is used.`));
  };

  // ---- Start ----
  // start({ source, sort, bind: { property: [de, en] }, need: [[property, …]], text, view })
  // need: of each list at least one property must be there.
  kit.can = (grant) => !kit.readOnly && kit.info.grants.includes(grant);
  kit.start = ({ source, sort, bind = {}, need = [], text, view: draws }) => {
    let list = null;
    let missing = [];
    const names = (keys) => h("ul", { class: "kit-list" }, keys.map((k) => h("li", null, h("b", null, bind[k][0]), " – " + t(bind[k][1], bind[k][2]))));
    const unbound = () =>
      kit.readOnly
        ? message(t("Noch nicht eingerichtet", "Not set up yet"), h("p", null, t("Wer die Seite bearbeiten darf, verknüpft hier eine Datenbank.", "Somebody who may edit this page connects a database here.")))
        : message(
            t("Verknüpfe eine Datenbank", "Connect a database"),
            h("p", null, t("Wähle sie unter „Datenquellen“ und ordne diese Eigenschaften zu. Gleichnamige sind schon ausgewählt.", "Choose it under “Data sources” and match these properties. Ones with the same name are already selected.")),
            names(Object.keys(bind)),
          );
    view = () => {
      if (!source) return draws();
      if (!kit.info.bindings[source]?.bound) return unbound();
      if (missing.length) return message(t("Es fehlt noch eine Eigenschaft", "A property is still missing"), h("p", null, kit.readOnly ? t("Wer die Seite bearbeiten darf, ordnet sie unter „Datenquellen“ zu.", "Somebody who may edit this page matches it under “Data sources”.") : t("Ordne sie unter „Datenquellen“ zu:", "Match it under “Data sources”:")), names(missing));
      if (list.loading && !list.rows.length) return h("p", { key: "loading", class: "kit-message fp-muted", role: "status" }, t("Lädt …", "Loading …"));
      if (list.error)
        return message(
          t("Keine Daten", "No data"),
          h("p", null, list.error),
          h("p", { class: "fp-muted" }, t("Vielleicht darfst du die verknüpfte Datenbank nicht öffnen.", "You may not have access to the connected database.")),
          h("button", { type: "button", class: "fp-button", onclick: () => list.start() }, t("Noch einmal versuchen", "Try again")),
        );
      return [draws(list), list.more ? h("p", { key: "more", class: "fp-muted kit-small" }, t(`${kit.number(list.more)} weitere Einträge sind nicht dabei: Es zählen die ersten 1.000. Eine Ansicht mit Filter grenzt sie ein.`, `${kit.number(list.more)} more entries are left out: the first 1,000 count. A view with a filter narrows them down.`)) : null];
    };
    flowlet.ready.then((info) => {
      kit.info = info;
      kit.readOnly = !!info.readOnly;
      kit.mapped = (property) => !!info.bindings[source]?.properties.includes(property);
      locale = info.context?.locale || "en";
      const surface = info.context?.surface || "page";
      document.body.classList.toggle("in-card", surface === "home" || surface === "dashboard");
      state.limit = surface === "home" ? 3900 : surface === "page" ? 64 * 1024 : 16 * 1024;
      state.data = object(info.data);
      if (text) state.text = text;
      flowlet.on("data", received);
      flowlet.on("context", (context) => {
        locale = context.locale || locale;
        draw();
      });
      // The SDK reports a page that grows; one that got shorter is ours to say.
      let height = 0;
      new ResizeObserver(() => {
        const next = Math.ceil(document.body.getBoundingClientRect().height);
        if (next !== height) flowlet.resize((height = next));
      }).observe(document.body);
      if (source && info.bindings[source]?.bound) {
        missing = need.filter((keys) => !keys.some(kit.mapped)).flat();
        list = kit.follow(source, sort?.filter((s) => kit.mapped(s.property)));
        if (!missing.length) return void list.start();
      }
      draw();
    });
  };
})();
