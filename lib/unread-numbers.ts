// After copying or moving records into a database whose property of the same
// name holds numbers (lib/row-transfer.ts): how many texts were no number.
export const unreadNumbers = (n: number, t: (de: string, en: string) => string) =>
  n === 1
    ? t("1 Wert war keine Zahl und fehlt dort.", "1 value was not a number and is missing there.")
    : t(`${n} Werte waren keine Zahlen und fehlen dort.`, `${n} values were not numbers and are missing there.`);
