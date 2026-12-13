// The tag chip and picker (modules/documents/ui/tag-picker.tsx, cut out of
// modules/documents/ui/page-properties.tsx so the database tag cell
// (modules/databases/ui/tag-cell-input.tsx, through cell-input.tsx) no longer
// closes a cycle through the property bar): a saved tag shows as its coloured
// chip, an unknown saved name stays grey, the picker lists the tags it may
// offer. (The cell editor itself pulls stylesheets in, so its tag cell is
// exercised in the browser instead.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { jsx } from "react/jsx-runtime";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LocaleProvider } from "../modules/i18n/ui/i18n";
import { TagChip, TagPicker } from "../modules/documents/ui/tag-picker";
import { TagCellInput } from "../modules/databases/ui/tag-cell-input";
import { TagOptionsContext } from "../modules/document-model/ui/tag-options-context";
import type { PageTag } from "../modules/document-model/page-properties";
import type { Field } from "../modules/shared/types";

const alfa: PageTag = { id: "a", name: "Alfa", color: "blue", position: 0 };
const beta: PageTag = { id: "b", name: "Beta", color: "green", position: 1, icon: "🚀" };

const inEnglish = (node: ReactNode) => renderToStaticMarkup(jsx(LocaleProvider, { locale: "en", children: node }));

test("the chip: coloured, with its icon, removable, and a button to its view when asked", () => {
  const plain = inEnglish(createElement(TagChip, { tag: beta }));
  assert.match(plain, /class="page-tag page-tag-green"/);
  assert.match(plain, /page-tag-emoji[^>]*>🚀</);
  assert.match(plain, /class="page-tag-name".*Beta<\/span>/);
  assert.doesNotMatch(plain, /page-tag-remove/);

  const removable = inEnglish(createElement(TagChip, { tag: alfa, onRemove: () => {} }));
  assert.match(removable, /aria-label="Remove tag Alfa"/);

  const openable = inEnglish(createElement(TagChip, { tag: alfa, onOpen: () => {} }));
  assert.match(openable, /<button type="button" class="page-tag-name" title="All pages with #Alfa"/);
});

test("the picker: lists the offered tags but not the excluded one", () => {
  const html = inEnglish(
    createElement(TagPicker, {
      taxonomy: { tags: [alfa, beta], createTags: true },
      exclude: ["a"],
      onPick: () => {},
      onClose: () => {},
    }),
  );
  assert.match(html, /role="combobox" aria-expanded="true"/);
  assert.match(html, /aria-label="Add tag"/);
  assert.match(html, />Beta<\/span>/);
  assert.doesNotMatch(html, />Alfa<\/span>/);
});

test("the tag cell: saved tags as chips (unknown grey), plus the add button – none of it when disabled", () => {
  const field: Field = { id: "themen", name: "Themen", type: "multiselect", tagOptions: true, options: ["Alfa"] };
  const render = (disabled?: boolean) =>
    inEnglish(
      createElement(
        TagOptionsContext.Provider,
        { value: { tags: [alfa, beta], createTags: true } },
        createElement(TagCellInput, { field, value: ["alfa", "Neu"], disabled, onChange: () => {} }),
      ),
    );
  const html = render();
  assert.match(html, /class="tag-cell-input" role="group" aria-label="Themen"/);
  assert.match(html, /class="page-tag page-tag-blue"/, "the saved name finds its tag (any case) and its colour");
  assert.match(html, /page-tag-gray/, "a saved name without a tag stays grey");
  assert.match(html, />Neu<\/span>/);
  assert.match(html, /aria-label="Remove tag Alfa"/);
  assert.match(html, /aria-label="Add a tag to “Themen”"/);

  const locked = render(true);
  assert.doesNotMatch(locked, /page-tag-remove/);
  assert.doesNotMatch(locked, /tag-cell-add/);
});
