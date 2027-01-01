// The same as for read-only pages (lib/wide-tables.ts) in an editor that is
// only read; in a text being written the caret goes through the cells.
import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { wideTables } from "./wide-tables";

export const WideTables = Extension.create({
  name: "wideTables",
  addProseMirrorPlugins: () => [
    new Plugin({
      view: (view) => {
        let boxes: ReturnType<typeof wideTables> | null = null;
        const show = () => {
          if (view.editable) {
            boxes?.stop();
            boxes = null;
          } else if (boxes) boxes.look();
          else boxes = wideTables(view.dom);
        };
        show();
        return {
          // Asked also when reading mode goes on or off, with the same text.
          update: (_, before) => {
            if (view.state.doc !== before.doc || view.editable === !!boxes) show();
          },
          destroy: () => boxes?.stop(),
        };
      },
    }),
  ],
});
