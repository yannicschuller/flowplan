"use client";
// An import that broke off before is started again in this tab (#2081,
// lib/unfinished-imports.ts). Nothing is guessed from what was deleted
// meanwhile: the person says whether only the rest comes in or everything
// again. Asked before anything is sent; false: nothing starts.
import { LOCALE_TAG, tr } from "@/lib/locale-tag";
import { forgetImport, importBegun } from "@/lib/unfinished-imports";
import { confirmEither } from "./confirm-dialog";

export async function importAgain(scope: string): Promise<boolean> {
  if (!importBegun(scope)) return true;
  const rest = await confirmEither(
    tr("Dieser Import ist schon einmal abgebrochen. Nur den Rest importieren oder alles noch einmal?", "This import stopped before it was finished. Import only the rest, or everything again?"),
    tr("Nur den Rest", "Only the rest"),
    tr("Alles noch einmal", "Everything again"),
  );
  if (rest === false) forgetImport(scope);
  return rest !== null;
}

// Cancelled while the server was still adding these records.
export const mayComeIn = (from: number, to: number) => {
  const [first, last] = [from, to].map((n) => n.toLocaleString(LOCALE_TAG));
  return tr(`Die Einträge ${first}–${last} können noch dazukommen.`, `Records ${first}–${last} may still come in.`);
};
