---
keywords: Abfrage, Abfrage-Block, Aufgaben-Abfrage, Dataview, Tasks-Plugin, gespeicherte Suche, Sammlung im Dokument, Filter, Liste, Tabelle, Karten, live, offene Aufgaben, fällig diese Woche
---

# Abfrage-Block

Ein Abfrage-Block zeigt im Dokument, was eine [Sammlung](/search-and-notifications#sammlungen) oder ein Filter gerade findet – oder deine offenen Aufgaben – und bleibt dabei aktuell.

## Abfrage einfügen {since=0.13.0}

Tippe `/abfrage` und wähle **Abfrage**. Der Block öffnet gleich seine Einstellungen (später über ⚙ oben rechts im Block):

- **Quelle:** eine **Sammlung**, die du siehst, oder **Filter** – dieselben Bedingungen wie beim Anlegen einer Sammlung: Tags, Eigenschaften, erstellt oder geändert von, erstellt oder geändert am, Art, Bereich, Titel und Text, verknüpft mit UND, ODER und NICHT. **Als Text bearbeiten** zeigt die Abfrage in der [Suchsprache](/search-and-notifications#verknuepfen-und-oder-nicht), etwa `#Projekt -#Erledigt updated:-7d`.
- **Darstellung:** **Liste**, **Tabelle** (Titel und die gewählten Spalten) oder **Karten**. Als Spalten bzw. Angaben stehen Art, Bereich, Tags, Geändert, Erstellt, Erstellt von und die Seiteneigenschaften zur Wahl; unter **Eigenschaft eines Eintrags …** trägst du den Namen einer Datenbank-Eigenschaft ein.
- **Sortieren nach** Geändert, Erstellt, Titel oder einer gewählten Eigenschaft, auf- oder absteigend.
- **Gruppieren nach** Tag, Bereich, Art, Monat der Änderung oder Erstellung oder einer gewählten Eigenschaft.
- **Anzahl:** 10, 25 oder 50 Treffer; **Mehr anzeigen** lädt weitere (bis 200).
- **Überschrift:** steht über den Treffern; ohne eigene der Name der Sammlung.

Ein Klick auf einen Treffer öffnet die Seite oder den Eintrag. Archivierte Seiten und der Papierkorb bleiben außen vor.

## Aufgaben-Abfrage {since=0.13.0}

`/aufgaben-abfrage` fügt eine Abfrage für Aufgaben ein – aus [Aufgaben in Dokumenten](/tasks-in-documents) und aus Aufgaben-Datenbanken, wie sie auch **Meine Aufgaben** zeigt. Filtern kannst du nach

- **Status:** offen, erledigt oder alle;
- **Fällig:** überfällig, bis heute, diese Woche (7 Tage), mit oder ohne Datum oder ein Zeitraum;
- **Zugewiesen an:** mir, einer Person, niemandem oder allen;
- **Tag der Seite**, auf der die Aufgabe steht (bei Einträgen: der Datenbank);
- **Wo:** im ganzen Arbeitsbereich, auf dieser Seite und ihren Unterseiten, in einem Bereich oder unter einer Seite;
- **Priorität:** hoch, mittel oder niedrig – nur Einträge einer Datenbank mit einer Eigenschaft „Priorität“;
- **Aus:** Dokumenten, Datenbanken oder beidem.

Sortiert wird nach Fälligkeit (Überfälliges zuerst) oder nach Seite, gruppiert nach Fälligkeit, Seite, Bereich oder Person. Hakst du eine Aufgabe im Block ab, wird sie dort abgehakt, wo sie steht – im Dokument oder im Eintrag; offene Aufgaben verlassen den Block dann. Aufgaben, die du nicht bearbeiten darfst, zeigt der Block ohne Häkchen zum Ändern.

## Wer was sieht

Die Treffer rechnet der Server für jede Person aus, die die Seite liest – mit ihren eigenen Rechten. Zwei Personen können im selben Block also Verschiedenes sehen: nur Seiten und Bereiche, die sie lesen dürfen, keine privaten Einträge anderer, keine verborgenen Eigenschaften, keine Journale hinter einer PIN. Ende-zu-Ende-verschlüsselte Bereiche werden nicht durchsucht. Eine private Sammlung zeigt der Block nur ihrer Besitzerin; für alle anderen steht dort „Die Sammlung gibt es nicht mehr oder sie ist nicht mit dir geteilt.“ – nimm eine geteilte Sammlung oder Filter.

Der Block aktualisiert sich von selbst, sobald im Arbeitsbereich Seiten oder Aufgaben geändert werden, und mit ↻ von Hand. Im Dokument steht nur die Abfrage, nie ihr Ergebnis; sie ist rein deklarativ, ohne Code.

> [!NOTE]
> **Veröffentlichte Seiten und Freigabelinks** zeigen an der Stelle eines Abfrage-Blocks nichts – so gelangt nichts nach außen, was nur Mitglieder lesen dürfen.

## Export und Drucken

Markdown, Word, PDF, E-Book, Jira und Confluence enthalten das Ergebnis zum Zeitpunkt des Exports als feste Liste oder Tabelle (Aufgaben als Aufgabenliste) – so, wie du es lesen darfst. Beim Drucken erscheint, was der Block gerade zeigt. Sicherungen und Git-Exporte behalten statt des Ergebnisses einen Hinweis „Abfrage (nur in Flowplan)“.

> [!NOTE]
> Über die API liefert `GET /api/query-block?page=<Seite>&config=<Einstellungen>` die Treffer eines Blocks für die anfragende Person; `GET /api/query-block/options` die Sammlungen, Bereiche, Tags und Personen für die Einstellungen.
