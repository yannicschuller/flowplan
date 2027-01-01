---
keywords: Import, CSV, Markdown, Frontmatter, ZIP, Versionsverlauf, wiederherstellen
---

# Import, Inhaltsarchiv und Versionen

Inhalte kommen als Markdown, CSV oder Archiv herein und gehen als Markdown, PDF oder vollständiges Archiv wieder hinaus. Der Versionsverlauf holt frühere Stände zurück.

**Mehr zum Thema:** [Exportieren](/export) · [Drucken und PDF](/print-and-pdf)

## Importieren

{since=0.14.1} Alle Importe beginnen mit **Importieren** (**Einstellungen → Import & Export → Importieren …**, „Importieren“ in der Schnellsuche oder in **Erste Schritte**): ein Assistent in fünf Schritten – **Quelle** (zieh eine Datei hinein, Flowplan erkennt sie, gleich weiter zur Vorschau), **Datei** oder **Verbinden** (Notion, BookStack: Token eintragen, **Verbindung testen**), **Was & wohin** (was gefunden wurde, mit Hinweisen, und der **Zielbereich**), **Optionen** des jeweiligen Imports und **Import** mit Fortschritt, Ergebnis und **Öffnen**. Anki-Pakete und Slack-Exporte gehen in ihren eigenen Ablauf weiter.

{{screenshot:import-wizard-desktop}}

