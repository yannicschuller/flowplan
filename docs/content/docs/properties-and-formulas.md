---
keywords: Formel, Rollup, Relation, Verknüpfung, Berechnung
---

# Eigenschaften, Formeln und Rollups

Relationen verbinden Datenbanken, Rollups rechnen über verknüpfte Einträge, Formeln berechnen Werte aus Eigenschaften desselben Eintrags.

> [!NOTE]
> Hier geht es um die Eigenschaften von Datenbank-Einträgen. Die [Eigenschaften von Seiten](/page-tags#tags-und-eigenschaften) (unter dem Seitentitel) gelten im ganzen Arbeitsbereich oder nur in einem Bereich, siehe [Geltungsbereich](/page-tags#geltungsbereich-arbeitsbereich-oder-bereich).

## Eigenschaften bearbeiten

**Eigenschaft bearbeiten** im [Spaltenmenü](#menue-der-spaltenueberschrift) (ein Klick auf die Überschrift) oder **Ansicht und Eigenschaften** öffnet den Eigenschaftsdialog: Name, Typ (einer von {{facts.fieldTypes}} Eigenschaftstypen), Optionen und Format. Typwechsel übernehmen vorhandene Werte, soweit sie passen. Formate für Zahlen umfassen Währungen, Prozent, Dezimalstellen und Tausendertrennzeichen und gelten auch für Formeln mit Zahlenergebnis; Datumsfelder zeigen kurz, lang oder ISO und optional Uhrzeiten. Unter dem Feld blendet **+ Uhrzeit** ein Uhrzeitfeld ein, das mit 09:00 beginnt (ohne Datum für heute); **Uhrzeit entfernen** macht wieder einen ganztägigen Termin daraus, **Datum entfernen** löscht Datum und Uhrzeit. {since=0.9.8}

Das **Zeitformat** einer Datumseigenschaft steht auf **Automatisch**: Uhrzeiten folgen dem [Uhrzeitformat](/languages#uhrzeit-24-oder-12-stunden) der Person, die sie liest. **24 Stunden** oder **12 Stunden** legen es für alle fest. Eine Formel mit dem **Format** **Datum** zeigt ihr Ergebnis wie eine Datumseigenschaft, und ein Kalender kann Einträge danach platzieren, nur lesend; Exporte und API behalten den ISO-Wert. {since=0.16.0}

**Jetzt** daneben setzt mit einem Klick das heutige Datum und die aktuelle Uhrzeit in deiner Zeitzone ein – einmalig, danach änderst du beides wie gewohnt. {since=0.13.2}

Eine neue Eigenschaft legst du in jeder Ansicht über **⋯ → Eigenschaft hinzufügen …** an – auch in Listen, Boards und Galerien, die keine Spaltenköpfe haben; in Tabellen auch mit **+** am Ende der Spaltenköpfe ({since=0.15.1} das **⋯** daneben zeigt die sichtbaren Eigenschaften): Es öffnet sich eine Typenliste mit Suche, und ein Klick auf einen Typ legt die Eigenschaft sofort an – benannt nach dem Typ oder nach dem Namen, den du oben getippt hast. {since=0.13.0}

Eine Zahl kann eine eigene **Einheit** haben (bis 12 Zeichen, etwa kg, m, h oder m²), die hinter jedem Wert steht – „12,5 kg“, auch bei Summe, Durchschnitt, Minimum und Maximum. Du tippst nur die Zahl; „12 kg“ beim Einfügen oder im CSV-Import wird zu 12. Werte bleiben Zahlen, Sortieren, Filter und Summen funktionieren weiter, CSV-Export und API liefern die reine Zahl. Bei Währung und Prozent gibt es keine Einheit. {since=0.11.6}

Brauchst du bei einem Datum keine Uhrzeit – etwa in einem Formular, das andere ausfüllen –, schalte im Eigenschaftsdialog **Mit Uhrzeit** aus. {since=0.10.0} Dann gibt es **+ Uhrzeit** für diese Eigenschaft nirgends mehr: nicht in der Tabelle, im Eintrag, in Formularen und Umfragen, im Kalender und bei der Schnellerfassung. Werte, die schon eine Uhrzeit haben, bleiben so und zeigen sie weiter; **Uhrzeit entfernen** steht bei ihnen bereit, eine neue Uhrzeit lässt sich aber nicht mehr hinzufügen. Der Dialog zeigt, wie viele Einträge noch eine Uhrzeit haben. Über die API und MCP wird eine neue Uhrzeit abgelehnt; der CSV-Import, Automationen („Jetzt“) und die Schnellerfassung übernehmen nur das Datum. Eingeschaltet (Standard) ist alles wie bisher.

**URL, E-Mail und Telefon** erscheinen in Tabelle, Liste, Board, Galerie und im Eintrag als Link: Webadressen öffnen sich in einem neuen Tab (gekürzt auf Host und Pfad, die volle Adresse steht im Tooltip), E-Mail-Adressen im Mailprogramm, Telefonnummern in der Telefon-App. Zum Ändern klickst du auf den Stift neben dem Link (am Computer beim Überfahren oder mit der Tab-Taste, am Handy immer sichtbar) oder auf die freie Fläche der Zelle; <kbd>Enter</kbd> speichert, <kbd>Esc</kbd> verwirft. Nur `http://`- und `https://`-Adressen, E-Mail-Adressen und Telefonnummern werden zu Links – alles andere bleibt einfacher Text.

### Menü der Spaltenüberschrift {since=0.12.4}

Ein Klick auf die Überschrift einer Spalte in der Tabelle (oder Rechtsklick; auf Touchscreens kurz halten und loslassen; mit der Tastatur ++⇧ F10++) öffnet ihr Menü:

- **Eigenschaft bearbeiten**; **Typ ändern** {since=0.15.1}: alle Typen mit Symbol, bei Einträgen mit Werten nach einer Rückfrage; Typen mit Einstellungen öffnen den Dialog.
- **Filtern**, **Sortieren** (**Aufsteigend**, **Absteigend**, **Sortierung entfernen**; die Spalte wird die erste Sortierung), **Gruppieren** und **Berechnen** (die Auswahl der Fußzeile). {since=0.15.1}
- **Spalte fixieren** / **Fixierung lösen** {since=0.15.0} ([Tabelle](/views#tabelle)), **Spalte ausblenden** (nie den Titel), **Breite an Inhalt anpassen** (auch Doppelklick auf den Rand; 80 bis 800 px) und **Alle Spalten anpassen**.
- **Links einfügen**, **Rechts einfügen**, **Eigenschaft duplizieren** (ohne Werte) und **Eigenschaft löschen**. {since=0.15.1}

Angeboten wird, was du ändern darfst: die Einstellungen der Ansicht, wer sie ändern darf, der Rest nicht in verknüpften Datenbanken, deren Eigenschaften in der Quelldatenbank bearbeitet werden.

### Optionen umbenennen und zusammenführen

Einträge speichern bei Auswahl und Mehrfachauswahl den Namen der Option. Benennst du im Eigenschaftsdialog eine Option um, listet der Dialog vor dem Speichern, was sich mitändert, etwa *„Offen“ in „Zu erledigen“ umbenennen (12 Einträge).*

- **Einträge anpassen** nimmt den neuen Namen überall mit: in die Einträge (auch Datensatzvorlagen, Papierkorb und Formularentwürfe), in Filter, Gruppen und Board-Spalten der Ansichten, in [verknüpfte Ansichten](/views#verknuepfte-datenbanken) der Datenbank auf anderen Seiten und in die Regeln der Datenbank – Erledigt-Regel, Workflow, Automationen, Bedingungen in Formularen und die Status-Zuordnung der Issue-Synchronisierung. Die Einträge behalten ihren Wert unter dem neuen Namen; Workflow-Prüfungen und Automationen lösen dabei nicht aus. Vorher sichert Flowplan einen Stand im Versionsverlauf.
- **Zusammenführen:** Schreibst du den Namen einer anderen Option an die Stelle einer Option, werden die beiden zusammengeführt (*„Erledigt“ mit „Fertig“ zusammenführen*). Die Einträge bekommen die verbliebene Option, die ihre eigenen Regeln behält; die Einstellungen der zusammengeführten Option unter **Statusregeln und Erledigt** fallen weg – der Dialog weist darauf hin.
- **Nur Optionen speichern** speichert nur die Liste; Einträge, Filter und Regeln bleiben bei den alten Namen, wie früher.
- **Formeln** werden nicht umgeschrieben: Vergleicht eine Formel mit dem Namen einer Option (etwa `prop("Status") == "Offen"`), passe sie selbst an.

Umbenennen darf, wer die Eigenschaft bearbeiten darf. Für die [Tags des Arbeitsbereichs](/database-properties#mehrfachauswahl-mit-den-tags-des-arbeitsbereichs) gilt das Umbenennen unter **Einstellungen → Tags & Eigenschaften**.

## Abschnitte im Eintrag {since=0.12.3}

Hat eine Datenbank viele Eigenschaften, gliederst du sie im geöffneten Eintrag in benannte Abschnitte – etwa „Kontakt“, „Vertrag“ und „Intern“. Das geht mit denselben Rechten wie die [Reihenfolge der Eigenschaften](/databases#eintraege) und gilt für alle Einträge der Datenbank, in der Seitenleiste, im Dialog, als ganze Seite und auf dem Handy:

- **Anlegen:** Öffne im Eintrag **⋯ → Darstellung und Layout**; unter den Eigenschaften legt **+ Abschnitt** einen neuen an. Solange die Einstellungen offen sind, kannst du ihn neben seiner Überschrift umbenennen, nach oben oder unten verschieben oder löschen.
- **Eigenschaften einordnen:** am Griff (`⋮⋮`) auf die Überschrift oder in den Abschnitt ziehen, den Griff antippen bzw. anklicken und **In Abschnitt verschieben** wählen, oder mit ++⌥ ↑/↓++ auf dem Griff über den Rand eines Abschnitts hinweg verschieben.
- Eigenschaften in keinem Abschnitt stehen wie bisher oben, ohne Überschrift – solange niemand einen Abschnitt anlegt, sieht alles aus wie vorher.
- **Auf- und zuklappen** kann jeder einen Abschnitt für sich, über seine Überschrift; dein Gerät merkt es sich pro Datenbank.
- **Löschen** verliert nichts: die Eigenschaften des Abschnitts kommen wieder nach oben.
- Ausgeblendete Eigenschaften bleiben ausgeblendet; ein Abschnitt ohne sichtbare Eigenschaft ist nur für die zu sehen, die das Layout ändern dürfen.
- Formulare, Tabellen und die anderen Ansichten sowie die Daten der Einträge in der API bleiben, wie sie sind. Duplikate, Vorlagen, Versionen und der Export der Datenbank nehmen die Abschnitte mit.

## Aliasse

Der Eigenschaftstyp **Aliasse (andere Namen)** hält weitere Namen eines Eintrags, etwa „PAC“ und „Pompe à chaleur“ für den Eintrag „Chauffage“. Eine Datenbank hat höchstens eine solche Eigenschaft. Im Eintrag trägst du die Namen durch Kommas getrennt ein; es zählen bis zu 10 Aliasse mit je bis zu 100 Zeichen, Leerzeichen am Rand und doppelte Namen (Groß- und Kleinschreibung egal) fallen weg.

Aliasse wirken wie der Titel:

- **@-Erwähnungen** und die [Schnellsuche](/search-and-notifications#schnellsuche) finden den Eintrag auch über einen Alias und zeigen dann den echten Titel mit dem Alias in Grau: „Chauffage · PAC“. Aliasse zählen in der Suche so viel wie der Titel.
- **Nicht verlinkte Erwähnungen** suchen auch nach jedem Alias – als ganzes Wort, ab zwei Zeichen, ohne Rücksicht auf Groß- und Kleinschreibung. **Verlinken** lässt den Text, wie er dasteht: Aus „PAC“ wird ein Link auf „Chauffage“ mit der Beschriftung „PAC“.
- Der **Markdown-Export** schreibt sie als `aliases:` ins Frontmatter, der Markdown-Import liest `aliases:` und `alias:` zurück ([Frontmatter](/import-export-versions#frontmatter-eintraege-als-markdown-dateien)).

Filter („enthält“, „ist“), Sortierung, Formeln (als Liste wie Mehrfachauswahl), CSV und die übrigen Exporte behandeln Aliasse wie eine Liste von Texten. Ein Alias darf bei mehreren Einträgen vorkommen; dann erscheinen beide. Aliasse findet nur, wer den Eintrag ohnehin lesen darf.

Seiten haben ihre Aliasse unter **… → Aliasse …** – siehe [Seiten und Bereiche](/page-tags#aliasse).

## Sichtbarkeit von Eigenschaften

Einzelne Eigenschaften wie „Gehalt“ oder „Interne Notiz“ lassen sich auf bestimmte Personen beschränken. Im Eigenschaftsdialog legt der Abschnitt **Sichtbarkeit** fest, wer die Eigenschaft **sieht** und wer sie **bearbeitet**:

| Auswahl | Sehen | Bearbeiten |
| --- | --- | --- |
| **Alle mit Zugriff** (Standard beim Sehen) | Alle, die die Datenbank lesen dürfen | – |
| **Bearbeiter und Besitzer** (Standard beim Bearbeiten) | Rollen Bearbeiten und Eigentümer | Rollen Bearbeiten und Eigentümer |
| **Nur Besitzer** | Eigentümer der Datenbank | Eigentümer der Datenbank |
| **Ausgewählte Gruppen** | Mitglieder dieser [Gruppen](/workspaces-and-permissions#gruppen) | Mitglieder dieser Gruppen mit Bearbeitungsrecht |

- Nur **Eigentümer der Datenbank** ändern die Sichtbarkeit; sie sehen und bearbeiten selbst immer alles.
- Eingeschränkte Eigenschaften tragen im Spaltenkopf ein **Schloss**. Wer eine Eigenschaft nicht sehen darf, bekommt die Spalte gar nicht; Zellen, die jemand nur sehen darf, sind schreibgeschützt und nennen beim Überfahren, wer sie bearbeiten darf („Nur für … bearbeitbar“).
- Die Regeln engen Seiten- und Eintragsrechte nur ein: Wer die Datenbank nur ansehen darf, bearbeitet auch eine Eigenschaft für „ausgewählte Gruppen“ nicht.
- Die **Titeleigenschaft** (die erste) sehen immer alle mit Zugriff.
- Der Server setzt die Regeln überall durch: in der Datenbank selbst, in verknüpften Ansichten, Dashboards, Whiteboard-Karten, Exporten (Markdown, CSV, JSON, Word, EPUB, Druck), Versionen, über die API und den [MCP-Server](/mcp), für die [KI](/ai) und in Kalender-Abos. Änderungen an Eigenschaften, die jemand nicht bearbeiten darf – im Eintrag, per Mehrfachbearbeitung, Import, API, KI oder CalDAV –, lehnt er mit einer Meldung ab.
- **Öffentlich** sind eingeschränkte Eigenschaften nie: Veröffentlichungen, Links mit eigenen Berechtigungen, Formulare, das Kundenportal und Webhooks lassen sie weg, auch wenn ein Link Bearbeiten erlaubt.
- Die **Volltextsuche** und die semantische Suche der KI nehmen eingeschränkte Eigenschaften nicht auf, für niemanden.
- **Formeln, Rollups, KI-Eigenschaften, Fortschritt und Zeit**, die eine verborgene Eigenschaft lesen, gelten für diese Person ebenfalls als verborgen – ihr Ergebnis würde den Wert sonst verraten. Eine Formel mit berechnetem `prop()`-Namen hängt von allen Eigenschaften ab. Ein Rollup ist verborgen, wenn die Person die Eigenschaft in der Zieldatenbank nicht sehen darf.
- Wer eine Eigenschaft nicht sieht, kann sie beim Ändern des Schemas weder verlieren noch löschen. Versionen einer Datenbank mit eingeschränkten Eigenschaften stellen nur Eigentümer wieder her, und Einträge mit verborgenen Eigenschaften lassen sich nicht in eine Seite umwandeln oder in eine andere Datenbank verschieben (Kopieren lässt die verborgenen Werte weg).

Filter und Sortierungen einer Ansicht, die eine verborgene Eigenschaft nutzen, wirken für diese Person wie auf leere Werte; die Bedingung selbst (etwa der Vergleichswert) bleibt in der Ansicht gespeichert.

## Eigenschaften in Kalender-Terminen {since=0.13.0}

Was Termine in Kalender-Apps neben dem Titel zeigen – im [Abo, über CalDAV](/views#kalender-abonnieren) und im [Kalender-Sync](/views#mit-google-kalender-oder-outlook-synchronisieren) –, legst du unter **Ansicht konfigurieren → Termine in Kalender-Apps** einer Kalender- oder Timeline-Ansicht fest:

- **Im Termin-Titel**: Eigenschaften antippen, mit den Pfeilen oder per Ziehen ordnen und die Darstellung wählen: `[POST] Titel`, `#POST Titel` oder `Titel (POST)`. Mehrere Werte stehen zusammen (`[POST, Review]`), leere fallen weg.
- **In der Beschreibung**: eine Zeile je Eigenschaft (`Status: In Arbeit`), auf Wunsch der Text des Eintrags (gekürzt; der Kalender-Sync bringt ihn ohnehin), dann der Link.

Jede Person sieht nur Eigenschaften, die sie lesen darf. Benennst du einen Termin im Kalender um, bekommt der Eintrag nur den neuen Titel ohne den Zusatz; die Zeilen der Beschreibung landen nie im Dokument. Ändert sich eine Eigenschaft, wird der Termin aktualisiert.

{since=0.14.2} **Ort und Teilnehmer** gelten nur für den [Kalender-Sync](/views#mit-google-kalender-oder-outlook-synchronisieren) mit einem CalDAV-Kalender: Eine Text- oder URL-Eigenschaft wird zum Ort des Termins, in beide Richtungen. **Teilnehmer eintragen** ist aus, bis du es einschaltest; dann kommen die Adressen von E-Mail-, Personen- oder Relations-Eigenschaften als Teilnehmer in den Termin und dein Kalender-Konto als Organisator – **der Kalender-Server kann ihnen Einladungen schicken**. Personen zählen nur, wenn du die Adressen der Mitglieder sehen darfst; höchstens 100, ungültige fallen weg. Antworten ändern die Liste nicht; aus dem Termin fällt nur, wen du in Flowplan entfernst.

## Relationen

::: steps

1. **Eigenschaft hinzufügen → Relation** und die Zieldatenbank wählen.
2. Optional **in beide Richtungen**: Die Zieldatenbank erhält eine Gegen-Eigenschaft, Änderungen werden auf beiden Seiten gepflegt.
3. In der Zelle Einträge suchen und verknüpfen; mehrere Verknüpfungen lassen sich einzeln entfernen oder gemeinsam leeren.

:::

Die Liste der Zieldatenbanken ist nach Bereichen gruppiert. Gibt es denselben Titel in einem Bereich zweimal, steht die übergeordnete Seite dahinter (**Notizen · Bereiche**). Über Bereiche hinweg folgt der Bereich (**Notizen · Familie**). Andere Datenbankauswahlen sind genauso sortiert und beschriftet. {since=0.11.6}

{since=0.16.0} Fehlt der gesuchte Eintrag, tippe seinen Titel und wähle unten **„Beispiel-Stiftung“ in Kunden erstellen**, auch unter Teiltreffern (ohne Treffer genügt Enter). Er ist sofort verknüpft, mit Standardwerten und Standardvorlage der Zieldatenbank; dein Eintrag bleibt offen. Nicht in Formularen, offline oder ohne Recht, dort Einträge zu erstellen.

{since=0.17.0} **Filtern** unter der Suche grenzt die Liste nach Eigenschaften der Zieldatenbank ein, etwa **Status: Aktiv**, mit denselben Bedingungen wie die [Filter einer Ansicht](/databases#filtern-sortieren-gruppieren). Mehrere Bedingungen gelten zusammen. Schon verknüpfte Einträge, die nicht passen, stehen darunter. Der Filter gilt, bis du die Auswahl schließt; nicht in Formularen und offline.

{since=0.17.0} Soll die Auswahl schon gefiltert aufgehen, setze in den Einstellungen der Relation **Filter beim Auswählen**, etwa **Typ: Workshop** oder ein Datum in **Dieser Monat**. Beim Auswählen lässt er sich ändern oder entfernen. Bedingungen auf Eigenschaften, die jemand nicht sehen darf, wirken für diese Person nicht. Eine andere Zieldatenbank löscht den Filter.

Relationen erscheinen im Eintrag als Links. Die Datenbanksuche findet Einträge auch über die Namen verknüpfter Einträge, Relationsfilter bieten diese Namen direkt an.

In beide Richtungen ändert jedes Verknüpfen und Lösen auch den Eintrag auf der anderen Seite. Das geht deshalb nur, wenn du dort den verknüpften Eintrag und seine Gegen-Eigenschaft bearbeiten darfst – sonst lehnt Flowplan die Änderung ab. {since=0.11.5}

Verknüpfte Einträge zeigen ihr Symbol, in der Zelle wie in der Auswahl. Ein Klick darauf öffnet ihn als Fenster über der aktuellen Tabelle. **In Datenbank öffnen** wechselt in die Datenbank des Eintrags.

## Rollups

::: steps

1. Zuerst eine Relation anlegen.
2. **Eigenschaft hinzufügen → Rollup**, dann Relation und Eigenschaft der Zieldatenbank wählen.
3. Berechnung wählen – 22 stehen zur Verfügung, passend zum Typ: Originalwerte, eindeutige Werte, Anzahl, leer/gefüllt (auch als Anteil), Summe, Mittelwert, Median, Minimum, Maximum, Spannweite, abgehakt/nicht abgehakt, frühestes und spätestes Datum, Zeitraum.

:::

Frühestes und spätestes Datum über **Erstellt am** oder **Bearbeitet am** ergeben einen Zeitpunkt in UTC, angezeigt in deiner Zeitzone. Zahlen-Rollups erscheinen als Zahl, Fortschrittsbalken, Fortschrittsring oder Bewertung, mit einstellbarem Zielwert. Werte aus Datenbanken, die jemand nicht lesen darf, werden für diese Person nicht geladen.

## KI-Eigenschaften

Ist die [KI](/ai) eingeschaltet, kann eine Eigenschaft ihren Wert aus einem Auftrag an die KI beziehen – etwa eine Zusammenfassung oder eine Kategorie aus anderen Eigenschaften. Alles dazu unter [KI in Datenbanken](/ai-actions#ki-in-datenbanken).

## Formeln

Im Eigenschaftsdialog den Typ **Formel** wählen. Der Editor bietet 58 Funktionen mit Suche und Beispielen, Vorschläge beim Tippen und eine Live-Vorschau an einem Eintrag.

```
round(prop("Aufwand") * prop("Stundensatz"), 2)
```

```
if(prop("Erledigt"), "✓", concat(format(dateBetween(prop("Fällig"), today(), "days")), " Tage"))
```

- Bezüge mit `prop("Name")` bleiben beim Umbenennen der Eigenschaft gültig.
- Syntaxfehler zeigen ihre Position und verhindern das Speichern.
- Zahlenergebnisse gehen in Filtern, Sortierungen, Diagrammen und Spaltenberechnungen.
- Datumsfunktionen rechnen ohne Angabe einer Zone in UTC; `now()` und `today()` aktualisieren sich minütlich.
- Ist ein Datum leer, liefern Datumsfunktionen ein leeres Ergebnis statt `#ERROR`. In Zahlenvergleichen zählt es als 0: `dateBetween(prop("Fällig"), today()) < 3` trifft auch Einträge ohne Datum, wenn nicht `!empty(prop("Fällig")) &&` davor steht.
- Datumswerte lassen sich direkt vergleichen, und `and`, `or`, `not` gehen auch als Wörter: `prop("Fällig") < today() and not prop("Erledigt")`. Tage beginnen um Mitternacht UTC; ein leeres Datum passt nie. {since=0.17.0}
- **Erstellt am** und **Bearbeitet am** lesen Formeln als Zeitpunkt in UTC (etwa `2026-11-05T17:39:02Z`), z. B. `formatDate(prop("Erstellt am"), "DD.MM.", "Europe/Berlin")`.
- Formeln führen kein JavaScript aus; Länge und Ergebnis sind begrenzt.

Liefert eine Formel eine Adresse, etwa `concat("https://shop.example/", prop("Vorname"), ".pdf")`, wähle als **Format** **Link**: Ein Klick öffnet sie in einem neuen Tab, auch auf Karten. {since=0.14.1}

**Als Symbol** (Eigenschaftsdialog) zeigt URL-Eigenschaften und Link-Formeln als kleines Symbol nach Dateiendung, die Adresse im Tooltip; Exporte und API behalten sie. {since=0.14.2}

### Funktionsgruppen

| Gruppe | Beispiele |
| --- | --- |
| Logik | `if`, `ifs`, `coalesce`, `and`, `or`, `not`, `empty` |
| Zahlen | `sum`, `average`, `min`, `max`, `round`, `ceil`, `floor`, `abs`, `mod`, `pow`, `sqrt` |
| Text | `concat`, `length`, `contains`, `replace`, `replaceAll`, `trim`, `slice`, `lower`, `upper`, `format`, `toNumber` |
| Datum | `now`, `today`, `parseDate`, `formatDate`, `dateAdd`, `dateSubtract`, `dateBetween`, `year`, `month`, `day`, `hour`, `timestamp` |
| Listen | `list`, `count`, `at`, `first`, `last`, `join`, `split`, `unique`, `sort`, `reverse` |

Alle zeigt der Formeleditor.
