// The example Flowlet: a task list bound to a database. Everything goes
// through the Flowlet SDK (window.flowlet, /ext/sdk/1/flowlet.js): the
// records of the data source "tasks" with the reader's own rights, the
// block's own state (whether done tasks show) and the theme.
(function () {
  "use strict";
  var app = document.getElementById("app");
  var records = [];
  var info = null;
  var showDone = false;
  var stop = null;

  function el(tag, text, className) {
    var node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  // A stored day ("2026-03-13") as the reader writes dates; the SDK keeps their
  // language in the page's lang.
  function day(value) {
    var date = new Date(String(value).slice(0, 10) + "T00:00:00Z");
    if (isNaN(date)) return String(value);
    return new Intl.DateTimeFormat(document.documentElement.lang || undefined, { dateStyle: "medium", timeZone: "UTC" }).format(date);
  }
  function canWrite(grant) {
    return info && !info.readOnly && info.grants.indexOf(grant) >= 0;
  }
  function render() {
    var root = el("div", undefined, "tasks");
    var head = el("div", undefined, "head");
    var open = records.filter(function (r) { return !r.values.done; }).length;
    head.append(el("strong", open === 1 ? "1 open task" : open + " open tasks"));
    var toggle = el("label", undefined, "toggle");
    var box = document.createElement("input");
    box.type = "checkbox";
    box.checked = showDone;
    box.disabled = !info || info.readOnly;
    box.addEventListener("change", function () {
      showDone = box.checked;
      // The block's own state: kept in the page, at most 64 KB.
      flowlet.state.patch([{ op: "set", path: ["showDone"], value: showDone }]).catch(function () {});
      render();
    });
    toggle.append(box, document.createTextNode("Show done"));
    head.append(toggle);
    root.append(head);
    var list = el("ul");
    records
      .filter(function (r) { return showDone || !r.values.done; })
      .forEach(function (record) {
        var item = el("li", undefined, record.values.done ? "done" : "");
        var check = document.createElement("input");
        check.type = "checkbox";
        check.checked = !!record.values.done;
        check.disabled = !canWrite("records.update");
        check.setAttribute("aria-label", record.values.title || "Task");
        check.addEventListener("change", function () {
          record.values.done = check.checked;
          render();
          flowlet.records.update("tasks", record.id, { done: check.checked }).catch(function (e) {
            record.values.done = !check.checked;
            render();
            flowlet.toast(e.message, "error");
          });
        });
        item.append(check, el("span", record.values.title || "Untitled"));
        if (record.values.due) item.append(el("small", day(record.values.due)));
        list.append(item);
      });
    root.append(list);
    if (!records.length) root.append(el("p", "No tasks yet.", "empty fp-muted"));
    if (canWrite("records.create")) {
      var form = el("form");
      var input = el("input", undefined, "fp-input");
      input.placeholder = "New task";
      input.setAttribute("aria-label", "New task");
      input.maxLength = 200;
      var add = el("button", "Add", "fp-button primary");
      add.type = "submit";
      form.append(input, add);
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var title = input.value.trim();
        if (!title) return;
        input.value = "";
        flowlet.records.create("tasks", { title: title, done: false }).catch(function (e) { flowlet.toast(e.message, "error"); });
      });
      root.append(form);
    }
    app.replaceChildren(root);
  }
  function hint(text) {
    app.replaceChildren(el("p", text, "hint fp-muted"));
  }

  // The still picture for published pages, exports and print: plain parts,
  // never HTML. Flowplan asks for it when someone presses "Refresh still picture".
  flowlet.snapshot.provide(function () {
    var shown = records.filter(function (r) { return showDone || !r.values.done; }).slice(0, 200);
    if (!shown.length) return { parts: [{ type: "text", text: "No open tasks.", tone: "muted" }] };
    return {
      parts: [
        {
          type: "list",
          items: shown.map(function (r) {
            var due = r.values.due ? " (" + day(r.values.due) + ")" : "";
            return { text: String(r.values.title || "Untitled").slice(0, 400) + due, checked: !!r.values.done };
          }),
        },
      ],
    };
  });

  flowlet.ready.then(function (init) {
    info = init;
    document.body.classList.toggle("in-card", ["home", "dashboard"].indexOf(init.context.surface) >= 0);
    showDone = !!(init.data && init.data.showDone);
    flowlet.on("data", function (data) {
      showDone = !!(data && data.showDone);
      render();
    });
    if (!init.bindings.tasks || !init.bindings.tasks.bound) return hint("Bind a database with “Data sources” below.");
    var query = { sort: [{ property: "done", direction: "asc" }], limit: 100 };
    // Follows changes of the bound database (records.subscribe).
    stop = flowlet.records.subscribe("tasks", query, function (result) {
      records = result.records;
      render();
    });
  });
  window.addEventListener("pagehide", function () { if (stop) stop(); });
})();
