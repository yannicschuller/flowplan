---
keywords: Drucken, PDF, PDF-Datei, PDF-Vorlage, Typst, Seitenumbruch, Druckvorlage, Querformat
new: seitenumbruch 2026-11-12, drucken-in-der-app 2026-11-22, pdf-datei-herunterladen 2026-12-15, pdf-vorlagen 2026-12-15, pdfs-aus-workflows-und-skripten 2026-12-15
---

# Drucken und PDF

Seiten drucken oder als PDF sichern – mit Druckoptionen, Vorlagen und Seitenumbrüchen dort, wo du sie haben willst.

## Drucken und PDF

**Seitenaktionen → Drucken / PDF** (oder `> drucken` in der Schnellsuche, oder ++⌘ P++ bzw. ++Strg P++ bei geöffneter Seite) öffnet zuerst ein kleines Fenster mit den Druckoptionen; **Drucken** (oder <kbd>Enter</kbd>) öffnet dann den Druckdialog des Browsers, wo du die Seite auch **als PDF sichern** kannst. Seitenleiste, Werkzeugleisten, Griffe, Kommentarleisten, Hinweise und Knöpfe wie „Cover ändern“ oder „+ Tag“ erscheinen nie auf dem Papier; die Farben sind immer hell, Blöcke werden nicht mitten auf der Seite getrennt und lange Codezeilen umbrochen.

**Inhalt** – was mitgedruckt wird:

| Option | Wirkung |
| --- | --- |
| **Titelbild** | Das Cover der Seite oder des Eintrags (beim PDF mit Unterseiten auch die Cover der Kapitel). |
| **Symbol** | Das Seitensymbol bzw. das Symbol eines Datenbankeintrags. |
| **Tags** | Die Tags der Seite. |
| **Eigenschaften** | Die Eigenschaften der Seite bzw. die Felder eines Eintrags (Tag-Felder eines Eintrags gehören dazu). |
| **Seitenzahlen** | Eine Seitenzahl unten in der Mitte. |
| **Titelseite**, **Inhaltsverzeichnis** | Nur beim PDF mit Unterseiten und beim Bereich als PDF. |

