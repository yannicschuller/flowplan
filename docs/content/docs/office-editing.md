---
keywords: Word, Excel, PowerPoint, OpenDocument, docx, xlsx, pptx, odt, ods, odp, Office-Dateien bearbeiten, Collabora Online, OnlyOffice, Euro-Office, WOPI, Office-Server, gemeinsam bearbeiten, neue Datei, PDF, CSV, Referentenansicht, Übergang, Rechnung, Protokoll
---

# Office-Dateien bearbeiten

Word-, Excel- und PowerPoint-Dateien bearbeitest du direkt in Flowplan, auch zu mehreren. Dafür hat Flowplan eigene Editoren für Textdokumente, Tabellen und Präsentationen. Es bleiben gewöhnliche `.docx`-, `.xlsx`- und `.pptx`-Dateien, die sich auch in anderen Programmen öffnen lassen.

Betreibt die Administration einen eigenen Office-Server (Collabora Online, OnlyOffice oder dessen Abspaltung Euro-Office), öffnet dieser die Dateien. Wie das geht, steht unter [Office-Server einrichten](/office-server).

## Eine Datei bearbeiten {since=0.17.0}

**Bearbeiten** öffnet die Datei: Flowplans Editor erscheint neben der Seitenleiste, ein Office-Server in einem neuen Tab. Du findest es

- in [Ordnern](/folders) im Menü der Datei (**⋯**, Rechtsklick oder lange drücken),
- oben in der Vorschau,
- unter der Karte einer Datei in einem Dokument,
- neben einer Datei in einer Dateien-Eigenschaft.

Andere können dieselbe Datei gleichzeitig öffnen; ihr seht einander mit Namen. Wer die Seite nur lesen darf, sieht die Datei im Editor, ändert aber nichts. Schreiben zwei gleichzeitig in dieselbe Zelle oder denselben Text einer Folie, bleibt einer der beiden Texte; wessen Text ersetzt wurde, sieht einen Hinweis und kann ihn kopieren. {since=0.17.1}

### Neue Dateien

- **Im Ordner** legt **Neue Office-Datei** ein Textdokument, eine Tabelle oder eine Präsentation an und öffnet sie.
- **Neue Seite → Office** fragt nach Name und Bereich. Die Datei landet im Ordner **Office** dieses Bereichs; gibt es ihn noch nicht, entsteht er dabei.

Bei **Beginnen mit** ist **Leer** voreingestellt. Oder die Datei startet schon mit einem Aufbau:

| Art | Zur Auswahl |
| --- | --- |
| Textdokument | **Brief**, **Protokoll**, **Angebot** |
| Tabelle | **Budget**, **Zeiterfassung**, **Rechnung** (mit fertigen Formeln) |
| Präsentation | **Pitch**, **Statusbericht** |

Ersetze, was in [Klammern] steht. Welche Angaben und welcher Steuersatz auf deine Rechnung gehören, prüfst du selbst. Legt ein Office-Server neue Dateien als OpenDocument an, sind sie immer leer.

### Speichern und Versionen

