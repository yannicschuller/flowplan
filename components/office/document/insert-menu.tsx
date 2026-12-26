"use client";
// What goes into the text now and then, in one menu of the toolbar.
import { useRef, useState } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { ArrowsClockwise, FilePlus, ListDashes, Plus, Trash } from "@phosphor-icons/react";
import { useT } from "../../i18n";
import { showNotice } from "../../ui";
import { hasContents, insertContents, removeContents, updateContents } from "./contents";
import { headings } from "./headings";
import { Item, Menu, type Run } from "./menu";
import type { DocView } from "./view";

export function InsertMenu({ view, run, breakLabel }: { view: DocView | null; run: Run; breakLabel: string }) {
  const t = useT();
  const [now, setNow] = useState({ contents: false });
  // Making or updating it takes a moment, the page numbers come last.
  const busy = useRef(false);
  const contents = (act: (view: DocView) => Promise<void>) => {
    if (!view || busy.current) return;
    if (!headings(view.core()).length) return showNotice(t("Es gibt noch keine Überschriften. Gib einer Zeile das Format „Überschrift 1“, dann steht sie im Verzeichnis.", "There are no headings yet. Give a line the style “Heading 1” and it will be in the table."));
    busy.current = true;
    run((v) =>
      act(v)
        .catch((error) => {
          console.error(error);
          showNotice(t("Das Inhaltsverzeichnis ließ sich nicht erstellen.", "The table of contents could not be made."));
        })
        .finally(() => (busy.current = false)),
    );
  };
  return (
    <Menu label={t("Einfügen", "Insert")} icon={<Plus />} disabled={!view} onOpenChange={(open) => open && view && setNow({ contents: hasContents(view.core()) })}>
      <Item icon={<FilePlus />} onSelect={() => run((v) => v.core().commands.insertPageBreak())}>
        {breakLabel}
      </Item>
      {now.contents ? (
        <>
          <Dropdown.Separator className="office-doc-line" />
          <Item icon={<ArrowsClockwise />} onSelect={() => contents(updateContents)}>
            {t("Inhaltsverzeichnis aktualisieren", "Update table of contents")}
          </Item>
          <Item icon={<Trash />} danger onSelect={() => run(removeContents)}>
            {t("Inhaltsverzeichnis löschen", "Delete table of contents")}
          </Item>
        </>
      ) : (
        <Item icon={<ListDashes />} onSelect={() => contents(insertContents)}>
          {t("Inhaltsverzeichnis", "Table of contents")}
        </Item>
      )}
    </Menu>
  );
}