**Aussehen**: **Papierformat** (Standard – das des Druckers, beim PDF mit Unterseiten A4 –, A4 oder US Letter), **Titelgröße** (Klein, Normal, Groß – für den Seitentitel und die Überschriften), **Schrift für Text** und **Schrift für Überschriften** (Standard, Serifenschrift, serifenlose Schrift oder die [Schriften des Arbeitsbereichs](/workspace-appearance#erscheinungsbild)) und **Links**: Standard (beim Drucken einer Seite wie in Flowplan, beim PDF mit Unterseiten mit der Adresse in Klammern), wie normaler Text, unterstrichen, gestrichelt unterstrichen oder mit der Adresse in Klammern.

Ohne Änderung druckt Flowplan wie bisher, nur mit Seitenzahlen. Deine letzte Auswahl merkt sich Flowplan für dich auf allen Geräten.

> Seitenzahlen in der Fußzeile setzen Chrome und Edge (ab Version 131). Firefox und Safari kennen diese Angabe nicht: Schalte dort im Druckdialog des Browsers **Kopf- und Fußzeilen** ein, dann druckt der Browser seine eigene Seitenzahl (zusammen mit Datum, Titel und Adresse).

### Drucken in der App

In der Flowplan-App für Android, iPhone und iPad öffnet **Drucken** den Druckdialog des Systems – mit Flowplan 0.11.1 und der App-Version 1.1.3. Dort wählst du einen Drucker oder sicherst die Seite als PDF: auf Android mit **Als PDF speichern** als Drucker, auf dem iPhone und iPad über das Teilen-Symbol im Druckdialog. Gedruckt wird dieselbe schlanke Ansicht wie im Browser, mit deinen Druckoptionen; das **Papierformat** „Standard“ ist in der App A4 (in den USA, Kanada und weiteren Ländern mit US Letter: Letter).

> Eine Seite darf zum Drucken in der App mit allen Bildern höchstens 25 MB groß sein. Ist sie größer, sagt Flowplan Bescheid – lass dann Titelbild oder große Bilder in den Druckoptionen weg oder drucke im Browser. Ältere Versionen der App können nicht drucken.

### Druckvorlagen

Eine **Druckvorlage** ist eine benannte Auswahl dieser Optionen, etwa „Intern“ (alles) und „Sauber für extern“ (ohne Titelbild, Symbol, Tags und Eigenschaften, Links wie Text). Im Druckfenster wählst du sie oben unter **Druckvorlage**; ändert sich danach eine Option, steht dort **Eigene Auswahl**.

- **Als Vorlage speichern …** legt die aktuelle Auswahl als eigene Vorlage an. Eigene Vorlagen umbenennen oder löschen die Stift- und Papierkorb-Knöpfe daneben, verwalten lassen sie sich auch unter **Einstellungen → Drucken / PDF**.
- **Vorlagen des Arbeitsbereichs** legen Eigentümerinnen und Eigentümer an – im Druckfenster (**Speichern für → Für den Arbeitsbereich**) oder unter **Einstellungen → Arbeitsbereich → Druckvorlagen**. Alle Mitglieder und Gäste können sie wählen, aber nicht ändern; im Druckfenster tragen sie das Abzeichen **Arbeitsbereich**. Mit dem Stern wird eine von ihnen zur **Standardvorlage**: Mit ihr beginnt das Druckfenster für alle, die noch nichts gewählt haben.
- Höchstens 30 Vorlagen je Person und je Arbeitsbereich. Die Vorlagen des Arbeitsbereichs kommen im [Inhaltsarchiv](/import-export-versions#inhaltsarchiv) und im JSON-Export mit; beim Import ergänzen sie die vorhandenen (gleichnamige bleiben, wie sie sind).
- Für Skripte: `profile.print` (eigene Auswahl und Vorlagen) und `workspace.printPresets` (Vorlagen des Arbeitsbereichs, nur Eigentümer) über `/api/command`; das PDF mit Unterseiten nimmt die Optionen als JSON im Parameter `print` (`GET /api/export/pdf?page=<id>&children=1&print={"toc":false}`).

## PDF-Datei herunterladen {since=0.15.0}

**Seitenaktionen → PDF herunterladen** erstellt eine echte PDF-Datei auf dem Server und lädt sie herunter – ohne den Druckdialog des Browsers, in jedem Browser, in der Desktop-App und in den Apps gleich. Vorher fragt dasselbe Fenster nach den [Druckoptionen](#drucken-und-pdf) und Druckvorlagen; **Drucken / PDF** über den Browser bleibt daneben.

- **Eine Seite oder ein Eintrag:** in den Seitenaktionen unter **Mehr** bzw. bei einem Eintrag unter **⋯ → PDF herunterladen**.
- **Einträge einer Datenbank:** **Exportieren → PDF (aktuelle Ansicht)** nimmt die Einträge der Ansicht mit ihren Filtern, ihrer Sortierung und der Suche; sind Einträge ausgewählt, heißt der Punkt **PDF der … ausgewählten Einträge**. Jeder Eintrag wird ein Kapitel mit seinen Eigenschaften und seinem Inhalt.
- **Mit Unterseiten oder ein ganzer Bereich:** **Seitenaktionen → Exportieren … → Als PDF-Datei (.pdf)** (mit **Zugängliche Unterseiten einschließen**) bzw. im Export eines Bereichs **Bereich als PDF-Datei (.pdf)**.

Das Layout ist das der Druckansicht: A4 oder US Letter, Seitenzahlen unten in der Mitte, Titelbild, Tags und Eigenschaften nach den Druckoptionen. Bei mehreren Seiten oder Einträgen kommen Titelseite und Inhaltsverzeichnis mit echten Seitenzahlen dazu; Links zwischen den Kapiteln springen im PDF, und das PDF hat Lesezeichen. Überschriften, Listen, Aufgaben, Tabellen, Code mit Hervorhebung, Formeln, Hinweise, Spalten, Fußnoten, Bilder, draw.io- und Sankey-Diagramme und Whiteboards kommen mit.

- Enthalten ist nur, was du lesen darfst – Seiten, Einträge, Eigenschaften und Bilder wie bei den anderen Exporten. Verschlüsselte Bereiche lassen sich so nicht exportieren.
- Schriften: Libertinus Serif und Liberation Sans (je nach **Schrift für Text** und **Schrift für Überschriften**), DejaVu Sans Mono für Code, Noto Sans CJK für Chinesisch (vereinfacht und traditionell; auch japanische Kana, Kanji in chinesischer Form) und Koreanisch {since=0.17.1} und Noto Sans Devanagari für Hindi – im Docker-Image; anderswo legst du die sechs CJK-Schriften in den Ordner, den `FLOWPLAN_CJK_FONT_DIR` nennt, und die zwei Devanagari-Schriften in den, den `FLOWPLAN_DEVANAGARI_FONT_DIR` nennt. Die Schriften des Arbeitsbereichs und Emoji haben sie nicht – dafür bleibt **Drucken / PDF** im Browser. Das **Symbol** steht nicht in der PDF-Datei.
- Mermaid-Diagramme erscheinen als Code; Funktionsgraphen, Kennzahlen, Abfragen und eingebettete Seiten als Hinweis; eine Formel, die sich nicht setzen lässt, als Code.
- Grenzen: 200 Seiten, 1.000 Einträge, 2.500 Seiten im PDF und zwei Minuten je Datei – darüber sagt Flowplan Bescheid.
- Für Skripte mit einem Lese-Token: `GET /api/export/pdf-file?page=<id>` (dazu `&children=1`, `&row=<id>` oder `&view=<id>&q=<Suche>`) bzw. `?space=<id>`, die Druckoptionen als JSON in `print`; ausgewählte Einträge mit `POST /api/export/pdf-file` und `{"pageId": "…", "rowIds": […]}` (siehe [OpenAPI](/openapi)).

### PDF-Vorlagen {since=0.15.0}

Eine **PDF-Vorlage** ist ein eigenes Layout in [Typst](https://typst.app/docs/) für **PDF herunterladen**: Logo, Kopf- und Fußzeile, Ränder, Seitenzahlen, Bedingungen, Schleifen und Tabellen aus den Daten – etwa für Protokolle, Serviceberichte oder Angebote. Im Fenster **PDF herunterladen** wählst du oben unter **PDF-Vorlage** eine Vorlage oder das **Standardlayout**; die Standardvorlage einer Datenbank ist dort vorausgewählt. Vorlagen gibt es für eine Seite, einen Eintrag, ausgewählte Einträge und die Einträge einer Ansicht (nicht für Unterseiten oder ganze Bereiche).

- **Vorlagen einer Datenbank:** **Exportieren → PDF-Vorlagen …** – mehrere je Datenbank, eine davon **Standard für diese Datenbank**. Ändern dürfen sie alle, die die Datenbank bearbeiten.
- **Vorlagen des Arbeitsbereichs:** **Einstellungen → Arbeitsbereich → Druckvorlagen → PDF-Vorlagen bearbeiten …** – für alle Seiten und Datenbanken; ändern dürfen sie die Eigentümer. Wählen kann jede Vorlage, wer die Seite oder Datenbank lesen darf.
- **Editor:** Name, **Logo** (keins, das Logo des Arbeitsbereichs oder ein Bild aus Flowplan über seine Adresse `/api/files/…`), der Typst-Quelltext und rechts die **Vorschau** – mit Beispieldaten aus den Eigenschaften der Datenbank oder mit einem echten Eintrag. Fehler stehen mit **Zeile und Spalte** unter dem Quelltext; ein Klick setzt den Cursor dorthin.

Eine neue Vorlage beginnt mit einem Beispiel:

```typst
#import "/flowplan.typ": *
#show: flowplan-style
#set page(header: [#logo(height: 1cm) #h(1fr) #data.workspace.name])
#for record in data.records [
  = #record.title
  #if value(record, "Status") == "Erledigt" [*Abgeschlossen*]
  #properties(record)
  #content(record)
]
```

**Die Daten** (`data`, aus `/data.json`) werden beim Export aufgelöst – mit den Rechten der Person, die exportiert: `data.kind` (`page`, `record` oder `records`), `data.page` (Titel, Tags, Eigenschaften, Inhalt), `data.database` (Titel, Eigenschaften), `data.records` – je Eintrag `title`, `number`, `url`, `createdAt`, `cells` (jede Eigenschaft mit `name`, `type`, `text` und `value`, auch Formeln und Rollups), `values` (nach ID), `byName` (Text nach Name), `relations` (verknüpfte Einträge mit Titel und Link), `files` (Name und Bild) und `content`. Außerdem `data.workspace.name`, `data.exportedBy.name`, `data.locale` und `data.logo`. Hilfen aus `/flowplan.typ`: `flowplan-style` (das Aussehen des Standardlayouts), `content(x)` (der Text einer Seite oder eines Eintrags wie im Standardlayout), `properties(record)`, `records-table(records, fields: (…))`, `value(record, "Name")`, `logo(…)` und `picture(path)`.

- **Nur, was du lesen darfst:** Eigenschaften, die dir verborgen sind, private Einträge und verknüpfte Einträge aus Datenbanken, die du nicht öffnen kannst, fehlen in den Daten ganz; Bilder kommen nur mit, wenn du die Datei lesen darfst.
- **Abgeschottet:** Eine Vorlage liest nur `/data.json`, `/flowplan.typ` und die übergebenen Bilder – keine Dateien des Servers, kein Netzwerk, keine Typst-Pakete. Schriften: die der PDF-Datei (siehe oben). Es gelten dieselben Grenzen wie für die PDF-Datei; die Vorschau hat 10 Sekunden. Für jede Person entsteht ein PDF nach dem anderen: Ein zweites, während deins noch erstellt wird oder wartet, lehnt der Server ab. {since=0.16.0}
- Für Skripte: `template=<id>` bei `GET /api/export/pdf-file` (bzw. `templateId` beim `POST`), die Vorlagen über `pdfTemplate.list`, `pdfTemplate.save` und `pdfTemplate.delete` in `/api/command`, die Vorschau über `POST /api/pdf-templates/preview` ([OpenAPI](/openapi)).

### PDFs aus Workflows und Skripten {since=0.15.0}

Dieselbe PDF-Datei – im Standardlayout oder mit einer PDF-Vorlage – entsteht auch, ohne dass jemand klickt. Der Workflow-Knoten **PDF erzeugen** ([Workflow-Knoten](/workflow-nodes#seiten)): **PDF aus**: **Einem Eintrag** (leer: dem auslösenden, oder ein Platzhalter eines vorigen Schritts), **Einer Seite** (ID oder Platzhalter, auf Wunsch **Mit Unterseiten**), **Einträgen eines vorigen Schritts** (ein Platzhalter auf eine Liste, etwa `{{…records}}` von **Einträge finden**; bis 1.000 aus einer Datenbank, in dieser Reihenfolge) oder **Den Einträgen einer Ansicht** (Datenbank und Ansicht, mit ihren Filtern und ihrer Sortierung). **Layout**: das **Standardlayout** mit einer **Druckvorlage** des Arbeitsbereichs (leer: seine Standardvorlage) oder eine [PDF-Vorlage](#pdf-vorlagen) des Arbeitsbereichs oder der Datenbank. **Ablegen**: **In der Dateien-Eigenschaft des Eintrags** (der gewählten oder der einzigen; **Ersetzen** tauscht ihre Dateien aus, statt anzuhängen), **Am Ende eines Dokuments** (als Dateiblock; leer: die Seite selbst) oder **Nur weitergeben** – dann gehört die Datei zur Workflow-Seite. **Dateiname** darf Platzhalter enthalten; leer ist es der Titel. Ausgaben: `file` mit `id`, `name`, `url`, `link` (die volle Adresse, für eine E-Mail oder eine HTTP-Anfrage) und `size` sowie `pages`. Der Schritt läuft als die Person, die den Workflow zuletzt aktiviert hat: Ins PDF kommt nur, was sie lesen darf, und sie muss den Eintrag, die Eigenschaft oder das Dokument ändern dürfen; verschlüsselte Bereiche und Journale mit PIN lehnt er ab. Eine PDF-Vorlage, die nach dem Aktivieren jemand anderes geändert hat, nutzt er nicht: Der Schritt schlägt fehl, bis der Workflow erneut aktiviert ist – so gibt die Person, als die er läuft, die neue Fassung der Vorlage frei. Ein Workflow startet sich durch sein eigenes PDF nicht erneut, und Ketten von Workflows enden an der Kaskadentiefe. Höchstens 60 PDFs je Arbeitsbereich und Stunde (`FLOWPLAN_WORKFLOW_PDFS_PER_HOUR`); darüber, und wenn ein PDF zu groß wird, schlägt der Schritt mit dem Grund fehl; ist der Server ausgelastet, versucht er es später erneut. Ein Probelauf prüft Quelle und Ziel und legt nichts ab.

**API:** `POST /api/pdf-files` nimmt die Auswahl von `POST /api/export/pdf-file` und dazu `saveTo` – `{"pageId": "<Datenbank>", "rowId": "…", "fieldId": "…"}` für die Dateien-Eigenschaft eines Eintrags, `{"pageId": "<Dokument>"}` für einen Dateiblock am Ende eines Dokuments – und antwortet mit `id` und `url` der neuen Datei. Es braucht ein Schreib-Token; schick einen `Idempotency-Key` mit, dann legt eine Wiederholung nichts doppelt ab ([OpenAPI](/openapi)). Herunterladen bleibt `GET`/`POST /api/export/pdf-file`, auch mit einem Lese-Token.

## Seitenumbruch

Ein **Seitenumbruch** (`/seitenumbruch`, auch `/umbruch` oder `/pagebreak`) legt fest, wo beim Drucken eine neue Seite beginnt. Im Editor ist er eine feine gestrichelte Linie mit der Aufschrift „Seitenumbruch“; anklicken markiert ihn, <kbd>⌫</kbd> löscht ihn wie eine Trennlinie, am Griff `⋮⋮` lässt er sich verschieben.

- **Drucken / PDF** einer Seite und das [PDF mit Unterseiten](/export#word-pdf-mit-unterseiten-und-e-book) beginnen danach eine neue Seite; die Linie selbst wird nicht gedruckt. Auf dem Bildschirm, auf veröffentlichten Seiten und in der Präsentation bleibt es bei der Linie.
- **Word (.docx)** bekommt einen echten Seitenumbruch, **E-Books** einen Umbruch, wo das Lesegerät ihn beachtet.
- **Markdown-Export** schreibt `<div style="page-break-after: always"></div>` – das verstehen Pandoc, Typora und die meisten Markdown-zu-PDF-Werkzeuge. Der **Markdown-Import** macht daraus wieder einen Seitenumbruch, ebenso aus `\pagebreak` oder `\newpage` auf einer eigenen Zeile. Eingefügtes HTML aus Word oder Google Docs mit einem Seitenumbruch wird ebenfalls zum Block.
- In [verschlüsselten Bereichen](/encrypted-spaces) gibt es den Block nicht.

## QR-Codes und Etiketten {since=0.11.4}

**Seitenaktionen → Mehr → QR-Code** zeigt den Link der Seite als QR-Code, bei einem Eintrag **⋯ → Mehr → QR-Code** oben im Eintrag (oder per Rechtsklick) {since=0.18.0}. Gescannt öffnet der Code die Seite oder den Eintrag für alle, die angemeldet sind und ihn sehen dürfen – etwa als Etikett auf einer Kiste mit Inventar. Wie beim [Formular](/forms) gibt es den Code als SVG oder PNG zum Herunterladen oder mit **Drucken** auf einem Blatt mit Titel und Link.

**QR-Etiketten drucken**: In einer Datenbank unter **Exportieren → QR-Etiketten drucken …**, in der Auswahlleiste oder per Rechtsklick auf mehrere ausgewählte Einträge. Gedruckt werden die ausgewählten Einträge, sonst die der aktuellen Ansicht – mit ihren Filtern, in ihrer Reihenfolge.

- **Bogen:** A4 3 × 8 (70 × 37 mm), A4 3 × 7 (70 × 42,3 mm), A4 2 × 7 (99,1 × 38,1 mm, wie Avery L7163), US Letter 3 × 10 (2,625 × 1 Zoll, wie Avery 5160) oder **Eigene Größe …** mit Papier, Spalten, Zeilen, Etikettengröße, Rändern und Abständen in Millimetern.
- **Text:** neben oder unter dem Code der Titel und bis zu zwei Eigenschaften, etwa eine Kistennummer oder ein Lagerort.
- **Angefangener Bogen:** **Erste Plätze frei lassen** lässt die schon benutzten Etiketten aus.
- **Drucken:** Die Vorschau zeigt den ersten Bogen; **Drucken** öffnet den Druckdialog des Browsers. Wähle dort „Tatsächliche Größe“ (100 %) und schalte Kopf- und Fußzeilen aus, damit die Etiketten genau sitzen. Höchstens 1000 Etiketten auf einmal; Flowplan merkt sich die Auswahl je Datenbank in diesem Browser.