Der Editor speichert selbst. Alles, was in einer Sitzung geschieht, wird **eine** [Version](/media-library#versionen-einer-datei) der Datei, auch wenn mehrere daran schreiben. Eine Sitzung beginnt, wenn der Erste die Datei zum Bearbeiten öffnet, und endet, wenn der Letzte sie schließt. Die Datei, wie sie vorher war, bleibt unter **Versionen …**. Die Nummer der Version zählt jedes Speichern mit, sie kann also springen.

Dateien, ihre Versionen und noch nicht in die Datei geschriebene Änderungen zählen zum [Speicherplatz](/media-library) von Konto und Arbeitsbereich.

Lädt währenddessen jemand eine neue Version hoch, geht sie nicht verloren: Flowplans Editor meldet, dass es eine neue Version gibt. Was du bis dahin geschrieben hast, steht als eigene Version unter **Versionen …**, und du kannst es herunterladen. Collabora Online fragt, welcher Inhalt gelten soll. OnlyOffice kann nicht fragen; dort gilt dann der Inhalt aus dem Editor, und die hochgeladene Datei steht unter **Versionen …**. Bewahrt deine Instanz gar keine früheren Versionen auf, ist sie in diesem Fall weg.

## Flowplans eigene Editoren (Beta) {since=0.17.0}

Die Editoren sind neu. Sie können das Übliche, nicht alles, was Word, Excel und PowerPoint können. Was sie nicht anzeigen, bleibt in der Datei. Ginge beim Speichern etwas verloren, steht es vor der ersten Änderung über der Datei.

Oben siehst du, ob alles gespeichert ist und wer noch in der Datei ist. **Gespeichert** heißt: Es steht in der Datei. Schließt du den Tab vorher, fragt der Browser nach. Schließt du ihn trotzdem, kommen die Änderungen in die Datei, sobald jemand sie wieder im Editor zum Bearbeiten öffnet.

### Herunterladen

**Herunterladen** oben rechts öffnet ein Menü. **Word**, **Excel** oder **PowerPoint** lädt die Datei selbst. Die anderen Formate entstehen im Browser aus dem, was gerade offen ist, auch wenn es noch nicht gespeichert ist.

- **PDF** öffnet den Druckdialog; dort wählst du „Als PDF speichern“. Der Text bleibt auswählbar. Tabellen passen sich der Seitenbreite an, sehr breite verteilen sich auf mehrere Seiten, und fixierte Zeilen stehen auf jeder Seite. Es fehlen ausgeblendete Blätter und Folien sowie Bilder in Tabellen.
- **Textdokument**: **Markdown**, **Webseite (HTML)** und **Nur Text** übernehmen Überschriften, Listen, Tabellen und Fußnoten, Markdown und Webseite auch die Bilder. Verfolgte Änderungen gelten als angenommen. Kommentare, Kopf- und Fußzeilen fehlen.
- **Tabelle**: **CSV, nur dieses Blatt** enthält das offene Blatt, auf Deutsch mit Semikolon und Dezimalkomma. **OpenDocument** enthält alle Blätter mit Formeln, Farben und Rahmen; fehlt etwas, sagt es ein Hinweis.
- **Präsentation**: **Bilder der Folien** macht aus jeder Folie ein PNG, bei mehreren in einer ZIP-Datei.

### Textdokumente

Seiten wie auf Papier, mit Absatzformaten, Schriften, Listen, Tabellen, Bildern, Links, Kopf- und Fußzeilen. **Im Dokument suchen** ersetzt auch.

- **Einfügen → Inhaltsverzeichnis** sammelt die Überschriften der Ebenen 1 bis 3 und stellt sie vor den Absatz mit der Schreibmarke. Ein Klick springt zur Stelle. Nach Änderungen wählst du **Einfügen → Inhaltsverzeichnis aktualisieren**. In der Datei ist es ein echtes Verzeichnis von Word.
- **Einfügen → Fußnote** setzt eine Fußnote an die Schreibmarke. Ihr Text steht unten auf der Seite; klick ihn dort an, um ihn zu ändern.
- **Seite einrichten** stellt Papierformat, Hoch- oder Querformat, Ränder und Seitenzahlen ein, für das ganze Dokument oder nur den aktuellen Abschnitt.
- **Gliederung** zeigt alle Überschriften neben den Seiten, zum Springen.
- **Kommentare**: Text auswählen und **Auswahl kommentieren**. Rechts stehen alle Kommentare mit Antworten.
- **Änderungen verfolgen** markiert, was du schreibst und löschst. Andere nehmen es unter **Kommentare und Änderungen** an oder lehnen es ab, auch später in Word.
- **Rückgängig** nimmt nur deine eigenen Änderungen zurück.
- Links auf Bildern und eine digitale Signatur gehen beim Speichern verloren.

### Tabellen

Mehrere Blätter, Formeln, Zahlenformate, Schrift, Farben, Rahmen, verbundene Zellen, fixierte Zeilen und Spalten. **Funktionen** schlägt die häufigsten vor. Formeln schreibst du in deiner Sprache, auf Deutsch, Englisch, Französisch, Spanisch oder Italienisch, sonst auf Englisch; in der Datei stehen sie so, dass Excel sie in jeder Sprache versteht. <kbd>Tab</kbd> geht von Zelle zu Zelle, <kbd>Esc</kbd> und dann <kbd>Tab</kbd> verlässt die Tabelle. Ein Screenreader liest die gewählte Zelle und ihren Wert vor. {since=0.17.2}

Im Menü **Daten** stehen:

- **Aufsteigend sortieren** und **Absteigend sortieren**: Ganze Zeilen ordnen sich nach der Spalte der gewählten Zelle. Mit **Erste Zeile ist Überschrift** bleibt die Kopfzeile oben.
- **Bedingte Formatierung …**: Regeln färben Zellen, zum Beispiel ab einem Wert, bei Duplikaten, als Farbskala oder Datenbalken. Regeln aus Excel-Dateien stehen in derselben Liste.
- **Auswahlliste …**: Zellen bekommen eine Liste, aus eigenen Werten oder aus anderen Zellen. Der Pfeil an der Zelle oder **Alt+↓** öffnet sie. Unter **Andere Werte** legst du fest, was mit anderen Eingaben geschieht. Eingefügtes wird wie in Excel nicht geprüft.
- **Diagramm einfügen …**: Aus den markierten Zellen entsteht ein Säulen-, Balken-, Linien-, Flächen-, Kreis-, Ring- oder Punktdiagramm. Art, Bereich, Titel, Legende und Farben änderst du daneben. Du verschiebst es durch Ziehen oder mit den Pfeiltasten, änderst die Größe an den Griffen und löschst es mit **Entf**.
- **Flowplan-Datenbank einfügen …**: Die Spalten und Datensätze einer Ansicht landen ab der gewählten Zelle in der Tabelle, höchstens 10.000. Spätere Änderungen in der Datenbank kommen nicht nach, und alle, die die Datei öffnen dürfen, sehen die Werte.

**Suchen und ersetzen** (**Strg/Cmd+F**) durchsucht dieses Blatt oder alle Blätter.

- Pivot-Tabellen, Kommentare, Bilder und Filter von Tabellen siehst du hier nicht. Sie bleiben in der Datei.
- Diagrammarten, die Flowplan nicht zeichnet (z. B. 3D- oder Verbunddiagramme), erscheinen als Platzhalter und bleiben in der Datei.
- Bei sehr großen Tabellen (über 100.000 Zellen) dauert es einige Sekunden, das Löschen einer Zeile rückgängig zu machen.

### Präsentationen

Folien mit Layouts, Texte, Formen, Bilder, Tabellen und Notizen für dich. **Präsentieren** zeigt die Folien auf dem ganzen Bildschirm.

- **Mit Referentenansicht präsentieren** öffnet ein zweites Fenster mit der aktuellen und der nächsten Folie, deinen Notizen und der Zeit. Zieh das Fenster mit den Folien auf den Bildschirm für dein Publikum und drück dort **F** für Vollbild. Auf dem Handy zeigt **Notizen** beim Präsentieren deine Notizen unter der Folie.
- **Übergang** legt fest, wie eine Folie erscheint: **Überblenden**, **Schieben** oder **Wischen**. **Für alle Folien übernehmen** setzt ihn überall. Er steht auch in der PowerPoint-Datei. Hast du auf deinem Gerät Bewegungen reduziert, entfällt er. Übergänge, die Flowplan nicht kennt, bleiben in der Datei und erscheinen hier als Überblenden.

- Diagramme auf Folien siehst du, änderst sie hier aber nicht. Dasselbe gilt für Text in Gruppen und in SmartArt.
- Animationen laufen hier nicht ab. Sie bleiben in der Datei.
- Ändern zwei Personen gleichzeitig dieselbe Tabelle, gilt die letzte Änderung.

### Grenzen

- Nur `.docx`, `.xlsx` und `.pptx`. OpenDocument, ältere Formate und Dateien mit Makros zeigt weiterhin die [Vorschau](/file-previews).
- Höchstens **40 MB** pro Datei.
- Fällt die Verbindung kurz aus, schreibst du weiter; die Änderungen gehen hinaus, sobald sie wieder da ist. Zum Öffnen brauchst du eine Verbindung.
- Offen in einem anderen Programm, etwa über das [Netzlaufwerk](/network-drive), lässt sich die Datei hier so lange nur ansehen.

### Ausschalten

Die Administration schaltet die Editoren unter **Einstellungen → Instanz → Erweiterungen & Domains → Office-Dateien bearbeiten → Flowplans eigene Editoren (Beta)** aus. Dann bleibt es bei der Vorschau. Mit einem Office-Server öffnet immer dieser die Dateien.

## Was nicht geht {since=0.17.0}

- **Verschlüsselte Bereiche**: Der Server kann die Dateien nicht lesen.
- **Geschützte Seiten und Journale mit PIN**: Ihre Dateien öffnen sich nicht im Editor.
- **Freigabelinks und veröffentlichte Seiten**: Besucher ohne Konto sehen nur die Vorschau.
- **Dateien aus dem Chat**: Lege sie zuerst in einem Ordner ab.
- **Umbenennen und „Speichern unter“** im Editor: Beides machst du in Flowplan.
