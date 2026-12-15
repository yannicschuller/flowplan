---
keywords: Obsidian, Tresor, Vault, Markdown, Logseq, GoodNotes, Handschrift, Import
---

# Von Obsidian und GoodNotes

Markdown-Ordner wie ein Obsidian-Tresor werden zu Seiten oder Datenbanken, handschriftliche Notizbücher aus GoodNotes zu Flowplan-Notizbüchern.

## Von Obsidian und anderen Markdown-Ordnern

- **Ein Tresor als Seiten:** den Tresor-Ordner (mit dem Ordner `.obsidian`) als ZIP packen und in **Importieren** ziehen – Flowplan erkennt den Tresor (am Ordner `.obsidian`) und zeigt eine Vorschau; die Quelle **Obsidian** lässt sich auch von Hand wählen, ebenso der Notion-/Markdown-Import, der einen Tresor ebenfalls erkennt.
  - **Ordner** werden zu Seiten mit ihren Notizen darunter. Eine **Ordnernotiz** (`Projekte/Projekte.md` oder `Projekte.md` neben dem Ordner) wird selbst zur Seite des Ordners – {since=0.12.3} auch in anderer Groß- und Kleinschreibung (`Projekte/projekte.md`) und als `.markdown`.
  - **Wikilinks** `[[Seite]]`, `[[Seite|Text]]`, `[[Ordner/Seite]]` und `[[Seite#Überschrift]]` werden zu Links auf die importierten Seiten – aufgelöst wie in Obsidian über den Pfad oder den Dateinamen. Links auf Notizen, die es nicht gibt, bleiben Text. {since=0.12.3} Gibt es mehrere Notizen oder Dateien gleichen Namens, führt der Link zur nächstgelegenen: zuerst im selben Ordner, dann die mit den wenigsten Ordnern dazwischen. `[[Seite.md]]` zeigt den Titel der Seite ohne `.md`, und in Tabellen funktioniert auch `[[Seite\|Text]]` mit dem maskierten Strich.
  - `[[Seite#Überschrift]]`, `[[Seite#^id]]`, `[[#Überschrift]]` und Markdown-Links mit `#^id` werden zu Links auf die Überschrift bzw. den Block; die Markierungen `^id` am Zeilenende verschwinden aus dem Text und werden zur Kennung des Blocks.
  - **Eingebettete Dateien** `![[bild.png]]` werden zu Bildern; eingebettete Notizen `![[Notiz]]` und Abschnitte `![[Notiz#Überschrift]]` in einer eigenen Zeile werden zu [Live-Einbettungen](/links-and-mentions#seiten-einbetten), die immer den aktuellen Inhalt der importierten Seite zeigen {since=0.13.0}; mitten im Text und bei Blöcken (`![[Notiz#^id]]`) werden sie zu Links. {since=0.12.3} Fehlt eine eingebettete Datei im Tresor, nennt sie der [Importbericht](/migrate#importbericht).
  - **Eingebettete PDFs, Audio und Video** {since=0.12.3}: `![[datei.pdf]]` wird zur PDF-Vorschau, `![[memo.m4a]]` und `![[clip.mp4]]` werden zum Player – wie beim Hochladen im Editor, auch mit `![Text](datei.pdf)` und bei den anderen Importen. Steht die Einbettung mitten im Satz, teilt sie den Absatz. Andere Dateien (`![[archiv.zip]]`) und Dateien, deren Inhalt nicht zur Endung passt, bleiben Dateilinks. Sie zählen wie jeder Anhang zur Größe des Imports.
  - **Callouts** wie `> [!note]` oder `> [!warning] Titel` werden zu Hinweisblöcken der passenden Art. Der Titel behält Fettdruck, Kursiv, Code und Links (`> [!tip]+ **Wichtig:** siehe [[Plan]]`) {since=0.12.3}; `+` und `-` zum Einklappen in Obsidian stören nicht, ein Callout ohne Titel beginnt direkt mit seinem Text.
  - **Aufgaben** behalten ihren [Status](/tasks-in-documents#status-einer-aufgabe): `- [ ]` offen, `- [/]` in Arbeit, `- [x]`/`- [X]` erledigt, `- [-]` abgebrochen, `- [>]` verschoben. Andere Symbole aus Obsidian-Themes oder dem Tasks-Plugin (`[?]`, `[!]`, `[*]`, `["]`, `[<]` …) bleiben erhalten: Die Aufgabe gilt als offen, zeigt das Symbol klein im Kästchen und wird beim Markdown-Export und in Git mit demselben Symbol geschrieben. Ziffern wie `[1]` bleiben normaler Text.
  - **Aufgaben in Tabellen** {since=0.12.3}: `[ ]`, `[x]` oder `- [ ] Text` am Anfang einer Tabellenzelle – auch mehrere, durch `<br>` getrennt – werden zu Aufgaben in der Zelle, mit denselben Zuständen. Kopfzellen, Code (`` `[ ]` ``) und maskierte Klammern (`\[ \]`) bleiben Text. Der Markdown-Export und die [Git-Anbindung](/git-and-issues#git-anbindung) schreiben sie als `- [x] Text` in die Zelle, sodass sie beim nächsten Import wieder Aufgaben sind.
  - **Tags** aus dem Frontmatter (`tags:`) und im Text (`#tag`, nicht in Code) werden gesammelt: als Seiten als Tags der Seite, als neue Datenbank in der Eigenschaft *Tags* – zusammen mit *Ordner* für die Herkunft. {since=0.12.3} Farbcodes im Text wie `#ff00aa` oder `#1a2b3c` (sechs oder acht Hex-Ziffern aus Buchstaben und Ziffern) werden keine Tags; `#fff` oder `#cafe` bleiben Tags, wie in Obsidian. Weitere Schlüssel des Frontmatters werden als Seiten zu [Eigenschaften](/import-export-versions#frontmatter-eintraege-als-markdown-dateien). {since=0.12.3} Als neue Datenbank werden sie zu Spalten, mit dem Typ, den der ganze Tresor zeigt (Auswahl, Mehrfachauswahl, Zahl, Datum, Kontrollkästchen …). Höchstens 80 Spalten und 100 Optionen je Spalte kommen mit, was darüber hinausgeht, nennt der [Importbericht](/migrate#importbericht). Heißt ein Schlüssel wie eine feste Spalte, bekommt er eine Nummer, etwa *Name (2)*.
  - **Datum, Symbol und Titelbild** {since=0.12.3} aus dem Frontmatter werden die der Seite statt Eigenschaften: `created` (oder `date created`, `creation date`) als Erstelldatum, `updated` (oder `modified`, `date modified`, `last modified`) als Änderungsdatum, `icon` mit einem Emoji als Symbol und `cover`, `banner` oder `image` mit einem Bild des Tresors (`bild.png`, `[[bild.png]]` oder `![](bild.png)`) als Titelbild. Passt ein Wert nicht – ein Wort statt eines Datums, ein Symbolname statt eines Emojis, ein Weblink als Titelbild –, bleibt er eine Eigenschaft.
  - **Hervorhebungen** `==Text==` {since=0.12.3} werden zu Hervorhebungen, auch mit Formatierung darin. **Kommentare** `%%…%%`, in einer Zeile oder über mehrere, lässt der Import weg, wie Obsidian sie in der Leseansicht ausblendet; der Importbericht zählt sie je Seite. In Code bleiben `==` und `%%` unverändert, ein `%%` ohne Gegenstück bleibt Text.
  - **Was es in Flowplan nicht gibt,** {since=0.12.3} nennt der [Importbericht](/migrate#importbericht): Dataview-Abfragen (` ```dataview `, ` ```dataviewjs ` und Inline-Abfragen wie `` `= this.file.name` ``) kommen als Code an und werden nicht ausgeführt, Obsidian-Bases (`.base`) werden nicht übernommen.
  - **Canvases** (`.canvas`) werden zu [Whiteboards](/whiteboards) in dem Ordner, in dem sie liegen. {since=0.12.3} Textkarten werden Zettel – Überschriften fett, Listen, Fett, Kursiv und Weblinks bleiben, der Rest wird schlichter Text. Dateikarten mit einer Notiz oder einem anderen Canvas des Tresors werden Seitenkarten, Bilder (PNG, JPEG, GIF, WebP) kommen mit, andere Dateien werden ein Zettel mit ihrem Namen. Linkkarten (nur `http`/`https`) bleiben Linkkarten, Gruppen werden Rahmen mit ihrer Beschriftung, Verbindungen Pfeile mit Beschriftung, Seite und Pfeilspitzen. Die sechs Farben von Obsidian werden zu den passenden Farben des Whiteboards, eigene Farben bleiben. `[[Karte.canvas]]` in einer Notiz führt zum Whiteboard. Was nicht mitkommt – ein unbekanntes oder kaputtes Element, eine fehlende Datei, ein Canvas, das kein gültiges JSON ist –, nennt der [Importbericht](/migrate#importbericht); der Rest kommt trotzdem an. Beim Import als Datenbank bleiben Canvases weg.
  - **Zeichnungen des Excalidraw-Plugins** (`.excalidraw.md` oder eine Notiz mit `excalidraw-plugin` im Frontmatter) werden zu [Whiteboards](/whiteboards) in ihrem Ordner, auch komprimiert gespeicherte. {since=0.13.3} Formen, Texte, Pfeile und Freihandstriche kommen wie beim Excalidraw-Import an, eingebettete Bilder (PNG, JPEG, GIF, WebP) aus dem Tresor. `[[Zeichnung.excalidraw]]` in einer Notiz führt zum Whiteboard, `![[Zeichnung.excalidraw]]` wird ein Link. Eine Zeichnung, die sich nicht lesen lässt, bleibt eine Seite; sie und fehlende Bilder nennt der [Importbericht](/migrate#importbericht). Der Notion-/Markdown-Import erkennt solche Zeichnungen ebenso. Beim Import als Datenbank bleiben sie weg.
- **Notizen mit Frontmatter in eine vorhandene Datenbank:** in einer Datenbank **Importieren → CSV, Excel, Numbers oder Markdown** wählen und die `.md`-Dateien oder ein ZIP nehmen. Die YAML-Eigenschaften werden zu Spalten – siehe [Frontmatter](/import-export-versions#frontmatter-eintraege-als-markdown-dateien).
- **Aliasse:** `aliases: [PAC, Pompe à chaleur]` (oder `alias:`) im Frontmatter wird zu den [Aliassen](/page-tags#aliasse) der Seite bzw. zur Eigenschaft [Aliasse](/properties-and-formulas#aliasse) des Eintrags. @-Erwähnungen, Suche und nicht verlinkte Erwähnungen finden „Chauffage“ dann auch über „PAC“, und der Markdown-Export schreibt sie wieder als `aliases:` zurück.

### Daily Notes, Vorlagen und eingebettete Notizen {since=0.12.3}

Enthält der Tresor Daily Notes, einen Vorlagen-Ordner oder eingebettete Notizen, zeigt die Vorschau des Imports dafür je einen Schalter:

- **Daily Notes ins Journal** (an): Flowplan liest Ordner und Datumsformat aus den Einstellungen der Kernerweiterung *Tägliche Notizen* (`.obsidian/daily-notes.json`, sonst aus *Periodic Notes*); ohne Format gilt `YYYY-MM-DD`. Jede Notiz im Ordner, deren Name zum Format passt, wird ein Tag im [Journal](/journal) – gibt es den Tag schon, wird sie angehängt. Das Format darf Ordner enthalten (`YYYY/MM/YYYY-MM-DD`), und eine in einen Unterordner verschobene Notiz mit dem Datum als Namen zählt auch. Verstanden werden `YYYY`, `YY`, `M`, `MM`, `MMM`, `MMMM` (englische und deutsche Monatsnamen), `D`, `DD`, `Do`, Wochentage (`d` bis `dddd`) und Text in `[…]`. Notizen, die nicht passen, und Formate mit Wochen oder Uhrzeiten bleiben Seiten und stehen im [Importbericht](/migrate#importbericht). Links auf eine Daily Note führen zu ihrem Tag.
- **Vorlagen-Ordner als Vorlagen** (an): Die Notizen im Ordner der Kernerweiterung *Vorlagen* (`.obsidian/templates.json`) werden [gespeicherte Vorlagen](/templates#eigene-vorlagen) statt Seiten. `{{title}}`, `{{date}}` und `{{time}}` werden zu den [Platzhaltern](/templates#platzhalter-in-seitenvorlagen) `{{Titel}}`, `{{Heute}}` und `{{Jetzt}}`, die beim Erstellen einer Seite ausgefüllt werden. Ein Format wie `{{date:DD.MM.YYYY}}` entfällt – das Datum folgt deinen Einstellungen. Andere Variablen und Befehle von Templater (`<% … %>`) bleiben wie geschrieben und stehen im Importbericht.
- **Eingebettete Blöcke als Inhalt einfügen** (aus) {since=0.13.0}: Ganze Notizen (`![[Notiz]]`) und Abschnitte (`![[Notiz#Überschrift]]`) in einer eigenen Zeile werden immer [Live-Einbettungen](/links-and-mentions#seiten-einbetten) – keine Kopien, sie zeigen stets den aktuellen Inhalt. Der Schalter betrifft eingebettete Blöcke (`![[Notiz#^id]]`): Statt eines Links fügt Flowplan den Block ein. Die Kopie steht in einem Hinweisblock, der mit „Aus Notiz“ zur Quelle verlinkt; spätere Änderungen an der Quelle kommen nicht mit. Mitten im Text bleiben Einbettungen Links. Ebenfalls Links bleiben ein Block, der sich selbst einbettet (auch über andere), Einbettungen tiefer als drei Ebenen und alles über 200 KB eingefügten Inhalt je Seite oder 5 MB je Import. Der Importbericht nennt jede Kopie und jeden Link.

## Von GoodNotes

Notizbücher aus GoodNotes (5 und 6, iPad, iPhone und Mac) holst du als **PDF** herüber. Jedes PDF wird ein [Notizbuch](/notebooks) mit dem Dateinamen als Titel, jede Seite ein Blatt mit dieser Seite als Hintergrund – im selben Format und in derselben Ausrichtung. Darauf schreibst du in Flowplan weiter.

### Aus GoodNotes exportieren

**Ein Notizbuch:**

::: steps

1. Das Notizbuch in GoodNotes öffnen.
2. Oben auf **Teilen** bzw. **Exportieren** tippen (je nach Version das Symbol mit dem Pfeil oder im Menü **⋯**) und **Dieses Notizbuch exportieren** wählen – nicht nur die aktuelle Seite.
3. Als Format **PDF** wählen. Bietet GoodNotes **Seitenvorlagen einschließen** an, lass es eingeschaltet, sonst fehlen Linien, Karos und eingefügte PDF-Seiten im Hintergrund.
4. Das PDF in **Dateien** sichern, per AirDrop an den Mac schicken oder direkt im Browser mit Flowplan öffnen.

:::

**Mehrere Notizbücher:** In der Dokumentübersicht von GoodNotes über **Auswählen** mehrere Notizbücher markieren und gemeinsam als PDF exportieren. Ob GoodNotes dabei einzelne PDFs oder ein ZIP liefert, hängt von der Version ab – Flowplan nimmt beides.

**Alle Notizbücher auf einmal:** In den GoodNotes-Einstellungen die **automatische Sicherung** (Auto-Backup) einschalten, einen Cloud-Dienst wählen (iCloud Drive, Google Drive, Dropbox oder OneDrive) und als Format **PDF** einstellen. GoodNotes legt dann jedes Notizbuch als PDF in den Sicherungsordner, mit deinen Ordnern. Diesen Ordner lädst du als ZIP herunter (Google Drive und Dropbox bieten das im Browser an; auf dem Mac den Ordner im Finder mit **Komprimieren** packen). Die Menüs heißen je nach GoodNotes-Version etwas anders.

### In Flowplan importieren

::: steps

1. **Importieren** öffnen und als Quelle **GoodNotes** wählen.
2. Das PDF hineinziehen oder auswählen – oder mehrere PDFs auf einmal oder ein ZIP mit PDFs.
3. **Was & wohin** zeigt, wie viele Notizbücher und Blätter entstehen und was übersprungen wird; dort wählst du den Zielbereich.
4. **Jetzt importieren** legt die Notizbücher an, **Öffnen** zeigt das erste. {since=0.14.1}

:::

{since=0.13.3} **Automatisch erkannte PDFs:** Ziehst du ein PDF ohne gewählte Quelle hinein, fragen die **Optionen**, wie das PDF übernommen wird – **Als Datei-Seite** (voreingestellt: eine Seite mit dem PDF-Viewer, wie wenn du das PDF in die Seitenleiste ziehst; aus einem ZIP eine Seite je PDF) oder **Als Notizbuch zum Beschriften**. Mit der Quelle **GoodNotes** entstehen ohne Rückfrage Notizbücher.

Dabei gilt:

- **Mehrere PDFs** ergeben mehrere Notizbücher. **Ordner** im ZIP (etwa die Ordner der Sicherung) werden zu übergeordneten Seiten; Notizbücher stehen in natürlicher Reihenfolge („Heft 2“ vor „Heft 10“).
- **Handschrift und Hervorhebungen** aus GoodNotes stecken im PDF und bleiben scharf, sind in Flowplan aber Teil des Hintergrunds: Du kannst darüber weiterschreiben, die alten Striche aber nicht einzeln verschieben oder radieren.
- **Suche:** Der Text des PDFs – getippter Text und, wenn GoodNotes ihn mit exportiert, die erkannte Handschrift – wird wie bei jedem PDF indiziert (die ersten 200 Seiten je PDF). Neue Handschrift in Flowplan wird auf iPhone und iPad [erkannt](/notebooks#handschrift-erkennen-iphone-und-ipad).
- **Grenzen:** bis zu 500 Seiten je PDF (weitere Seiten nennt die Vorschau und lässt sie aus), 1000 Blätter je Notizbuch, ein PDF oder ZIP bis 100 MB. Beschädigte oder mit Passwort geschützte PDFs und andere Dateien im ZIP werden übersprungen und in der Vorschau genannt.
- Notizbücher entstehen nur beim Import **als Seiten**, nicht als neue Datenbank.

**Das GoodNotes-Format (`.goodnotes`)** und Sicherungen in diesem Format kann Flowplan nicht lesen: Es ist ein eigenes, nicht offengelegtes Format, das sich zwischen den GoodNotes-Versionen ändert. Flowplan erkennt solche Dateien und sagt, was zu tun ist – exportiere das Notizbuch als PDF oder stelle die automatische Sicherung auf PDF um. Liegen in einem ZIP `.goodnotes`-Dateien neben PDFs, werden die PDFs importiert und die übrigen in der Vorschau aufgeführt.

Auch PDFs aus anderen Notiz-Apps wie Notability, Noteshelf oder OneNote werden so zu Notizbüchern.
