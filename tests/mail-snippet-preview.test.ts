// The list of text snippets in the mail editor and the settings
// (components/mail/compose-helpers.tsx): a long text ends at a word with "…".
import { test } from "node:test";
import assert from "node:assert/strict";
import { mount } from "./helpers/react-page";
import { createElement as h } from "react";

const { SnippetSuggestions } = await import("../components/mail/compose-helpers");

test("the preview of a long snippet ends at a word with an ellipsis", async (t) => {
  const { host, draw, end } = mount();
  t.after(end);
  const items = [
    { id: "a", name: "danke", text: "Vielen Dank,\n\nich melde mich bis Freitag." },
    { id: "b", name: "newsletter", text: "Hello {First name|there},\n\nour new engines ship in January. May I send you the details next week?" },
  ];
  await draw(h(SnippetSuggestions, { id: "s", items, active: 0, onChoose: () => {} }));
  const previews = [...host.querySelectorAll("[role=option] .muted")].map((el) => el.textContent);
  assert.deepEqual(previews, ["Vielen Dank, ich melde mich bis Freitag.", "Hello {First name|there}, our new engines ship in January. May I send you the…"]);
});
