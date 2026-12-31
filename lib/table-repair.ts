// Tables of documents several people edit. prosemirror-tables completes a
// table whose rows do not fit together (one person added a row while another
// added a column) after every change, also as the document loads: each open
// editor added the missing cells, and all of them stayed (#1633). Here a
// table is completed only after this person's own change to it.
import { Table } from "@tiptap/extension-table";
import { Plugin } from "@tiptap/pm/state";
import { columnResizing, columnResizingPluginKey, tableEditingKey } from "@tiptap/pm/tables";
import { hasOwnEdit } from "./own-edits";

export const SharedTable = Table.extend({
  addProseMirrorPlugins() {
    const plugins: Plugin[] = this.parent?.() ?? [];
    // Tiptap leaves the column handles out of an editor made for reading,
    // also once one writes in it (#1991). They ask by themselves whether the
    // document can be written in. (An extension of this one runs this twice.)
    const { resizable, handleWidth, cellMinWidth, lastColumnResizable } = this.options;
    if (resizable && !plugins.some((plugin) => plugin.spec.key === columnResizingPluginKey))
      plugins.unshift(columnResizing({ handleWidth, cellMinWidth, defaultCellMinWidth: cellMinWidth, View: null, lastColumnResizable }));
    return plugins.map((plugin: Plugin) => {
      const { appendTransaction } = plugin.spec;
      if (plugin.spec.key !== tableEditingKey || !appendTransaction) return plugin;
      return new Plugin({
        ...plugin.spec,
        // With the same state before and after no table counts as changed;
        // the plugin then only keeps the selection in order.
        appendTransaction(transactions, old, state) {
          return appendTransaction.call(this, transactions, hasOwnEdit(transactions) ? old : state, state);
        },
      });
    });
  },
});
