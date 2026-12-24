"use client";
// A database made right in the page ("/" → Datenbank, "Datenbank
// verknüpfen" → Neu erstellen): a sub-page of this page, shown where the
// caret is by the block of a linked database (modules/databases/ui/linked-database.tsx)
// with the chosen view. Its title is written there first; the page stays.
import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { NodeSelection, Selection } from "@tiptap/pm/state";
import { newBlockId } from "@/modules/document-model/block-ids";
import { beginUndoStep } from "@/modules/editor-kit/node-target";
import { typeAhead, type TypedAhead } from "@/modules/editor-kit/typed-ahead";
import type { View } from "@/modules/shared/types";
import { useT } from "@/modules/i18n/ui/i18n";
import { subPageCreator } from "@/modules/ui/ui/sub-page-create";
import { api } from "@/modules/ui/ui/ui";

export type NewDatabaseView = Extract<View["type"], "table" | "board" | "calendar">;

// Blocks just put in, until their title is written: the keys typed since,
// and when the server knows the block (its data can be asked for then).
type Fresh = { id: string; ahead: TypedAhead; saved: Promise<void> };
const fresh = new Map<string, Fresh>();
export const freshDatabase = (block: string) => fresh.get(block);

export async function insertNewDatabase({
  editor,
  pageId,
  rowId,
  type,
  save,
  onNoRoom,
}: {
  editor: Editor;
  pageId: string;
  rowId: string | null;
  type: NewDatabaseView;
  save: () => Promise<unknown>;
  // The caret stands where no database fits: it is there as a sub-page.
  onNoRoom: () => void;
}) {
  const creator = subPageCreator();
  if (!creator) return;
  const ahead = typeAhead();
  // What was typed meanwhile goes into the text when nothing came of it.
  const giveUp = () => {
    const typed = ahead.cancel();
    if (typed && !editor.isDestroyed) editor.chain().focus().command(({ tr }) => !!tr.insertText(typed)).run();
  };
  try {
    const created = await creator.create(pageId, rowId, "database");
    if (!created) return giveUp();
    const { database } = await api<{ database: { views: View[] } }>(`/api/pages/${created.id}`);
    const view = database.views.find((v) => v.type === type) ?? database.views[0];
    if (editor.isDestroyed) return void ahead.cancel();
    const block = crypto.randomUUID();
    let saved = () => {};
    fresh.set(block, { id: created.id, ahead, saved: new Promise((done) => (saved = done)) });
    beginUndoStep(editor.state);
    editor
      .chain()
      .command(({ tr, state }) => {
        if (state.selection instanceof NodeSelection) tr.setSelection(Selection.near(tr.doc.resolve(state.selection.to)));
        return true;
      })
      .insertContent({
        type: "linkedDatabase",
        attrs: { id: block, source: created.id, version: "1", views: JSON.stringify([{ ...view, id: crypto.randomUUID() }]), blockId: newBlockId() },
      })
      .run();
    beginUndoStep(editor.state);
    if (!placeOf(editor, block)) {
      fresh.delete(block);
      giveUp();
      onNoRoom();
      return;
    }
    await Promise.race([save().catch(() => undefined), new Promise((done) => setTimeout(done, 4000))]);
    saved();
  } catch (error) {
    giveUp();
    throw error;
  }
}

function placeOf(editor: Editor, block: string): { pos: number; end: number } | null {
  let place: { pos: number; end: number } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "linkedDatabase" && node.attrs.id === block) place = { pos, end: pos + node.nodeSize };
    return !place;
  });
  return place;
}

// The caret into the line below the block; without one, a new line.
function writeBelow(editor: Editor, block: string) {
  const place = placeOf(editor, block);
  if (!place) return;
  const { doc, schema } = editor.state;
  const next = doc.resolve(place.end).nodeAfter;
  const tr = editor.state.tr;
  if (!next?.isTextblock) tr.insert(place.end, schema.nodes.paragraph.create());
  editor.view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(place.end + 1))).scrollIntoView());
  editor.view.focus();
}

// The new database's title, ready to type; Enter goes on below the block,
// Escape leaves it "Ohne Titel".
export function NewDatabaseTitle({ editor, block, onNamed, onError }: { editor: Editor; block: string; onNamed: (title: string | null) => void; onError: (message: string) => void }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const live = useRef("");
  live.current = title;
  const save = (keep: boolean) => {
    const entry = fresh.get(block);
    if (!entry) return null;
    fresh.delete(block);
    const name = keep ? live.current.trim() : "";
    if (name) void subPageCreator()?.rename(entry.id, name).catch((error: Error) => onError(error.message));
    return name || null;
  };
  const saveNow = useRef(save);
  saveNow.current = save;
  useEffect(() => {
    const entry = fresh.get(block);
    if (!entry) return;
    const left = entry.ahead.left(),
      typed = entry.ahead.cancel();
    setTitle((now) => now || typed.trimStart());
    if (!left) input.current?.focus();
    // Another page opened meanwhile: what stands there is kept.
    return () => {
      if (live.current.trim()) saveNow.current(true);
    };
  }, [block]);
  // (The blur after Enter comes too late: it is named.)
  const finish = (keep: boolean) => {
    if (fresh.has(block)) onNamed(save(keep));
  };
  return (
    <input
      ref={input}
      className="linked-database-title"
      aria-label={t("Titel der Datenbank", "Database title")}
      placeholder={t("Ohne Titel", "Untitled")}
      maxLength={200}
      value={title}
      onChange={(event) => setTitle(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
        event.preventDefault();
        event.stopPropagation();
        finish(event.key === "Enter");
        writeBelow(editor, block);
      }}
    />
  );
}
