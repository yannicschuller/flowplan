import type { Dispatch, SetStateAction } from "react";
import type { useT } from "@/modules/i18n/ui/i18n";
import type { usePageSelection } from "./use-page-selection";
import type { Page, Bootstrap } from "@/modules/shared/types";
import { Modal } from "@/modules/ui/ui/ui";
import { searchHoldsEscape, touchInput, MoveTargetPicker } from "@/modules/documents/ui/move-target-picker";
export function BulkMoveDialog({
  bulkDialog,
  setBulkDialog,
  t,
  bulkSearch,
  submitBulkMove,
  bulkTarget,
  bulkTargets,
  setBulkTarget,
  activePages,
  boot,
  bulkIntoDatabase,
  bulkAsRecords,
  setBulkAsRecords,
  selectedPages,
  bulkBusy,
}: {
  bulkDialog: "move" | "delete" | null;
  setBulkDialog: Dispatch<SetStateAction<"move" | "delete" | null>>;
  t: ReturnType<typeof useT>;
  bulkSearch: ReturnType<typeof usePageSelection>["bulkSearch"];
  submitBulkMove: ReturnType<typeof usePageSelection>["submitBulkMove"];
  bulkTarget: string;
  bulkTargets: ReturnType<typeof usePageSelection>["bulkTargets"];
  setBulkTarget: Dispatch<SetStateAction<string>>;
  activePages: Page[];
  boot: Bootstrap;
  bulkIntoDatabase: ReturnType<typeof usePageSelection>["bulkIntoDatabase"];
  bulkAsRecords: boolean;
  setBulkAsRecords: Dispatch<SetStateAction<boolean>>;
  selectedPages: string[];
  bulkBusy: boolean;
}) {
  return (
    <>
    <Modal sheet
      open={bulkDialog === "move"}
      onClose={() => setBulkDialog(null)}
      title={t("Seiten verschieben", "Move pages")}
      onEscapeKeyDown={searchHoldsEscape}
      onOpenAutoFocus={(e) => {
        // The search first on computers (#929); on touch the keyboard
        // would cover the list.
        if (touchInput()) return;
        e.preventDefault();
        bulkSearch.current?.focus();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitBulkMove(bulkTarget);
        }}
      >
        <MoveTargetPicker
          options={bulkTargets}
          value={bulkTarget}
          onChange={setBulkTarget}
          // Enter on a database chooses it first, so "Als Einträge" /
          // "Als Unterseiten" can be seen; Enter again moves.
          onConfirm={(v) => (v !== bulkTarget && activePages.some((p) => `page:${p.id}` === v && p.kind === "database") ? setBulkTarget(v) : submitBulkMove(v))}
          workspaceId={boot.workspace.id}
          label={t("Ziel suchen", "Search destination")}
          inputRef={bulkSearch}
        />
        {bulkIntoDatabase && (
          <fieldset className="bulk-move-as">
            <legend>{t("In die Datenbank", "Into the database")}</legend>
            <label className="checkbox-label">
              <input type="radio" name="bulk-move-as" checked={bulkAsRecords} onChange={() => setBulkAsRecords(true)} />
              {t("Als Einträge", "As records")}
            </label>
            <label className="checkbox-label">
              <input type="radio" name="bulk-move-as" checked={!bulkAsRecords} onChange={() => setBulkAsRecords(false)} />
              {t("Als Unterseiten", "As sub-pages")}
            </label>
          </fieldset>
        )}
        <p className="muted">
          {bulkIntoDatabase && bulkAsRecords
            ? t(
                `${selectedPages.length} Seiten werden Einträge der Datenbank. Was sich dabei ändert, siehst du im nächsten Schritt.`,
                `${selectedPages.length} pages become records of the database. The next step shows what changes.`,
              )
            : `${selectedPages.length} ${t("Seiten mit ihren Unterseiten verschieben.", "Move pages with their sub-pages.")}`}
        </p>
        <div className="modal-actions">
          <button
            type="button"
            className="button"
            onClick={() => setBulkDialog(null)}
          >
            {t("Abbrechen", "Cancel")}
          </button>
          <button
            className="button primary"
            disabled={!bulkTarget || bulkBusy}
          >
            {t("Verschieben", "Move")}
          </button>
        </div>
      </form>
    </Modal>
    </>
  );
}
