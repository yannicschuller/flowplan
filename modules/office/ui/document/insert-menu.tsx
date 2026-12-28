"use client";
// What goes into the text now and then, in one menu of the toolbar.
import { useRef, useState, type FormEvent } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { ArrowsClockwise, FilePlus, ListDashes, Plus, TextSuperscript, Trash } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { DialogFooter } from "@/modules/settings-kit/ui/settings-dialog";
import { Modal, showNotice } from "@/modules/ui/ui/ui";
import { Button } from "@/modules/ui/ui/ui-kit";
import { hasContents, insertContents, removeContents, updateContents } from "./contents";
import { headings } from "./headings";
import { backToText, Item, Menu, type Run } from "./menu";
import { insertNote, noteAt, removeNote } from "./notes";
import { inNote, type DocView } from "./core";

export function InsertMenu({ view, run, breakLabel }: { view: DocView | null; run: Run; breakLabel: string }) {
  const t = useT();
  const [now, setNow] = useState<{ contents: boolean; note: string | null; inside: boolean }>({ contents: false, note: null, inside: false });
  const [writing, setWriting] = useState(false);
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
  const look = () => {
    const core = view!.core();
    setNow({ contents: hasContents(core), note: noteAt(core), inside: inNote(core) });
  };
  const { note } = now;
  return (
    <>
      <Menu label={t("Einfügen", "Insert")} icon={<Plus />} disabled={!view} onOpenChange={(open) => open && view && look()}>
        <Item icon={<FilePlus />} onSelect={() => run((v) => v.core().commands.insertPageBreak())}>
          {breakLabel}
        </Item>
        <Item icon={<TextSuperscript />} disabled={now.inside} onSelect={() => setWriting(true)}>
          {t("Fußnote", "Footnote")}
        </Item>
        {!now.contents && (
          <Item icon={<ListDashes />} onSelect={() => contents(insertContents)}>
            {t("Inhaltsverzeichnis", "Table of contents")}
          </Item>
        )}
        {(now.contents || note) && <Dropdown.Separator className="office-doc-line" />}
        {note && (
          <Item icon={<Trash />} danger onSelect={() => run((v) => removeNote(v, note))}>
            {t("Fußnote löschen", "Delete footnote")}
          </Item>
        )}
        {now.contents && (
          <>
            <Item icon={<ArrowsClockwise />} onSelect={() => contents(updateContents)}>
              {t("Inhaltsverzeichnis aktualisieren", "Update table of contents")}
            </Item>
            <Item icon={<Trash />} danger onSelect={() => run(removeContents)}>
              {t("Inhaltsverzeichnis löschen", "Delete table of contents")}
            </Item>
          </>
        )}
      </Menu>
      {view && writing && <NoteDialog view={view} onClose={() => setWriting(false)} insert={(text) => run((v) => insertNote(v, text), false)} />}
    </>
  );
}

// Its text is asked for first: an empty footnote would vanish again.
function NoteDialog({ view, insert, onClose }: { view: DocView; insert: (text: string) => void; onClose: () => void }) {
  const t = useT();
  const [text, setText] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    onClose();
    insert(text.trim());
  };
  return (
    <Modal open onClose={onClose} title={t("Fußnote", "Footnote")} onCloseAutoFocus={backToText(view)}>
      <form className="office-doc-footnote" onSubmit={submit}>
        <textarea
          autoFocus
          rows={3}
          value={text}
          aria-label={t("Text der Fußnote", "Text of the footnote")}
          aria-describedby="office-doc-footnote-hint"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) event.currentTarget.form?.requestSubmit();
          }}
        />
        <p id="office-doc-footnote-hint">{t("Sie steht unten auf der Seite. Dort kannst du sie später anklicken und ändern.", "It is at the foot of the page. You can click it there later to change it.")}</p>
        <DialogFooter>
          <Button onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
          <Button variant="primary" type="submit" disabled={!text.trim()}>
            {t("Einfügen", "Insert")}
          </Button>
        </DialogFooter>
      </form>
    </Modal>
  );
}
