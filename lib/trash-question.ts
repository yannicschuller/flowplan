// The question before pages go to the trash – only when public links end
// with them for good; `linked` is the server's answer ("page.trashCheck",
// lib/page-trash.ts), pages below the chosen ones included. Null: nothing
// to ask, "Rückgängig" is enough.
import { tr } from "./locale-tag";

export function trashQuestion(pages: { id: string; title?: string }[], linked: string[]): string | null {
  if (!linked.length) return null;
  const title = pages[0]?.title?.trim() || tr("Ohne Titel", "Untitled"),
    n = pages.length;
  const chosen = new Set(pages.map((p) => p.id));
  const below = linked.some((id) => !chosen.has(id));
  // Whole sentences: "3 pages" on its own has another form in Polish or Russian.
  const question =
    n === 1
      ? below
        ? tr(`„${title}“ samt Unterseiten in den Papierkorb legen?`, `Move “${title}” including sub-pages to the trash?`)
        : tr(`„${title}“ in den Papierkorb legen?`, `Move “${title}” to the trash?`)
      : below
        ? tr(`${n} Seiten samt Unterseiten in den Papierkorb legen?`, `Move ${n} pages including sub-pages to the trash?`)
        : tr(`${n} Seiten in den Papierkorb legen?`, `Move ${n} pages to the trash?`);
  const consequence =
    n === 1 && !below
      ? tr("Ihr öffentlicher Link endet endgültig, auch nach dem Wiederherstellen.", "Its public link ends for good, also after restoring.")
      : linked.length === 1
        ? tr("1 davon hat einen öffentlichen Link. Er endet endgültig, auch nach dem Wiederherstellen.", "1 of them has a public link. It ends for good, also after restoring.")
        : tr(
            `${linked.length} davon haben einen öffentlichen Link. Diese Links enden endgültig, auch nach dem Wiederherstellen.`,
            `${linked.length} of them have a public link. These links end for good, also after restoring.`,
          );
  return `${question} ${consequence}`;
}
