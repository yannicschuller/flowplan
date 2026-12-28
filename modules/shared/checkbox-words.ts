// "Yes" and "No" as every interface language writes them, for imports: the
// Markdown export writes checkboxes in the reader's language
// (tests/zip-import-languages.test.ts compares with locales/*.json).
const YES = new Set(["yes", "true", "ja", "wahr", "sí", "si", "oui", "हाँ", "हां", "tak", "sim", "да", "是", "はい"]);
const NO = new Set(["no", "false", "nein", "falsch", "non", "नहीं", "nie", "não", "nao", "нет", "否", "いいえ"]);
export function yesNoWord(raw: string): boolean | null {
  const value = raw.trim().normalize("NFC").toLowerCase();
  return YES.has(value) ? true : NO.has(value) ? false : null;
}
