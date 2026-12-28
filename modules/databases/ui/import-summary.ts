// The words for an import by a key column (#1175, modules/databases/import-keys.ts): the
// preview in the mapping step (modules/databases/ui/import-mapping.tsx) and the
// result after the import (modules/screens/ui/database-view.tsx).
import type { ImportSummary } from "@/modules/databases/import-keys";
import { skippedTotal } from "@/modules/databases/import-keys";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";

type T = (de: string, en: string) => string;
const count = (n: number) => n.toLocaleString(LOCALE_TAG);

// "1.200 aktualisiert · 30 neu · 4 übersprungen".
export function summaryLine(t: T, s: ImportSummary) {
  return [
    t(`${count(s.updated)} aktualisiert`, `${count(s.updated)} updated`),
    t(`${count(s.added)} neu`, `${count(s.added)} added||count`),
    t(`${count(skippedTotal(s))} übersprungen`, `${count(skippedTotal(s))} skipped`),
  ].join(" · ");
}

// Why rows are skipped, one sentence per reason.
export function skippedReasons(t: T, s: ImportSummary) {
  const k = s.skipped;
  return [
    k.duplicateInFile > 0 &&
      t(
        `${count(k.duplicateInFile)} Zeilen haben einen Schlüssel, der in der Datei mehrfach vorkommt.`,
        `${count(k.duplicateInFile)} rows have a key that appears more than once in the file.`,
      ),
    k.duplicateInDatabase > 0 &&
      t(
        `${count(k.duplicateInDatabase)} Schlüssel passen zu mehreren Einträgen der Datenbank.`,
        `${count(k.duplicateInDatabase)} keys match several records of the database.`,
      ),
    k.noKey > 0 && t(`${count(k.noKey)} Zeilen haben keinen Schlüssel.`, `${count(k.noKey)} rows have no key.`),
    k.readOnly > 0 &&
      t(`${count(k.readOnly)} passende Einträge sind für dich schreibgeschützt.`, `${count(k.readOnly)} matching records are read-only for you.`),
    k.notAdded > 0 &&
      t(`${count(k.notAdded)} Zeilen ohne Treffer bleiben draußen.`, `${count(k.notAdded)} rows without a match are left out.`),
  ].filter((line): line is string => !!line);
}
