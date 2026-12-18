---
keywords: Datenbank, Tabelle, Einträge, Notion-Datenbank, Airtable, wiederkehrend, Erinnerung
---

# Datenbanken

Eine Datenbank ist eine Sammlung von Einträgen mit Eigenschaften. Dieselben Einträge lassen sich als Tabelle, Board, Kalender, Timeline, Galerie, Liste, Feed, Diagramm oder Formular zeigen.

![Eine Roadmap-Datenbank als Board mit den Spalten Backlog, Planned, In progress und Done](/screenshots/database-light.webp "Eine Datenbank in der Board-Ansicht, gruppiert nach Status.")

**Mehr zum Thema:** [Eigenschaften von Datenbanken](/database-properties)

## Datenbank anlegen

**Neue Seite → Datenbank** zeigt gleich darunter die **Art** als eine Zeile zum Wählen, darunter die Eigenschaften der gewählten:

| Art | Eigenschaften | Erste Ansicht |
| --- | --- | --- |
| **Aufgaben** | Aufgabe, Status, Priorität, Fällig am, Verantwortlich, Tags | Tabelle „Alle Aufgaben“, dazu Board, Kalender, Timeline … |
| **Dokumente** | Titel, Tags, Erstellt, Bearbeitet | Liste „Alle Dokumente“ (zuletzt bearbeitet oben), Galerie, Tabelle; Einträge öffnen als ganze Seite, leere Eigenschaften sind ausgeblendet |
| **Kontakte** | Name, Vorname, Nachname, Firma, Position, E-Mail, Telefon, Mobil, Straße, PLZ, Ort, Land, Geburtstag, Tags | Liste „Alle Kontakte“ (nach Nachname), Tabelle, Kalender „Geburtstage“, Galerie; Einträge öffnen als Profilseite mit Kontaktkarte – siehe [Kontakte](/contacts) |
| **Leer** | nur ein Titel | Tabelle |

