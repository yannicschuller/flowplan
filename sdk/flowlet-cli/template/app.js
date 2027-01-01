// A checklist bound to a database. Everything goes through the Flowlet SDK
// (window.flowlet): records with the reader's rights, events for workflows.
const app = document.getElementById("app");

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}
const failed = (error) => flowlet.toast(error.message, "error");

function item(record, info) {
  const row = element("li", "", record.values.done ? "done" : "");
  const label = element("label");
  const box = element("input");
  box.type = "checkbox";
  box.checked = record.values.done;
  box.disabled = info.readOnly;
  box.addEventListener("change", () => {
    flowlet.records
      .update("items", record.id, { done: box.checked })
      // The manifest's event "completed": starts the workflows that wait for it.
      .then(() => box.checked && flowlet.emit("completed", { title: record.values.title || "Untitled" }))
      .catch(failed);
  });
  label.append(box, element("span", record.values.title || "Untitled"));
  row.append(label);
  return row;
}
function addForm() {
  const form = element("form");
  const input = element("input", "", "fp-input");
  input.placeholder = "New item";
  input.maxLength = 200;
  input.setAttribute("aria-label", "New item");
  form.append(input, element("button", "Add", "fp-button primary"));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const title = input.value.trim();
    if (!title) return;
    input.value = "";
    flowlet.records.create("items", { title, done: false }).catch(failed);
  });
  return form;
}

flowlet.ready.then((info) => {
  document.body.classList.toggle("in-card", ["home", "dashboard"].includes(info.context.surface));
  if (!info.bindings.items.bound) {
    app.replaceChildren(element("p", "Choose a database under “Data sources” below.", "fp-muted"));
    return;
  }
  const list = element("ul");
  app.replaceChildren(list);
  if (!info.readOnly) app.append(addForm());
  // Now, and again whenever the database changes.
  flowlet.records.subscribe("items", { sort: [{ property: "done" }], limit: 100 }, (result) => {
    list.replaceChildren(...result.records.map((record) => item(record, info)));
  });
});
