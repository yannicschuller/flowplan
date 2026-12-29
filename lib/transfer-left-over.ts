// After copying or moving records into another database (lib/row-transfer.ts):
// how many values did not fit their property there. `kept` are in the
// record's text now, `unread` (properties not everyone may read) are not.
export function leftOverMessage(result: { kept?: number; unread?: number }, t: (de: string, en: string) => string) {
  const kept = result.kept || 0,
    unread = result.unread || 0;
  const said: string[] = [];
  if (kept)
    said.push(
      kept === 1
        ? t("1 Wert passt dort nicht in seine Eigenschaft und steht jetzt unten im Text des Eintrags.", "1 value does not fit its property there and is now at the end of the record's text.")
        : t(`${kept} Werte passen dort nicht in ihre Eigenschaft und stehen jetzt unten im Text der Einträge.`, `${kept} values do not fit their property there and are now at the end of the records' text.`),
    );
  if (unread)
    said.push(
      unread === 1
        ? t("1 Wert einer eingeschränkten Eigenschaft passt dort nicht und fehlt.", "1 value of a restricted property does not fit there and is missing.")
        : t(`${unread} Werte eingeschränkter Eigenschaften passen dort nicht und fehlen.`, `${unread} values of restricted properties do not fit there and are missing.`),
    );
  return said.join(" ");
}
