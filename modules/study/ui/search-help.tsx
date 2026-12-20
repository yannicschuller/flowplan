"use client";
// The search by learning state (#814, modules/study/study-search.ts) explained: a
// fold-out list of what the card list's search field and "Pauken" take.
import { useT } from "@/modules/i18n/ui/i18n";

// Tailwind (unit U4+): a term and its meaning side by side, stacked at 560px
// and below (study-search-narrow).
const TERM = "display-grid grid-cols-[minmax(0,15em)_minmax(0,1fr)] gap-2 study-search-narrow:grid-cols-[minmax(0,1fr)] study-search-narrow:gap-0";

export function StudySearchHelp() {
  const t = useT();
  const rows: [string, string][] = [
    ["is:due", t("fällig (heute oder überfällig)", "due (today or overdue)")],
    ["is:new · is:learning · is:review", t("nach Zustand", "by state")],
    ["is:suspended · is:buried · is:leech", t("ausgesetzt, zurückgestellt, Lernbremse", "suspended, buried, leech")],
    ["is:flagged · flag:1", t("markiert (1 rot, 2 orange, 3 grün, 4 blau; 0 ohne)", "flagged (1 red, 2 orange, 3 green, 4 blue; 0 none)")],
    ["tag:biologie · tag:bio*", t("Tag (mit * am Anfang passend)", "tag (with * matching the start)")],
    ["type:cloze", t("Kartentyp: basic, cloze, typed, choice, occlusion", "card type: basic, cloze, typed, choice, occlusion")],
    ["prop:due<=3", t("fällig in höchstens 3 Tagen (0 heute, negativ überfällig)", "due within 3 days (0 today, negative overdue)")],
    ["prop:ivl>=30", t("Intervall in Tagen", "interval in days")],
    ["prop:lapses>2", t("öfter als zweimal vergessen", "forgotten more than twice")],
    ["prop:s<10 · prop:d>7", t("Stabilität (Tage), Schwierigkeit (1–10)", "stability (days), difficulty (1–10)")],
    ["-is:new", t("ein Minus davor schließt aus", "a minus in front excludes")],
  ];
  return (
    <details className="mx-0 mt-1.5 mb-0 text-md">
      <summary className="cursor-pointer text-secondary-text">{t("Suche nach Lernstand", "Search by learning state")}</summary>
      <p className="muted mx-0 my-1.5">
        {t(
          "Wörter suchen in Vorder- und Rückseite. Mehrere Angaben gelten zusammen; Anführungszeichen halten Wörter zusammen.",
          "Words search the front and back. Several terms apply together; quotes keep words together.",
        )}
      </p>
      <dl className="display-grid m-0 gap-1">
        {rows.map(([code, text]) => (
          <div key={code} className={TERM}>
            <dt className="m-0 wrap-anywhere">
              <code>{code}</code>
            </dt>
            <dd className="m-0 wrap-anywhere">{text}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
