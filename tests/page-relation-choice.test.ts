// The picker of a page's relation property (components/page-property-links.tsx),
// in its dialog and in the "New page" dialog: records titled by a person are
// offered by name, never by what the cell stores (#2081).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mount, until } from "./helpers/react-page";
import { createElement as h } from "react";

Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
const { RecordChoice } = await import("../components/page-property-links");

test("records titled by a person are offered by name, whatever the property's id", async (t) => {
  const members = [{ id: "5b1c0000-0000-4000-8000-000000000001", name: "Mara Brandt" }];
  for (const key of ["title", "who"]) {
    globalThis.fetch = (async () => Response.json({ fields: [{ id: key, name: "Wer", type: "person" }], rows: [{ id: "r1", cells: { [key]: members[0].id } }] })) as typeof fetch;
    const { host, draw, end } = mount();
    t.after(end);
    await draw(h(RecordChoice, { workspaceId: "w", name: "Kontakt", databaseId: "team", value: [], members, onChange: () => undefined }));
    await until(() => assert.deepEqual([...host.querySelectorAll(".relation-options label")].map((l) => l.textContent), ["Mara Brandt"]));
  }
});

test("records titled by a linked record are offered by its name", async (t) => {
  const relation = { id: "title", name: "Firma", type: "relation", relationPage: "firms" };
  const answer = { fields: [relation], rows: [{ id: "r1", cells: { title: ["f1"] } }, { id: "r2", cells: { title: ["f2"] } }], related: { firms: [{ id: "f1", cells: { title: "Acme" } }] }, relatedSchemas: { firms: [{ id: "title", name: "Name", type: "text" }] } };
  globalThis.fetch = (async () => Response.json(answer)) as typeof fetch;
  const { host, draw, end } = mount();
  t.after(end);
  await draw(h(RecordChoice, { workspaceId: "w", name: "Kontakt", databaseId: "visits", value: [], members: [], onChange: () => undefined }));
  await until(() => assert.deepEqual([...host.querySelectorAll(".relation-options label")].map((l) => l.textContent), ["Acme", "Nicht verfügbar"]));
});
