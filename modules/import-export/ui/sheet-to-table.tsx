"use client";
// "In Tabelle umwandeln" (#790): a spreadsheet card (.csv, .xlsx,
// .numbers) in a document becomes an embedded table. The dialog asks for
// the sheet (only when the workbook has several –
// modules/import-export/ui/sheet-records-import.tsx SheetPicker), whether the first row names the columns, and whether the
// file stays ("Datei behalten": the table goes right below the card) or
// the table takes its place ("Datei ersetzen"). The server makes the sheet
// a database below this document, typed as "Als Datenbank" does
// (POST /api/files/<id>/sheet with `parentId`, modules/import-export/sheet-database.ts); the
// embed (a linkedDatabase block) then goes in through the editor, so the
// other editors get it as any block – in one step: undo takes the embed
// away (and brings the card back), the database stays as a sub-page.
// Removing the card deletes nothing: the file stays the page's, listed in
// the media library (as unused once nothing refers to it).
//
// Loaded only when chosen (modules/screens/ui/editor.tsx), out of the document
// page's first load.
import { useCallback, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { Editor } from "@tiptap/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { applyBlockChange } from "@/modules/documents/block-shortcuts";
import { linkableBlocks, newBlockId, validBlockId } from "@/modules/document-model/block-ids";
import { actionMessage } from "./action-error";
import { sheetKindOf } from "@/modules/files/sheet-files";
import type { View } from "@/modules/shared/types";
import { useT } from "@/modules/i18n/ui/i18n";
import { SheetPicker } from "./sheet-records-import";
import { showToast } from "@/modules/ui/ui/toast";
import { api, needsConnection } from "@/modules/ui/ui/ui";

type Created = { id: string; title: string; rows: number; truncated: boolean; view: View };

// The card again – it may have moved while the database was made: its
// position if it is still there, else the same card elsewhere, else -1.
function findCard(doc: PMNode, pos: number, card: PMNode) {
  if (doc.nodeAt(pos) === card) return pos;
  let at = -1;
  doc.descendants((node, p) => {
    if (at >= 0) return false;
    if (node === card || (node.type.name === "media" && node.attrs.src === card.attrs.src && node.eq(card))) {
      at = p;
      return false;
    }
    return true;
  });
  return at;
}

// The embed at the card (below it, or in its place), in one step.
export function embedSheetTable(editor: Editor, pos: number, card: PMNode, created: Pick<Created, "id" | "view">, keep: boolean) {
  const at = findCard(editor.state.doc, pos, card);
  if (at < 0) return false;
  const embed = editor.schema.nodes.linkedDatabase.create({
    id: crypto.randomUUID(),
    source: created.id,
    version: "1",
    views: JSON.stringify([{ ...created.view, id: crypto.randomUUID() }]),
    // In the card's place: its block id, so links to the block keep working.
    blockId: (!keep && validBlockId(card.attrs.blockId)) || newBlockId(),
  });
  const tr = keep ? editor.state.tr.insert(at + card.nodeSize, embed) : editor.state.tr.replaceWith(at, at + card.nodeSize, embed);
  const embedAt = keep ? at + card.nodeSize : at;
  // The blocks next to it get their ids in this step too (BlockIds would
  // name them a moment later – a second undo step), as the table's
  // "In Datenbank umwandeln" does.
  const seen = new Set<string>();
  for (const { node, pos: blockPos } of linkableBlocks(tr.doc)) {
    const own = validBlockId(node.attrs.blockId);
    if (own && !seen.has(own)) {
      seen.add(own);
      continue;
    }
    if (blockPos > embedAt + embed.nodeSize || blockPos + node.nodeSize < at) continue;
    let fresh = newBlockId();
    while (seen.has(fresh)) fresh = newBlockId();
    seen.add(fresh);
    tr.setNodeAttribute(blockPos, "blockId", fresh);
  }
  tr.setSelection(NodeSelection.create(tr.doc, embedAt));
  applyBlockChange(editor, tr.scrollIntoView());
  return true;
}

export default function SheetToTable({
  editor,
  pageId,
  pos,
  card,
  sync,
  onClose,
}: {
  editor: Editor;
  // The document the card is in.
  pageId: string;
  pos: number;
  card: PMNode;
  sync: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const src = String(card.attrs.src || "");
  const name = String(card.attrs.title || "") || "CSV";
  const csv = sheetKindOf(name) === "csv";
  // The names of the workbook's sheets (a CSV has one); null while read.
  const [sheets, setSheets] = useState<string[] | null>(csv ? [name] : null);
  const [header, setHeader] = useState(true);
  const [keep, setKeep] = useState(true);
  const [error, setError] = useState("");
  const loadSheets = useCallback(async (signal: AbortSignal) => {
    if (csv) return;
    const preview = await api<{ sheets: string[] }>(`${src}/sheet?sheet=0`, undefined, {}, signal);
    return preview.sheets.length ? preview.sheets : [name];
  }, [csv, src, name]);
  useAbortableTask(loadSheets, {
    onSuccess: (names) => { if (names) setSheets(names); },
    onError: (cause) => {
      setError(actionMessage(cause));
      setSheets([name]);
    },
  });
  async function convert(sheet: number) {
    if (needsConnection()) return;
    setError("");
    let created: Created;
    try {
      created = await api<Created>(`${src}/sheet`, { sheet, header, parentId: pageId });
    } catch (e) {
      setError(actionMessage(e));
      return;
    }
    window.dispatchEvent(new Event("flowplan:pages-changed"));
    onClose();
    const open = () => {
      window.location.hash = `page=${created.id}`;
    };
    if (editor.isDestroyed || !embedSheetTable(editor, pos, card, created, keep)) {
      showToast({
        text: t("Die Datei wurde inzwischen entfernt.", "The file has been removed in the meantime."),
        detail: t("Die Tabelle liegt als Unterseite bereit.", "The table is ready as a sub-page."),
        action: { label: t("Tabelle öffnen", "Open table"), run: open },
      });
      return;
    }
    editor.commands.focus();
    await sync();
    showToast({
      text: t("In Tabelle umgewandelt", "Converted to table"),
      detail: [
        created.truncated
          ? t("Nur die ersten 5.000 Zeilen und 200 Spalten wurden übernommen.", "Only the first 5,000 rows and 200 columns were taken over.")
          : "",
        keep
          ? t("Rückgängig machen nimmt die Tabelle wieder heraus; sie bleibt als Unterseite erhalten.", "Undo takes the table out again; it stays as a sub-page.")
          : t("Rückgängig machen holt die Datei zurück; die Tabelle bleibt als Unterseite erhalten.", "Undo brings the file back; the table stays as a sub-page."),
      ]
        .filter(Boolean)
        .join(" "),
      duration: 10000,
      action: { label: t("Tabelle öffnen", "Open table"), run: open },
    });
  }
  return (
    <SheetPicker
      title={t(`„${name}“ in Tabelle umwandeln`, `Convert “${name}” to table`)}
      sheets={sheets}
      action={t("Umwandeln", "Convert")}
      hint={t(
        "Die Tabelle wird eine Datenbank, als Unterseite dieses Dokuments, und hier eingebettet. Die Datei selbst bleibt unverändert unter den Medien der Seite.",
        "The table becomes a database, as a sub-page of this document, and is embedded here. The file itself stays unchanged in the page's media.",
      )}
      onClose={onClose}
      onChoose={convert}
    >
      <label className="checkbox-label sheet-to-table-header">
        <input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />
        {t("Kopfzeile: Die erste Zeile nennt die Spalten", "Header row: the first row names the columns")}
      </label>
      <fieldset className="sheet-import-sheets display-grid gap-fixed-6 m-[0_0_theme(--spacing-fixed-12)] p-[0] [border:0]">
        <legend>{t("Die Datei", "The file")}</legend>
        <label className="checkbox-label">
          <input type="radio" name="sheet-file" checked={keep} onChange={() => setKeep(true)} />
          {t("Datei behalten – die Tabelle kommt unter die Karte", "Keep file – the table goes below the card")}
        </label>
        <label className="checkbox-label">
          <input type="radio" name="sheet-file" checked={!keep} onChange={() => setKeep(false)} />
          {t("Datei ersetzen – die Tabelle kommt an ihre Stelle", "Replace file – the table takes its place")}
        </label>
      </fieldset>
      {error && (
        <p className="form-error text-danger [font-size:var(--text-md)] wrap-anywhere" role="alert">
          {error}
        </p>
      )}
    </SheetPicker>
  );
}
