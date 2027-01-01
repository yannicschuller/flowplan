// The question before pages go to the trash – only when public links end
// with them for good or a public form goes off; `linked` and `forms` are the
// server's answer ("page.trashCheck", lib/page-trash.ts), pages below the
// chosen ones included. Null: nothing to ask, "Rückgängig" is enough.
import { tr } from "./locale-tag";

export function trashQuestion(pages: { id: string; title?: string }[], linked: string[], forms: string[] = []): string | null {
  if (!linked.length && !forms.length) return null;
  const title = pages[0]?.title?.trim() || tr("Ohne Titel", "Untitled"),
    n = pages.length;
  const chosen = new Set(pages.map((p) => p.id));
  const below = [...linked, ...forms].some((id) => !chosen.has(id));
  // Whole sentences: "3 pages" on its own has another form in Polish or Russian.
  const question =
    n === 1
      ? below
        ? tr(`„${title}“ samt Unterseiten in den Papierkorb legen?`, `Move “${title}” including sub-pages to the trash?`)
        : tr(`„${title}“ in den Papierkorb legen?`, `Move “${title}” to the trash?`)
      : below
        ? tr(`${n} Seiten samt Unterseiten in den Papierkorb legen?`, `Move ${n} pages including sub-pages to the trash?`)
        : tr(`${n} Seiten in den Papierkorb legen?`, `Move ${n} pages to the trash?`);
  const links = !linked.length
    ? ""
    : n === 1 && !below
      ? tr("Ihr öffentlicher Link endet endgültig, auch nach dem Wiederherstellen.", "Its public link ends for good, also after restoring.")
      : linked.length === 1
        ? tr("1 davon hat einen öffentlichen Link. Er endet endgültig, auch nach dem Wiederherstellen.", "1 of them has a public link. It ends for good, also after restoring.")
        : tr(
            `${linked.length} davon haben einen öffentlichen Link. Diese Links enden endgültig, auch nach dem Wiederherstellen.`,
            `${linked.length} of them have a public link. These links end for good, also after restoring.`,
          );
  const off = !forms.length
    ? ""
    : n === 1 && !below
      ? tr("Ihr öffentliches Formular bleibt danach aus, bis du es wieder einschaltest.", "Its public form then stays off until you switch it on again.")
      : forms.length === 1
        ? tr("1 davon hat ein öffentliches Formular. Es bleibt danach aus, bis du es wieder einschaltest.", "1 of them has a public form. It then stays off until you switch it on again.")
        : tr(
            `${forms.length} davon haben ein öffentliches Formular. Sie bleiben danach aus, bis du sie wieder einschaltest.`,
            `${forms.length} of them have a public form. They then stay off until you switch them on again.`,
          );
  return [question, links, off].filter(Boolean).join(" ");
}