- **Markdown, Text oder HTML**: **Markdown-, Text- oder HTML-Dateien**. Überschriften, Listen, Aufgaben, Tabellen, Code und Formeln werden zu Blöcken; Mermaid-Code (auch aus HTML) wird zu einem Codeblock, der das Diagramm zeigt – der Code ist einen Klick entfernt ([Vorschau](/math-and-code#formeln-diagramme-und-code)). Das gilt für alle Importe und eingefügtes Markdown. Bildtitel und `Table:`-/`Listing:`-Zeilen werden zu [Beschriftungen](/formatting#beschriftungen), in HTML `<figure>`/`<figcaption>` und `<caption>`. Der AFFiNE-Import übernimmt Beschriftungen von Bildern und Codeblöcken.
- **Notion-, AppFlowy- oder Markdown-Export**: **Notion, AppFlowy oder Markdown-Export (ZIP)** nimmt ein ZIP mit Markdown- und CSV-Dateien an. Markdown wird zu Seiten, CSV zu Datenbanken, Tage eines Flowplan-Journals (`…/2026/10/2026-10-27.md` unter dem Journal) wieder zu Tagen dieses Journals, Excalidraw- und draw.io-Dateien zu [Whiteboards](/whiteboard-diagrams#excalidraw-und-draw-io-importieren), Ordner zu Unterseiten; verlinkte Bilder und Dateien werden hochgeladen, Eintragsseiten aus Notion den Einträgen zugeordnet. Ein [Markdown-Export aus Flowplan](/export) bringt Seitenbaum und Datenbanken zurück, nicht Kommentare und frühere Versionen. Relationen werden zu Text, Zahlenformate (Euro) fehlen, Whiteboards und Dashboards werden Dokumente. Bis 100 MB, standardmäßig 10.000 Seiten (`FLOWPLAN_IMPORT_MAX_DOCS`) und 100.000 Einträge je Tabelle; einzelne Dateien im ZIP dürfen so groß sein wie die größte Datei beim Hochladen (mindestens 10 MB), ZIPs darin – etwa die „Export-…-Part-1.zip“ großer Notion-Exporte – werden mit entpackt, solange alles zusammen in die Grenzen des Imports passt.
- **Jira oder Trello**: **Jira oder Trello** – siehe [Projekte, Tickets und Sprints](/projects-and-tickets#import-aus-jira-und-trello).
- {since=0.10.0} **Anki**: ein Stapel (`.apkg`) oder die Sammlung (`.colpkg`) wird zu Lernkarten-Datenbanken – siehe [Lernkarten importieren](/flashcards-import#aus-anki-importieren).
- **CSV**: in einer Datenbank **Importieren → CSV, Excel, Numbers oder Markdown** wählen und eine CSV-Datei nehmen; die Zeilen werden zu Einträgen. Eine aus Flowplan exportierte CSV kommt unverändert zurück: Text, der wie eine Formel aussieht (`=…`, `+…`, `@…`), bekommt beim Export einen schützenden Apostroph, den der Import wieder entfernt; Tags mit Komma (etwa „Nacht, Wochenende“) bleiben ein Tag, wenn es ihn unter den Optionen der Spalte gibt. Personen, verknüpfte Einträge, Dateien und Sprints verknüpft der Import über ihren eindeutigen Namen (Personen auch über die E-Mail-Adresse); heißen zwei Einträge „Meeting“, bleibt die Zelle leer. Spalten, die in der Datei fehlen, lässt der Import aus, statt sie zu leeren.
- {since=0.12.4} **Excel und Numbers**: in einer Datenbank **Importieren → CSV, Excel, Numbers oder Markdown** wählen und eine `.xlsx`- oder Apple-Numbers-Datei (`.numbers`) nehmen. Bei mehreren Blättern fragt Flowplan, welches. Weiter wie bei CSV; von Formeln zählt das gespeicherte Ergebnis. Bis 100.000 Zeilen und 200 Spalten aus Dateien bis 20 MB. Eine neue Datenbank daraus: **Als Datenbank** in der [Tabellenvorschau](/file-previews#tabellen) oder gleich beim [Hochladen über Neue Seite](/media-and-files#dateien-als-eigene-seiten-hochladen).
- {since=0.12.4} **Spalten zuordnen**: Passen nicht alle Spalten einer CSV- oder Excel-Datei zu den Eigenschaften der Datenbank, zeigt Flowplan vor dem Import jede Spalte mit ihrem Ziel: die Eigenschaft gleichen Namens (Groß- und Kleinschreibung und Leerzeichen zählen nicht), eine neue Eigenschaft mit dem Typ, den die Werte nahelegen (Zahl, Datum, Checkbox, URL, sonst Text), oder **Nicht übernehmen**. Jede Spalte kannst du auf eine andere Eigenschaft umstellen. Heißt keine Spalte wie der Titel, füllt die erste Spalte ohne passende Eigenschaft den Titel. Neue Eigenschaften legt nur an, wer die Eigenschaften der Datenbank ändern darf (nicht in einer eingebetteten Ansicht oder einem Dashboard). Passen alle Spalten, etwa bei einer aus Flowplan exportierten CSV, importiert Flowplan in eine leere Datenbank ohne Rückfrage; hat sie Einträge, kannst du sie auch [nach Schlüsselspalte aktualisieren](/sizing#grosse-importe-wiederholen). {since=0.15.0}
- {since=0.14.3} **Ticketnummern**: Eine Spalte kann in die [Ticketnummer](/projects-and-tickets#ticketnummern) der Datenbank (oder eine neue) gehen; Werte wie `PRJ-17` werden die Nummern der Einträge, mit Vorschau und den alten Werten in „Spalte (alt)“. Nummern, die ein Eintrag schon hat, gelten als doppelt.
- {since=0.14.3} **Inhalt der Einträge**: Eine Spalte kann in den **Inhalt des Eintrags** gehen („Inhalt“ von selbst); Markdown wird umgewandelt, sonst wird jede Zeile ein Absatz.
- {since=0.16.0} **Relationen über eine Eigenschaft**: Bei **Verknüpfen über** findet eine Relationsspalte ihre Einträge über eine andere Eigenschaft der verknüpften Datenbank statt über den Titel – verglichen wie bei einer Schlüsselspalte; bei E-Mail-Adressen zählt die Groß- und Kleinschreibung nicht. Werte ohne oder mit mehreren Treffern bleiben leer; die Vorschau nennt sie.
  - **Werte lesen:** Leere Zahlenzellen bleiben leer (nicht 0). Zahlen dürfen ein Dezimalkomma und Tausenderpunkte haben („1,5“, „1.234,56“), Checkboxen stehen auch als Ja/Nein, x oder ✓ da, Datumswerte auch als `05.11.2026`. {since=0.17.1} „1,234“ und „03/04/2026“ liest Flowplan nach der ganzen Spalte; ein unklares Datum bleibt Text. Einspaltige Dateien, kurze Zeilen und Kommas am Zeilenende gehen; nur ein kaputtes Anführungszeichen macht eine Datei unlesbar.
  - **Passt ein Wert nicht** zu einer Zahl-, Datums- oder Checkbox-Eigenschaft (etwa „2026-02-30“), nennt Flowplan vor dem Import Zeile (Kopfzeile = 1), Eigenschaft und Wert: **Ohne diese Werte importieren** lässt sie weg, **Abbrechen** ändert nichts. {since=0.17.1}
  - **Neue Optionen:** Werte, die eine Auswahl oder Mehrfachauswahl noch nicht als Option hat, legt der Import als neue Optionen an; bei anderer Groß- und Kleinschreibung nimmt er die vorhandene Option. Höchstens 100 neue Optionen je Import. Ein Hinweis nennt sie.
- {since=0.14.1} **Große Dateien**: CSV-, Excel- und Numbers-Dateien mit bis zu 100.000 Zeilen (CSV bis 50 MB, auch im ZIP) gehen in Schritten zu je 5.000, mit Fortschritt und **Abbrechen**. Scheitert ein Schritt, nennt die Meldung, was übernommen ist und welche Zeilen fehlen. Kein **Rückgängig**: Den Stand davor findest du im [Versionsverlauf](#versionsverlauf). {since=0.18.0} Ohne Verbindung versucht es der Import weiter. Brach er ab, importiere dieselbe Datei im selben Tab mit denselben Zuordnungen noch einmal: Nur der Rest kommt dazu.
- **Markdown mit Frontmatter in eine Datenbank** (etwa Notizen aus Obsidian): in der Datenbank **Importieren → CSV, Excel, Numbers oder Markdown** wählen und eine oder mehrere `.md`-Dateien oder ein ZIP nehmen – siehe unten.
- {since=0.13.3} **Dateien als Einträge**: in einer Datenbank macht **Importieren → Dateien (je ein Eintrag)** aus jeder gewählten Datei (PDF, Bild …) einen Eintrag – siehe [Dateien auf eine Datenbank ziehen](/databases#dateien-auf-eine-datenbank-ziehen).
- **Inhaltsarchiv** (siehe unten).

{since=0.17.1} Fotos und Videos verlieren ihren Aufnahmeort, wie beim [Hochladen](/media-and-files#bilder-dateien-und-einbettungen).

Je Konto laufen oder warten höchstens zwei Exporte und Importe gleichzeitig – auch über API-Tokens. Ein weiterer wird mit „Bei dir laufen schon mehrere Exporte oder Importe …“ abgelehnt (HTTP 429); starte ihn wieder, sobald einer fertig ist. {since=0.11.5}

### Frontmatter: Einträge als Markdown-Dateien

Notizen aus Obsidian, Logseq, Jekyll oder Hugo tragen ihre Eigenschaften als YAML-Frontmatter am Anfang der Datei:

```markdown
---
para: Resource
area: House
tags: [heating, maintenance]
created: 2026-03-14
---
# Heating – maintenance
…
```

**Import in eine Datenbank:** Jede Datei wird ein Eintrag. Der Titel kommt aus `title:`, sonst aus der ersten `#`-Überschrift oder dem Dateinamen; der übrige Text wird zum Dokument des Eintrags, verlinkte Bilder und Dateien aus dem ZIP werden hochgeladen und Links zwischen den importierten Dateien zu Links auf die neuen Einträge. Schlüssel werden Eigenschaften gleichen Namens zugeordnet (Groß- und Kleinschreibung egal):

- Auswahl und Mehrfachauswahl übernehmen die Werte und legen unbekannte als neue Optionen an (`tags:` landet so in **Tags**);
- Relationen finden den verknüpften Eintrag über seinen Titel (auch als `[[Titel]]`), Personen über Name oder E-Mail;
- Datumswerte werden als ISO-Datum gelesen, `true`/`false` als Checkbox, Zahlen als Zahl;
- `aliases:` (Liste oder ein Text, durch Kommas getrennt) und `alias:` füllen zusammen die Eigenschaft vom Typ [Aliasse](/properties-and-formulas#aliasse), wie auch immer sie heißt; fehlt sie, legt **Fehlende Eigenschaften erstellen** eine an. Hat die Datenbank keine Alias-Eigenschaft, aber eine Eigenschaft namens „aliases“, landen die Werte dort wie bisher;
- berechnete Eigenschaften (Formeln, Rollups, Zeitstempel) werden nicht überschrieben.

Beim Import von Einträgen (Markdown, CSV) in eine [Mehrfachauswahl mit den Tags des Arbeitsbereichs](/database-properties#mehrfachauswahl-mit-den-tags-des-arbeitsbereichs) bleiben die Werte Namen; fehlende Tags werden angelegt, wenn du Tags anlegen darfst (Mitglieder mit Bearbeitungsrecht) – sonst bleiben solche Werte weg.

Vor dem Import zeigt eine Vorschau, welche Eigenschaften passen und welche fehlen. **Fehlende Eigenschaften erstellen** erzeugt sie mit einem passenden Typ: Liste → Mehrfachauswahl, ISO-Datum → Datum, `true`/`false` → Checkbox, Zahl → Zahl, Adresse → URL, wenige wiederkehrende Werte → Auswahl, sonst Text. Bis 5.000 Dateien und 100 MB je Import.

**Export:** Im ZIP-Export beginnt jeder Eintrag unter `records/` mit `title:` und seinen Eigenschaften: Auswahl als Text, Mehrfachauswahl und Relationen (Titel der verknüpften Einträge) als Liste, Datum als ISO-Datum. Aliasse stehen unter dem Obsidian-Schlüssel `aliases:` als Liste, so dass sie einen Weg nach Obsidian und zurück überstehen. Berechnete Werte und die Kennung des Eintrags stehen unter `flowplan:` und werden beim Import übergangen. Wird ein so exportierter Eintrag wieder in dieselbe Datenbank importiert, bietet die Vorschau **aktualisieren statt neu erstellen** an: Der Eintrag mit derselben Kennung bekommt Eigenschaften und Text der Datei, der vorige Stand bleibt als Version erhalten. Ohne diese Wahl kommt er als neuer Eintrag hinzu.

**Seiten:** [Aliasse](/page-tags#aliasse), [Tags und Eigenschaften](/page-tags#tags-und-eigenschaften) einer Seite schreibt der Markdown-Export (einzeln, im Bereichs-Export, im geplanten Export und im Git-Export) als Frontmatter an den Anfang der Datei – so, wie Obsidian sie liest:

```markdown
---
tags:
  - Kunde
  - Angebot
Status: Gesendet
Budget: 12500
Fällig: 2026-12-01
Verantwortlich: Emil Beispiel
---
# Angebot Müller GmbH
```

Personen stehen mit ihrem Namen, Mehrfachauswahlen als Liste, Checkboxen als `true`/`false`; die automatischen Eigenschaften (Erstellt am …) fehlen. Seiten ohne Aliasse, Tags und Werte bleiben ohne Frontmatter.

Beim Import von Markdown-Dateien, Markdown-ZIPs und Obsidian-Tresoren unter **Einstellungen → Import & Export** wird `aliases:`/`alias:` zu den Aliassen der neuen Seite und `tags:` (oder `tag:`, als Liste oder „a, b“) zu ihren Tags; fehlende Tags werden angelegt. Weitere Schlüssel füllen die Eigenschaft gleichen Namens im Arbeitsbereich; unbekannte legen nur **Eigentümer** als neue an, mit dem Typ des Werts (`true` → Checkbox, Zahl, `2026-12-01` → Datum, Liste → Mehrfachauswahl, URL, E-Mail, sonst Text). Schlüssel von Veröffentlichungswerkzeugen (`cssclass`, `publish`, `permalink`, `layout`, `slug`, `draft` …) werden nie Eigenschaften. Ist das ganze Frontmatter übernommen, verschwindet es aus dem Text, sonst bleibt es stehen. Der Git-Export liest Aliasse, Tags und Werte geänderter Seiten aus dem Repository zurück.

**Wo exportieren:** In der Leiste einer Datenbank öffnet **Exportieren** ein Menü mit **CSV (aktuelle Ansicht)**, **Markdown mit Dateien (.zip)**, **Markdown (.md)** und **Als Word (.docx)**. Einen Eintrag exportiert das **…**-Menü in seinem Kopf: **Als Markdown exportieren (.md)** (mit Frontmatter), **Markdown mit Dateien (.zip)**, **Als Word (.docx)** (Eigenschaften als Tabelle, dann das Dokument) oder **Drucken / PDF** mit denselben [Druckoptionen](/print-and-pdf#drucken-und-pdf). **PDF (aktuelle Ansicht)** bzw. **PDF herunterladen** beim Eintrag erstellen eine [PDF-Datei auf dem Server](/print-and-pdf#pdf-datei-herunterladen) {since=0.15.0}.

**CSV (aktuelle Ansicht)** schreibt die sichtbaren Spalten der Ansicht in ihrer Reihenfolge (Kartenansichten immer mit dem Titel) und die Werte wie die Tabelle: Personen, verknüpfte Einträge, hochgeladene Dateien und Sprints mit Namen (Links bleiben Links, bei doppeltem Personennamen die E-Mail-Adresse); Zahlen, Datumswerte und Checkboxen wie gespeichert. Die CSV im Markdown-ZIP enthält alle Eigenschaften.

{since=0.14.3} **Inhalt der Einträge als Spalte** hängt eine Spalte „Inhalt“ an: der Text jedes Eintrags, den du sehen darfst, als Markdown (bis 32.000 Zeichen je Zelle).

**Aus Obsidian:** Links im Text werden als normale Markdown-Links gelesen. Wikilinks (`[[…]]`, `![[…]]`) vorher umwandeln – in Obsidian unter *Einstellungen → Dateien und Links* „[[Wikilinks]] verwenden“ ausschalten und relative Pfade wählen.

## Inhaltsarchiv

Unter **Einstellungen → Import & Export → Export → Arbeitsbereich als ZIP** lädst du ein ZIP deines Arbeitsbereichs herunter. Zurückholen – auch in eine andere Flowplan-Instanz – geht unter **Sicherungen → Flowplan-Archiv wiederherstellen**: Das Archiv wird als Kopie in neuen privaten Bereichen angelegt.

Die Sicherung der ganzen Instanz (mit Konten und Rechten) ist Sache der Administration: **Einstellungen → Instanz → Speicher & Sicherung**. Die Karte **Papierkorb & Aufbewahrung** führt zum Papierkorb und sagt, wie lange was aufbewahrt wird: gelöschte Seiten und Bereiche, bis jemand sie endgültig löscht, gelöschte Datenbank-Einträge 30 Tage; wie lange frühere Versionen bleiben, legt die Administration fest.

Enthalten: zugängliche Seiten samt Papierkorb, Datenbanken mit Ansichten und Einträgen, Dokumentinhalte, Relationen, Vorlagen, Kommentare, Versionen, Favoriten und Formularoptionen, dazu alle Dateien mit Prüfsummen. Außerdem die Einstellungen der Datenbanken (Erledigt-Regel, Workflow, Automationen, Sprints, Story Points – nie das Git-Token), Zeiteinträge, [Verlauf](/crm#verlauf-am-eintrag) der Einträge und Statusverlauf hinter Burndown-Diagrammen, die Einstellungen und Tracker der Journale samt Werten und Ort jedes Tages, Handschrift auf PDFs und deine [Startseite](/first-steps#startseite-anpassen) (nur, wenn die importierende Person noch keine hat).

Auch die Tags und Eigenschaften des Arbeitsbereichs (auch ungenutzte) und die Tags und Werte jeder Seite sind dabei. Beim Einspielen werden fehlende Tags angelegt, fehlende Eigenschaften nur, wenn du Eigentümer des Ziel-Arbeitsbereichs bist; vorhandene mit gleichem Namen werden weiterverwendet.

Ebenso gehören das [Erscheinungsbild](/workspace-appearance#erscheinungsbild) samt hochgeladener Schriften und die [automatischen Links](/workspace-appearance#automatische-links) des Arbeitsbereichs dazu (der JSON-Export enthält beides ohne die Schriftdateien): Beim Einspielen übernimmt sie nur ein Eigentümer des Ziel-Arbeitsbereichs – Link-Regeln zusätzlich zu den vorhandenen (bei gleichem Muster bleibt die vorhandene, höchstens 50), das Erscheinungsbild nur, wenn dort noch Flowplans eigenes Aussehen gilt. Was die Prüfung der Einstellungen nicht besteht (ungültige Regel, keine Schriftdatei, über 5 MB, mehr als 20 Schriften, Speicherkontingent voll), wird ausgelassen und in der Meldung gezählt, ohne den Import abzubrechen.

Das Archiv enthält nur, was du selbst sehen darfst: private Einträge anderer samt ihrer Kommentare und Dateien fehlen, ebenso Journale hinter einer PIN, die du gerade nicht entsperrt hast. Versionen einer Datenbank kommen nur bei Besitzern mit, weil sie alle Einträge enthalten. Jede Version enthält die ganze Datenbank; passen bei großen Datenbanken nicht alle ins Archiv, kommen die neuesten mit und ältere bleiben zurück – die aktuellen Einträge sind immer dabei.

- Beim Import entstehen neue IDs; interne Links und Relationen werden umgeschrieben – auch eingebettete Whiteboards, synchronisierte Blöcke, Kennzahlen, Zeichenblöcke und Einträge auf Whiteboard-Karten.
- Stammt das Archiv von jemand anderem, werden dessen Zuweisungen und Erwähnungen zu deinen; Aufgaben in Dokumenten erscheinen sofort unter **Meine Aufgaben**.
- Ältere Archive lassen sich wie bisher importieren; ältere Server überspringen, was sie nicht kennen.
- Importierte Bereiche und Vorlagen sind privat, Freigaben und Formulare nicht aktiv.
- Ein fehlerhafter Import wird vollständig zurückgerollt.
- {since=0.18.0} Das Wiederherstellen zeigt seinen Fortschritt; **Abbrechen** geht, solange nichts geschrieben ist.
- Grenzen: 2 GB ZIP, 20.000 Dateien, 50.000 Seiten, 200.000 Einträge je Datenbank und 64 MB für Seiten, Einträge, Kommentare und Versionen ohne die Dateien (die Datei `flowplan.json` im Archiv) – je nach Inhalt reicht das für rund 100.000 Einträge. Dieselbe Grenze gilt beim Export, beim Import und beim Wiederherstellen; Versionen von Datenbanken kommen nur mit, solange sie darin Platz haben.

Konten, Sitzungen und Anmeldung gehören nicht dazu – die sichert der Betrieb täglich mit der gesamten Instanz.

## Versionsverlauf

{{screenshot:version-history-desktop}}

**Seitenaktionen → Versionsverlauf**:

- Dokumente sichern automatisch höchstens alle fünf Minuten, Datenbanken vor der ersten Änderung nach zehn Minuten Ruhe.
- **Aktuelle Version sichern** legt jederzeit einen Stand an; manuell gesicherte Versionen bleiben dauerhaft.
- **Änderungen** vergleicht eine Version mit dem aktuellen Stand oder mit einer beliebigen anderen Version (**Vergleichen mit**): hinzugefügter und entfernter Text, bei Datenbanken neue, geänderte und entfernte Einträge und Eigenschaften.
- **Vergleich im Detail**: Der Vergleich geht Block für Block durch Seiten und Eintragsdokumente – Überschriften, Absätze, Listenpunkte, Tabellenzellen, Zitate und Code bleiben als solche erkennbar – und markiert innerhalb eines geänderten Blocks die einzelnen Wörter: Hinzugefügtes grün, Entferntes rot und durchgestrichen; unveränderte Blöcke sind abgeblendet. Eine Zusammenfassung zeigt, wie viele Wörter hinzugekommen und weggefallen sind (etwa „+120 Wörter · −35 Wörter“), und mit den Pfeilen springst du von Änderung zu Änderung – auch per Tastatur. Sehr lange (über 60.000 Wörter zusammen) oder an zu vielen Stellen verschiedene Versionen meldet Flowplan als zu groß zum Vergleichen; wiederherstellen lassen sie sich trotzdem.
- **Einzelne Absätze zurückholen**: Im Vergleich mit dem aktuellen Stand hat jeder entfernte oder geänderte Absatz den Knopf **Wiederherstellen**. Der Absatz kommt mit seiner Formatierung an seinen alten Platz zurück; der Rest der Seite bleibt, wie er ist.
- **Wiederherstellen** setzt die Seite auf diesen Stand zurück. Danach beginnt die Anzeige der [Autoren](/reading-and-presenting#autoren-anzeigen) neu; der wiederhergestellte Text erscheint als „früher“. Flowplan fragt vorher nach und sichert den aktuellen Stand als Version; Text, den ein anderes Gerät noch nicht senden konnte, wird übernommen oder als Version **Nicht gesendete Änderungen von …** gesichert. {since=0.13.4} Bei Whiteboards immer als Version. {since=0.17.1}
- **Datenbanken** kommen beim Wiederherstellen mit Eigenschaften, Optionen und Einträgen zurück – und mit den Einstellungen, die Optionen beim Namen nennen: Erledigt-Regel, Workflow, Automationen und die Status-Zuordnung der Issue-Synchronisierung, so wie sie damals waren. Die Version von vor einer [umbenannten Option](/properties-and-formulas#optionen-umbenennen-und-zusammenfuehren) lässt die Erledigt-Regel also nicht beim neuen Namen stehen. Kommt eine Automation dabei verändert zurück, handelt sie danach im Namen der Person, die wiederhergestellt hat. Ältere und importierte Versionen lassen die Einstellungen, wie sie sind.

Automatische Versionen werden nach sieben Tagen auf eine je Tag verdichtet und nach 180 Tagen gelöscht (einstellbar unter **Einstellungen → Instanz → Grenzen & Aufbewahrung**).

Versionen von Datenbanken speichert Flowplan komprimiert, in etwa einem Zehntel der Größe; ältere werden nach dem Update im Hintergrund komprimiert. {since=0.14.1}