Darunter stehen **Deine Vorlagen**: gespeicherte Datenbank-Vorlagen, etwa eine eigene „Notizen (PARA)“-Datenbank mit Relationen und Ansichten. Die letzte Wahl merkt sich das Gerät. Alternativ eine [Vorlage](/templates) verwenden, etwa „Aufgaben“ oder „Projekte“, oder mit einer CSV- oder Excel-Datei beginnen (siehe [Dateien als eigene Seiten hochladen](/media-and-files#dateien-als-eigene-seiten-hochladen) und [Import, Export und Versionen](/import-export-versions)).

## Einträge

- **Neu** unten in der Tabelle oder oben rechts legt einen Eintrag an und öffnet ihn mit markiertem Titel – einfach lostippen, <kbd>Enter</kbd> speichert. Der Eintrag öffnet sofort, noch während der Server ihn anlegt; was du gleich eintippst, wird gespeichert, sobald er da ist. {since=0.12.1}
- **Bearbeiten:** In der Tabelle speichert <kbd>Enter</kbd> auch Zahlen; ein Doppelklick auf eine Mehrfachauswahl öffnet sie nur, ohne eine Option anzuhaken. <kbd>Esc</kbd> schließt einen geöffneten Eintrag – was du in Titel oder Eigenschaften getippt hast, bleibt gespeichert.
- **Datum in der Tabelle:** Ein Klick auf die Zelle öffnet das Datum in einem Feld daneben – mit **+ Uhrzeit**, **Datum entfernen** und der Zeitzone, auch in schmalen Spalten. <kbd>Enter</kbd> speichert und schließt, <kbd>Esc</kbd> schließt ohne zu speichern, <kbd>Tab</kbd> speichert und geht weiter; ein Klick daneben speichert ebenfalls. {since=0.12.1}
- **Öffnen** {since=0.15.1}: die Schaltfläche am Ende der Titelzelle in der Tabelle (ein Klick auf den Titeltext bearbeitet ihn) öffnet den Eintrag: oben der Titel zum direkten Bearbeiten, darunter die Eigenschaften, dann ein vollständiges Dokument wie jede Seite – samt Kommentaren, Versionsverlauf und gemeinsamer Bearbeitung.
- **Inhaltshinweis** {since=0.14.3}: Einträge mit Inhalt zeigen in der Tabelle ein Zeichen neben dem Titel, im Tooltip den Textanfang (pro Ansicht: **Inhaltshinweis anzeigen**).
- **Einträge öffnen als** (**⋯ → Darstellung und Layout**, für alle Einträge; eine Ansicht kann unter **Ansicht konfigurieren** abweichen): **Seitenleiste** rechts neben der Ansicht, **Mittig** als Dialog (die Voreinstellung) oder **Ganze Seite** – dann füllt der Eintrag den Inhaltsbereich wie jede Seite, ohne Datenbank dahinter.
- **Position der Eigenschaften** {since=0.14.2}: **Rechts neben dem Text** zeigt sie in einer mitlaufenden, einklappbaren Spalte neben dem Dokument, auch geteilt; schmale Fenster, Handy, Seitenleiste und Druck zeigen sie darüber.
- **Seitenleiste daneben** {since=0.11.0}: In einer Timeline legt sie sich neben die Ansicht, die schmaler wird und anklickbar bleibt; <kbd>↑</kbd>/<kbd>↓</kbd> blättern, <kbd>Esc</kbd> schließt, die Breite ziehst du am linken Rand. Tabellen, Boards und Listen öffnen ihn daneben, außer **Ansicht konfigurieren → Seitenleiste** steht auf **Darüber** {since=0.15.1}. Unter 1000 Pixel Breite öffnet sich der Eintrag als Seite.
- **Reihenfolge der Eigenschaften** {since=0.9.8}: Wer die Struktur der Datenbank ändern darf, sortiert die Eigenschaften im geöffneten Eintrag um – am Griff (`⋮⋮`) ziehen, oder den Griff antippen bzw. anklicken für **An den Anfang**, **Nach oben**, **Nach unten** und **Ans Ende** (mit der Tastatur auch ++⌥ ↑/↓++ auf dem Griff). Sie gilt für alle Einträge, auch geteilt, gedruckt und exportiert; Ansichten behalten ihre Spaltenreihenfolge.
- **Kopfzeile des Eintrags** {since=0.15.1}: links **Als Seite öffnen** (mit ++⌘/Strg++-Klick oder mittlerer Maustaste in einem neuen Tab), **Ansichtsmodus wechseln** und die Pfeile zum vorherigen/nächsten Eintrag ({since=0.15.0} ++⌥ ↑/↓++ oder <kbd>K</kbd>/<kbd>J</kbd>, in der Reihenfolge der Ansicht; **Zurück zu …** führt dorthin, wo du ihn geöffnet hast). **Ansichtsmodus wechseln** zeigt **Seitenvorschau**, **Mittige Vorschau**, **Ganze Seite** oder **In neuem Tab öffnen** nur für diesen Eintrag; **Als Ansichtsstandard festlegen** speichert den Modus für die Ansicht. Rechts: **Teilen** nur dieses Eintrags ([Einzelne Einträge teilen](/sharing#einzelne-eintraege-teilen)), **Link kopieren**, der Stern für die Favoriten und **⋯**. In der Seitenvorschau schließt **»**. **Symbol** (Emoji, Symbolbibliothek in zehn Farben {since=0.12.4} oder Bild) und **Cover** erscheinen beim Zeigen auf den Titel.
- **⋯-Menü** {since=0.15.1}: **Link kopieren**, **Eintrag duplizieren**, **Lesemodus** (++⌘ ⌥ E++, öffnet den Text nur zum Lesen; das Gerät merkt es sich pro Eintrag; als ganze Seite steht **Volle Breite** in der Kopfzeile), die Rechte des Eintrags, **Darstellung und Layout** (ein Feld neben dem Menü mit den Einstellungen für alle Einträge), **Exportieren**, QR-Code, **Eintrag löschen** und wann er zuletzt bearbeitet wurde.
- **+ Eigenschaft hinzufügen** {since=0.15.1} unter den Eigenschaften (für alle, die die Struktur ändern dürfen) öffnet ein Feld mit Namen und Typen; der gewählte Typ legt die Eigenschaft für alle Einträge an, ihr Wert bekommt den Fokus.
- Ein geöffneter Eintrag hat seine eigene Adresse (`/#page=<Datenbank>&row=<Eintrag>`, als ganze Seite mit `&full=1`). Sie lässt sich teilen, speichern oder per `@` verlinken; Zurück und Vorwärts im Browser funktionieren. Unter den Eigenschaften zeigt **Verknüpft von**, welche Einträge per Relation und welche Seiten und Einträge per Link im Text auf ihn verweisen.
- **Datensatzvorlagen** geben neuen Einträgen Eigenschaften und Inhalt vor. Eine Vorlage kann Standard für neue Einträge sein.
- Mehrere Einträge auswählen (Kästchen links) und gemeinsam bearbeiten, duplizieren oder löschen – bis zu 500 auf einmal; der Versionsverlauf hält den Stand davor. {since=0.15.1} Das Kästchen im Tabellenkopf wählt nur die [Seite](/views#tabelle) oder Geladenes; **Alle 501 auswählen** nimmt den Rest dazu.
- Gelöschte Einträge liegen im Papierkorb der Datenbank und lassen sich zurückholen – mit Versionen, Kommentaren und Reaktionen (eine beidseitige Verknüpfung zu einem inzwischen gelöschten Eintrag fällt weg). Schneller gleich nach dem Löschen: **Rückgängig** im Hinweis unten (oder ++⌘ Z++) – auch für eine gemeinsame Bearbeitung, einen in eine andere Spalte gezogenen Eintrag, ein entferntes Datum und eine gelöschte Eigenschaft.
- **Aktivität** {since=0.14.3}: Über den Kommentaren wählst du **Kommentare**, **Aktivität** oder **Alles**. Die Aktivität zeigt nach Tagen, wer welche Eigenschaft wann geändert hat (alt → neu), dazu Anlegen, Duplizieren, Verschieben, Import, Löschen und Wiederherstellen – nur Eigenschaften, die du lesen darfst, so lange wie die Versionen.

{{screenshot:record-dialog-desktop}}

### Unterseiten eines Eintrags

Ein Eintrag kann eigene Seiten enthalten – etwa Gesprächsnotizen, eine Spezifikation und Flussdiagramme unter einer Anforderung:

- **Unterseite hinzufügen** unter dem Dokument des Eintrags (im Dialog und als ganze Seite) legt eine Seite unter dem Eintrag an und öffnet sie. Darüber stehen seine **Unterseiten**.
- **⋯ → Darstellung und Layout → Position der Unterseiten** {since=0.11.4}: **Über dem Inhalt** zeigt sie direkt unter den Eigenschaften, vor dem Dokument – überall, auch geteilt; ohne Unterseiten steht dort nur **Unterseite hinzufügen**.
- Vorhandene Seiten kommen per **Seitenaktionen → Verschieben** dorthin (Datenbank als übergeordnete Seite, dann **Unter Eintrag** wählen) oder per Drag and Drop auf die Unterseiten des Eintrags oder auf den Eintrag in der Seitenleiste. Mehrere ausgewählte Seiten lassen sich auf einen Eintrag verschieben, der schon Unterseiten hat.
- In der **Seitenleiste** erscheinen unter der aufgeklappten Datenbank die Einträge, die Unterseiten haben, mit ihren Unterseiten; die übrigen Einträge bleiben in der Datenbank. Der Pfad in der Kopfzeile zeigt Datenbank → Eintrag → Unterseite.
- Unterseiten folgen den **Rechten des Eintrags**: Wer einen privaten Eintrag nicht sieht, sieht auch seine Unterseiten nicht; ein schreibgeschützter Eintrag macht sie für Bearbeitende schreibgeschützt. Anlegen und Hineinverschieben braucht Bearbeitungsrechte am Eintrag.
- **Löschen** des Eintrags verschiebt seine Unterseiten mit in den Papierkorb; **Wiederherstellen** holt sie zurück, endgültiges Löschen entfernt sie. **Verschieben nach …** in eine andere Datenbank nimmt sie mit; **In Seite umwandeln** macht sie zu Unterseiten der neuen Seite. **Duplizieren** und **Kopieren nach …** kopieren nur den Eintrag selbst; eine Kopie der ganzen Datenbank enthält die Unterseiten.
- Ersatzseiten aus einer früheren Notion-Übernahme: ihre Unterseiten unter den Eintrag verschieben, dann die Seite löschen.

### Seite in eine Datenbank verschieben

**Seitenaktionen → In Datenbank verschieben …** macht aus einer Seite einen Eintrag einer Datenbank, in die du schreiben darfst; ziehst du die Seite auf eine Datenbank (Ansicht oder Seitenleiste), ist sie gleich gewählt {since=0.13.2}. Der Dialog nennt vorher, was sich ändert.

- **Dokumente:** Titel, Symbol, Cover und Inhalt werden die des Eintrags; Dateien und Bilder bleiben dieselben (sie gehören dann zur Datenbank).
- **Dateiseiten** (eine als Seite hochgeladene Datei) {since=0.13.2}: Die Datei (dieselbe, keine Kopie) kommt in eine Eigenschaft **Dateien** – bei mehreren wählst du eine; gibt es keine, legt **Dateien-Eigenschaft anlegen** eine an, sofern du die Eigenschaften der Datenbank ändern darfst. {since=0.13.3} Was die Seite davon zeigte, bleibt auch oben im Dokument des Eintrags.
- **Whiteboards, Notizbücher, Journale, Dashboards und Workflows** {since=0.13.2} bleiben Seiten: Ein neuer Eintrag mit demselben Titel und Symbol bekommt sie als [Unterseiten](#unterseiten-eines-eintrags), im Bereich der Datenbank. Eine Datenbank lässt sich nicht in eine Datenbank verschieben.
- Die Tags der Seite kommen in die (erste) Mehrfachauswahl der Datenbank mit den [Tags des Arbeitsbereichs](/database-properties#mehrfachauswahl-mit-den-tags-des-arbeitsbereichs), sofern du sie ändern darfst. Kommentare, Textkommentare, Aufgaben, Versionen und Favoriten ziehen mit; Links auf die Seite zeigen danach auf den Eintrag.
- Unterseiten werden [Unterseiten des Eintrags](#unterseiten-eines-eintrags); liegt die Datenbank in einem anderen Bereich, rücken sie eine Ebene nach oben und behalten die Rechte der Seite für Personen.
- Freigaben nur dieser Seite (Rechte für Personen, Freigabelinks, Veröffentlichung) enden; der Eintrag folgt den Rechten der Datenbank und bekommt ihre Standardvorlage. Dokumente und Dateiseiten kommen in den Papierkorb.

**Eigenschaften** {since=0.14.3}: Werte der Seite – auch die Liste von **In Seite umwandeln** – gehen in gleichnamige Eigenschaften, die du ändern darfst, wo der Typ passt, samt neuen Auswahloptionen; der Rest bleibt als **Weitere Eigenschaften** oben. Der Dialog zeigt beides. Zurück in derselben Datenbank stimmen die Werte genau.

**Mehrere Seiten auf einmal** {since=0.13.3}: Ausgewählte Seiten (gezogen oder **Als Einträge** verschoben) fasst ein Dialog zusammen; Seiten, die nicht gehen (ohne Bearbeitungsrecht, gesperrt, verschlüsselt, Datenbanken, Dateiseiten ohne Dateien-Eigenschaft), werden mit Grund übersprungen.

### Dateien auf eine Datenbank ziehen {since=0.13.2}

Zieh Dateien auf die freie Fläche einer Datenbankansicht – oder wähle **Importieren → Dateien (je ein Eintrag)**, auch auf dem Smartphone {since=0.13.3}. Jede Datei wird ein Eintrag mit dem Dateinamen als Titel, der Datei in der Dateien-Eigenschaft und der Standardvorlage; gibt es mehrere Dateien-Eigenschaften oder keine, fragt Flowplan vorher. {since=0.13.4} Bilder, PDFs und Videos zeigt auch das Dokument des Eintrags. **Rückgängig** entfernt sie wieder. Ordner werden abgelehnt, Pakete (Pages-Dokumente) gezippt. Du brauchst das Recht, Einträge anzulegen.

### Eintrag in eine Seite umwandeln

**In Seite umwandeln …** (im Menü **…** des Eintrags oder per Rechtsklick) nimmt einen Eintrag aus seiner Datenbank und macht ihn zu einer eigenständigen Dokumentseite. Dafür brauchst du Bearbeitungsrechte am Eintrag und Schreibrechte am Zielort:

- Titel, Symbol und Cover ziehen mit, das Dokument des Eintrags wird ihr Inhalt; Dateien und Bilder bleiben dieselben (sie gehören dann zur Seite).
- Die Eigenschaften bleiben als Liste „Eigenschaft: Wert“ oben auf der Seite (auch im Markdown-Export); der Dialog kann sie weglassen.
- Die Tags aus Mehrfachauswahlen mit den [Tags des Arbeitsbereichs](/database-properties#mehrfachauswahl-mit-den-tags-des-arbeitsbereichs) werden zu Tags der Seite.
- Kommentare, Textkommentare, Aufgaben und Versionen ziehen mit; Eintrags-Favoriten werden Seiten-Favoriten.
- Links, @-Links und Rückverweise auf den Eintrag führen zur Seite.
- Die Seite landet bei der Datenbank oder anderswo und folgt den Rechten dieses Orts. Eigene Rechte des Eintrags und Relationen anderer Einträge auf ihn enden – der Dialog nennt sie vorher.
- Der Eintrag kommt in den Papierkorb der Datenbank (wiederherstellbar).

Um einen Eintrag anderswo zu zeigen, etwa auf einem Whiteboard ([Seite verknüpfen](/whiteboards#bilder-symbole-und-eintraege)), verknüpfe oder erwähne ihn stattdessen. {since=0.14.3}

### Einträge kopieren und verschieben

Ein **Rechtsklick** auf einen Eintrag – in Tabelle, Board, Liste, Galerie, Kalender oder Zeitleiste – öffnet sein Menü: **Öffnen**, **Duplizieren**, **Kopieren nach …**, **Verschieben nach …**, **In Seite umwandeln …** und **Löschen**. Bei mehreren ausgewählten gilt es für alle; die Leiste der Auswahl hat auch **Verschieben / kopieren nach …**.

**Einträge kopieren:** Wähle Einträge in der Tabelle aus und dann **Kopieren** in der Leiste der Auswahl (oder ++⌘/Strg C++, solange kein Text markiert ist). Sie kommen mit den sichtbaren Spalten als Kopfzeile und den Werten, wie die Tabelle sie zeigt, in die Zwischenablage: in Excel, Numbers oder Google Sheets eine Zelle je Wert, in einem Dokument eine Tabelle.

Im Dialog wählst du die Ziel-Datenbank desselben Arbeitsbereichs:

- **Kopieren** legt neue Einträge an – mit Eigenschaften, Inhalt, Symbol und Cover. Dateien und Bilder der Quell-Datenbank, die du sehen darfst und die nicht im Papierkorb liegen, werden mitkopiert; ein Verweis auf eine andere Datei bleibt ein Verweis und behält deren Berechtigungen.
- **Verschieben** nimmt den Eintrag selbst mit: Inhalt, Kommentare, Versionsverlauf, erfasste Zeiten und Git-Verknüpfungen bleiben erhalten. In der neuen Datenbank bekommt er die nächste Nummer (Ticket-ID).
- Eigenschaften werden **nach Namen** zugeordnet, der Titel immer zum Titel. Passende Typen werden umgewandelt (Text ↔ E-Mail, Auswahl ↔ Mehrfachauswahl, Zahl → Text …); fehlende Auswahloptionen kommen im Ziel dazu. **Fehlende Eigenschaften im Ziel anlegen** erstellt Eigenschaften, die das Ziel noch nicht hat.
- Berechnete Werte (Formeln, Rollups, Fortschritt, Erstellt/Geändert) entstehen im Ziel neu.

Schneller geht es per Ziehen: Einträge am Griff (mit der Maus auch an der Karte) **in eine Datenbank der Seitenleiste ziehen** verschiebt sie dorthin – die Zieldatenbank wird hervorgehoben –, mit gedrückter <kbd>Alt</kbd>-Taste beim Loslassen werden sie kopiert. Vorher sichert Flowplan einen Stand der Quelle.

## Große Datenbanken

Tabellen, Listen und Galerien zeigen zuerst 100 Einträge; beim Scrollen folgen die nächsten 100, Gruppen und Board-Spalten haben **Weitere anzeigen**. Suche, Filter, Sortierung und Spaltenberechnungen gelten trotzdem für alle Einträge; ab 10.000 siehe [große Datenbanken](/sizing#grosse-datenbanken). Lange Tabellen halten Anzahl, Berechnungen und Scrollleiste unten im Blick. {since=0.14.3}

**Kompakter Kopf** {since=0.14.2}: **Seitenaktionen → Darstellung → Kompakter Kopf** stellt den Titel klein neben die Ansichten, die Werkzeugleiste daneben, wo Platz ist. Cover, Symbol und Eigenschaften sind nur ausgeblendet. Gilt für alle, auch veröffentlicht; eingebettete Datenbanken bleiben unverändert.

## Filtern, sortieren, gruppieren

{{screenshot:database-filter-desktop}}

Jede Ansicht hat eigene Einstellungen:

- **Filter** mit UND/ODER-Gruppen, für Datumsfelder auch relative Zeiträume („diese Woche“, „letzte 30 Tage“), die sich täglich selbst aktualisieren. Bei Personen steht der Wert **Ich** für die Person, die die Ansicht ansieht – so zeigt „Meine Tickets“ jedem die eigenen. {since=0.14.3}
- **Datum und Zeitzone:** Bei **Erstellt am**, **Bearbeitet am** und Datumsfeldern mit Uhrzeit vergleichen Filter den Tag in der Zeitzone des Filters (voreingestellt die deines Browsers, im Filter änderbar). Datumswerte ohne Uhrzeit bleiben Kalendertage. Bedingungen in Automationen rechnen genauso.
- **Sortierung** nach mehreren Eigenschaften. Personen, **Erstellt von**, **Bearbeitet von** und Sprints sortieren nach dem Namen, Relationen nach dem Titel des verknüpften Eintrags – so, wie die Tabelle sie zeigt.
- **Gruppierung** nach fast jeder Eigenschaft (nicht Dateien oder Checklisten), bis zu fünf Ebenen in Tabellen und Listen; Boards zeigen die zweite als Zeilen (Swimlanes).
- **Suche** innerhalb der Datenbank, auch in den Texten der Einträge – in allen Spalten oder einer, siehe [In einer Datenbank suchen](/search-and-notifications#in-einer-datenbank-suchen). {since=0.15.0}
- **Spaltenberechnungen** unter Tabellenspalten: Summe, Durchschnitt, Median, Minimum, Maximum, Anteile, früheste und späteste Daten und mehr.

## Wiederkehrende Einträge

Datumsfelder lassen sich täglich, wöchentlich, monatlich oder jährlich wiederholen. Kalender und Timeline zeigen die Wiederholungen; es bleibt ein einziger Eintrag. Eine einzelne Wiederholung lässt sich bei Bedarf als eigener Eintrag lösen.

### Wiederkehrende Aufgaben

Für Aufgaben, die jedes Mal einzeln abgehakt werden („Monatsabschluss“), stellst du im Eintrag unter **Wiederkehrende Aufgabe** einen Rhythmus ein: alle N Tage, Wochen (auch an bestimmten Wochentagen), Monate oder Jahre. **Gerechnet ab** erscheint nur bei mehreren Datumseigenschaften und legt fest, von welchem Datum aus der nächste Eintrag weiterrechnet; darunter steht, wann er folgt. {since=0.9.8}

Sobald der Eintrag erledigt ist (Status oder Häkchen, siehe [Wann ist ein Eintrag erledigt?](/projects-and-tickets#wann-ist-ein-eintrag-erledigt)), legt Flowplan den nächsten Eintrag an: eine Kopie mit dem Status von vorher, das gewählte Datum auf dem nächsten Termin und alle anderen Datumsfelder um gleich viele Tage verschoben. Der Rhythmus wandert zum neuen Eintrag; den alten erneut zu erledigen, legt keinen weiteren an.

- Monatsenden werden gekappt, der Tag bleibt erhalten: 31. Januar → 28. Februar → 31. März.
- Der 29. Februar wird in Nicht-Schaltjahren zum 28. und in Schaltjahren wieder zum 29.

Neue Einträge zu festen Zeiten – unabhängig davon, ob der letzte erledigt ist – legen [geplante Automationen](/projects-and-tickets#geplante-automationen) an.

## Datums-Erinnerungen

Im Eintrag kann jede Person für jedes gefüllte Datumsfeld eine persönliche Erinnerung setzen – bei Uhrzeiten zum Termin oder 5 Minuten bis 1 Woche vorher, bei ganztägigen Daten am Tag oder 1, 2 bzw. 7 Tage vorher um 09:00. Erinnerungen kommen in den Posteingang und als Push-Nachricht; der Eintrag bleibt unverändert.

## Rechte pro Eintrag

Über das Rechte-Symbol oben im Eintrag lässt sich ein Eintrag über die Rechte der Datenbank hinaus einschränken:

- **Rechte wie Datenbank**: Standard.
- **Schreibgeschützter Eintrag**: nur die Verwaltenden (Seiteneigentümer und die Person, die den Eintrag angelegt hat) und ausdrücklich Freigegebene ändern ihn.
- **Privater Eintrag**: nur Verwaltende und Freigegebene sehen ihn – samt seinen Kommentaren, Aufgaben und Dateien (in Dateiliste, Suche, Mediathek, Kopien, Vorlagen und Sicherungen).

Freigaben an Personen oder Gruppen gehen nie über die Rolle an der Datenbankseite hinaus.

## Automationen und Workflows

Wiederkehrende Handgriffe einer Datenbank – Datum setzen, benachrichtigen, Vorlage anwenden – erledigen [Automationen](/projects-and-tickets#automationen) unter **… → Automationen**. Für längere Abläufe mit Verzweigungen, Warten, Freigaben, KI, E-Mails oder anderen Diensten gibt es [Workflows](/workflows); jede Regel lässt sich dorthin mit **Im Canvas öffnen** erweitern.
