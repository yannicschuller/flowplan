"use client";
// The dialog of a date chip in a document (#983, lib/date-chip-node.ts):
// opened by a click on the chip (or Enter on the selected chip). The date
// field is the one of date properties (components/date-input.tsx): the
// day, "+ Uhrzeit", "Jetzt", "Datum entfernen" (which removes the chip).
// Every change goes into the text at once (and to everyone editing with
// you); "Journal-Tag öffnen" opens that day of the journal. On phones it is
// the date sheet of a record's property (components/database-phone-date.tsx).
import { lazy, Suspense } from "react";
import { CalendarBlank } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { Modal } from "./ui";
import DateInput from "./date-input";
import { useMedia } from "./use-media";
import { loadView } from "./load-view";
import { chipFieldValue, chipFromField, validChipZone, type DateChipValue } from "@/lib/date-chip";
import { readerZone, shownDateChip } from "@/lib/date-chip-show";
import { phoneChunk } from "@/lib/phone-chunk";
import { SHEET_MEDIA } from "@/lib/sheet-media";

// Only phones need it: out of the document page's first load.
const loadPhoneDate = phoneChunk(() => import("./database-phone-date"), SHEET_MEDIA);
const PhoneDatePanel = lazy(() => loadView(() => loadPhoneDate().then((m) => ({ default: m.PhoneDatePanel }))));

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
  const phone = useMedia(SHEET_MEDIA);
  // A time stays in the zone it was written in; a fixed offset (imported
  // text) and a plain day take the reader's.
  const zone = value?.time && validChipZone(value.zone) && !/^[+-]/.test(value.zone) ? value.zone : readerZone();
  const change = (next: string) => {
    if (!next) return onRemove();
    const chip = chipFromField(next, zone);
    if (chip) onChange(chip);
  };
  const journalDay = journal && (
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
  );
  return (
    <Modal
      sheet
      open={!!value}
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      title={t("Datum ändern", "Change date")}
      className={phone ? "phone-quick-field-sheet" : "date-chip-dialog"}
    >
      {value &&
        (phone ? (
          <Suspense fallback={null}>
            <PhoneDatePanel name={t("Datum", "Date")} value={chipFieldValue(value)} timeZone={zone} onChange={change} action={journalDay} onDone={onClose} />
          </Suspense>
        ) : (
          <>
            <p className="muted date-chip-dialog-shown">{shownDateChip(value).title}</p>
            <DateInput name={t("Datum", "Date")} value={chipFieldValue(value)} timeZone={zone} commit="change" calendar="open" onChange={change} />
            <div className="modal-actions">
              {journalDay}
              <button type="button" className="button primary" onClick={onClose}>
                {t("Fertig", "Done")}
              </button>
            </div>
          </>
        ))}
    </Modal>
  );
}
