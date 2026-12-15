"use client";
// The dialog of a date chip in a document (#983, modules/document-model/date-chip-node.ts):
// opened by a click on the chip (or Enter on the selected chip). The date
// field is the one of date properties (modules/ui/ui/date-input.tsx): the
// day, "+ Uhrzeit", "Jetzt", "Datum entfernen" (which removes the chip).
// Every change goes into the text at once (and to everyone editing with
// you); "Journal-Tag öffnen" opens that day of the journal.
import { CalendarBlank } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import DateInput from "@/modules/ui/ui/date-input";
import { chipFieldValue, chipFromField, validChipZone, type DateChipValue } from "@/modules/document-model/date-chip";
import { readerZone, shownDateChip } from "@/modules/document-model/date-chip-show";

export function DateChipDialog({
  value,
  onChange,
  onRemove,
  onClose,
  onCloseAutoFocus,
  journal,
}: {
  // null: closed.
  value: DateChipValue | null;
  onChange: (value: DateChipValue) => void;
  onRemove: () => void;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  // "Journal-Tag öffnen": `available` when the day has an entry (or is today).
  journal: { available: boolean; open: () => void } | null;
}) {
  const t = useT();
  // A time stays in the zone it was written in; a fixed offset (imported
  // text) and a plain day take the reader's.
  const zone = value?.time && validChipZone(value.zone) && !/^[+-]/.test(value.zone) ? value.zone : readerZone();
  return (
    <Modal sheet open={!!value} onClose={onClose} onCloseAutoFocus={onCloseAutoFocus} title={t("Datum ändern", "Change date")} className="date-chip-dialog">
      {value && (
        <>
          <p className="muted date-chip-dialog-shown">{shownDateChip(value).title}</p>
          <DateInput
            name={t("Datum", "Date")}
            value={chipFieldValue(value)}
            timeZone={zone}
            commit="change"
            calendar="open"
            onChange={(next) => {
              if (!next) return onRemove();
              const chip = chipFromField(next, zone);
              if (chip) onChange(chip);
            }}
          />
          <div className="modal-actions">
            {journal && (
              <button
                type="button"
                className="button"
                disabled={!journal.available}
                title={journal.available ? undefined : t("Für diesen Tag gibt es keinen Eintrag.", "There is no entry for this day.")}
                onClick={journal.open}
              >
                <CalendarBlank aria-hidden />
                {t("Journal-Tag öffnen", "Open journal day")}
              </button>
            )}
            <button type="button" className="button primary" onClick={onClose}>
              {t("Fertig", "Done")}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
