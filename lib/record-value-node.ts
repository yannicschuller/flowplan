// A property of a record in the text (#1885): one inline atom that shows the
// property's current value to whoever reads the text, with their own rights
// (lib/record-values-server.ts, components/record-value-view.ts).
//
// Stored as
//   <span data-record-value="/#page=<database>&amp;row=<record>"
//         data-record-field="<property id>">…</span>
// – the reference only. One stored text serves every reader, so neither the
// value nor the record's title or the property's name ever stands in the
// HTML, the Yjs state, the search index, versions or notifications: the text
// is always "…". The reference is written like a link to the record, so
// "Linked from" finds it (lib/text-links.ts).
//
// Two more forms of the reference:
//   ""                        a value that is not shown here (a published copy, a
//                             read-only share link): "Not available"
//   /share/<token>/hidden/<…> an editing guest's placeholder, which saving
//                             maps back (lib/shared-content.ts)
//
// Client-safe and free of the DOM apart from the parse rule.
import { Node } from "@tiptap/core";
import { cleanRecordValue, RECORD_VALUE, RECORD_VALUE_TEXT, shownRecordValue } from "./record-value-ref";

export * from "./record-value-ref";

export const RecordValue = Node.create({
  name: RECORD_VALUE,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      href: { default: "", rendered: false },
      field: { default: "", rendered: false },
    };
  },
  parseHTML: () => [
    {
      tag: "span[data-record-value]",
      getAttrs: (element) => cleanRecordValue((element as HTMLElement).getAttribute("data-record-value"), (element as HTMLElement).getAttribute("data-record-field")) ?? false,
    },
  ],
  renderHTML: ({ node }) => {
    const value = cleanRecordValue(String(node.attrs.href ?? ""), String(node.attrs.field ?? "")) ?? { href: "", field: "" };
    return ["span", { class: "live-value", "data-record-value": value.href, ...(value.field ? { "data-record-field": value.field } : {}) }, RECORD_VALUE_TEXT];
  },
  renderText: ({ node }) => shownRecordValue(node),
  extendNodeSchema: (extension) => (extension.name === RECORD_VALUE ? { leafText: () => RECORD_VALUE_TEXT } : {}),
});
