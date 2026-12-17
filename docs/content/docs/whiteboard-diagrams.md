---
keywords: Mindmap, Flussdiagramm, UML, BPMN, Mermaid, PlantUML, Excalidraw, draw.io, Wireframe, Roadmap, Stammbaum, Organigramm, Relationen
---

# Diagramme, Mindmaps und Prototypen

Auf dem Whiteboard: Mindmaps mit Ein- und Ausklappen, Formenbibliotheken für Flussdiagramme und Netzwerke, Mermaid, PlantUML, Excalidraw und draw.io, Wireframes und Roadmaps.

## Mindmaps {since=0.15.1}

Eine Mindmap ist ein Baum aus Themen: in der Mitte das **zentrale Thema**, daran die Hauptäste und deren Unterthemen. Flowplan setzt jedes Thema selbst an seinen Platz und zeichnet die Linien – du schreibst nur. Ein Board kann mehrere Mindmaps enthalten.

### Mindmap anlegen

- **Neue Seite** → **Mindmap** legt ein Whiteboard an, das mit einer Mindmap beginnt.
- Auf einem bestehenden Board fügt **Mindmap** unter **+** eine neue Mindmap in der Mitte der Ansicht ein.

Die Mindmap beginnt mit dem zentralen Thema, ausgewählt und zum Schreiben bereit: Tippe einfach los, der Text ersetzt „Zentrales Thema“. Ein kurzer Hinweis („Tab: Unterthema · Enter: weiteres Thema“) begleitet die ersten Themen.

### Mit der Tastatur

Ist ein Thema ausgewählt:

| Taste | Wirkung |
| --- | --- |
| <kbd>Tab</kbd> | Neues Unterthema, gleich zum Beschriften. Ein eingeklappter Ast klappt dabei auf |
| <kbd>Enter</kbd> | Neues Thema direkt darunter (Geschwister). Am zentralen Thema ein neuer Hauptast |
| <kbd>⇧</kbd> <kbd>Tab</kbd> oder <kbd>⌥</kbd> + Pfeil zur Mitte | Eine Ebene höher: Das Thema wird Geschwister seines bisherigen Elternthemas, direkt darunter |
| <kbd>⌥</kbd> + Pfeil nach außen | Eine Ebene tiefer: Das Thema wird letztes Unterthema des Geschwisters davor |
| <kbd>⌥</kbd> <kbd>↑</kbd> / <kbd>⌥</kbd> <kbd>↓</kbd> | Mit dem Geschwister davor oder danach tauschen |
| <kbd>Leertaste</kbd> | Ein- oder ausklappen |
| Pfeiltasten | Zum benachbarten Thema, so wie die Mindmap auf dem Bildschirm steht |
| Buchstabe oder Zeichen | Text bearbeiten und ersetzen |
| <kbd>F2</kbd> oder Doppelklick | Text bearbeiten, der bisherige bleibt |
| <kbd>Entf</kbd> oder <kbd>⌫</kbd> | Den ganzen Ast löschen |

Auf Ästen rechts ist „nach außen“ <kbd>→</kbd>, auf Ästen links <kbd>←</kbd>. Ein Ast wechselt die Ebene immer als Ganzes.

Beim Schreiben übernimmt <kbd>Enter</kbd> den Text, <kbd>⇧</kbd> <kbd>Enter</kbd> beginnt eine neue Zeile, <kbd>Tab</kbd> übernimmt den Text und legt ein Unterthema an, <kbd>Esc</kbd> verwirft ihn. Ein neues Thema, das leer bleibt, verschwindet wieder, und die Auswahl kehrt dorthin zurück, wo du angefangen hast.

Alles geht auch ohne Tastatur: über die Leiste der Mindmap (Unterthema, Thema darunter, sichtbare Ebenen, Rückgängig, Wiederholen, Zentrieren) und das Kontextmenü.

### Ein- und ausklappen

Jedes Thema mit Unterthemen hat auf der Seite seiner Äste einen kleinen Knopf zum Ein- und Ausklappen. Eingeklappt zeigt er, wie viele Themen darunter verborgen sind. **Zeigen: 1 Ebene / 2 Ebenen / Alles** klappt die ganze Mindmap auf einmal bis zu dieser Tiefe auf. Wird das ausgewählte Thema verborgen, geht die Auswahl auf das nächste sichtbare Thema darüber.

Wer das Board bearbeiten darf, klappt für alle ein; wer es nur ansieht, klappt nur auf dem eigenen Bildschirm ein. Ein Suchtreffer, ein Link auf ein Element oder ein Kommentar in einem eingeklappten Ast klappt ihn für dich auf.

### Kontextmenü und Tastenkürzel

Ein Rechtsklick auf ein Thema wählt es aus und öffnet ein Menü: Bearbeiten, Unterthema oder Thema darunter hinzufügen, Ebene höher oder tiefer, nach oben oder unten verschieben, Ein- und ausklappen, **Nur dieses Thema löschen** und Ast löschen. Jeder Eintrag zeigt sein Tastenkürzel; was nicht geht, ist ausgegraut. Auf der freien Fläche bietet das Menü die sichtbaren Ebenen, Zentrieren, Rückgängig, Wiederholen und die Tastenkürzel. Es öffnet sich auch mit der Menütaste, <kbd>⇧</kbd> <kbd>F10</kbd> oder langem Drücken.

**Tastenkürzel** unten rechts (oder <kbd>⌘</kbd> <kbd>/</kbd>) blendet alle Tasten in einer Spalte neben der Mindmap ein, ohne sie zu verdecken – du kannst weiterarbeiten.

### Löschen und rückgängig

<kbd>Entf</kbd> löscht ein Thema mit allen Unterthemen, ohne Rückfrage; ein Hinweis „Ast gelöscht (N Themen)“ bietet **Rückgängig**. **Nur dieses Thema löschen** im Kontextmenü entfernt nur das Thema, seine Unterthemen rücken an seine Stelle. Das zentrale Thema zu löschen, löscht die ganze Mindmap. Gesperrte Themen lassen sich nicht bearbeiten, verschieben oder löschen, auch nicht als Teil eines Astes.

++⌘ Z++ nimmt jeweils einen ganzen Schritt zurück: ein neues Thema samt seinem ersten Text, einen verschobenen oder gelöschten Ast, ein „Zeigen: N Ebenen“. Rückgängig betrifft nur deine eigenen Änderungen.

### Zweige an freien Formen

Die bisherigen Zweige funktionieren weiter wie gewohnt: Einen Zettel, eine Form oder einen Text auswählen und <kbd>Tab</kbd> drücken: Rechts entsteht ein verbundener Zweig, der sofort beschriftet werden kann. <kbd>Tab</kbd> am neuen Zweig verzweigt weiter, ++⌥ Enter++ legt ein Geschwister an. Die Mindmap ordnet sich dabei selbst: Zweige stehen rechts neben ihrem Elternteil, gleichmäßig verteilt und mittig ausgerichtet. **Mindmap anordnen** in der Leiste eines Elements ordnet den ganzen Baum neu. Tippen auf einem ausgewählten Zettel beginnt direkt mit dem Schreiben.

Solche Zweige sind normale Formen mit Verbindungslinien: Du kannst sie frei verschieben und gestalten, sie kennen aber kein Ein- und Ausklappen und keine Ebenen. Dasselbe gilt für Mindmaps aus der Whiteboard-Vorlage, aus „Mit KI erstellen“ und aus Mermaid oder PlantUML. Bestehende Mindmaps bleiben, wie sie sind.

## Diagramme: Formenbibliotheken

**Formenbibliothek** unter **+** (oder **Weitere Formen …** im Formmenü) öffnet ein durchsuchbares Seitenfeld, auf dem Telefon als Blatt von unten. Ein Klick oder <kbd>Enter</kbd> legt die Form in die Mitte der Ansicht, oder du ziehst sie an die gewünschte Stelle; Pfeiltasten wandern durch die Formen. Gesucht wird auf Deutsch und Englisch („Raute“, „decision“, „Gateway“ …). Die Bibliothek bleibt offen, wenn du zu einer anderen Seite wechselst und zurückkommst – mit der gewählten Kategorie und an derselben Stelle; die Suche beginnt leer. Auf dem Telefon öffnet sie sich nicht von selbst. {since=0.14.0}

| Bibliothek | Formen |
| --- | --- |
| Flussdiagramm | Prozess, Entscheidung, Start/Ende, Daten, Dokument(e), vordefinierter Prozess, manuelle Eingabe und Operation, Datenbank, Vorbereitung, Verzögerung, Anzeige, Verbindungsstelle, Seitenverbinder, interner Speicher, Zusammenführung, Schleifengrenze, Anmerkung |
| BPMN | Start-, Zwischen-, End-, Zeit- und Nachrichtenereignis, Aufgabe, Teilprozess, Benutzer- und Serviceaufgabe, exklusives, paralleles und inklusives Gateway, Datenobjekt, Datenspeicher, Pool, Lane, Gruppe |
| UML | Klasse (mit Abschnitten), Schnittstelle, Aufzählung, Akteur, Anwendungsfall, Komponente, Paket, Notiz, Lebenslinien, Aktivierung, Start- und Endknoten, Zustand, Verzweigung, Gabelung, Knoten, kombiniertes Fragment |
| ER-Diagramm | Entität mit Attributzeilen, schwache Entität, Beziehung, (Schlüssel-, mehrwertiges) Attribut |
| Organigramm | Person, Team, offene Stelle |
| Netzwerk | Server, Datenbankserver, Internet, Firewall, Router, Switch, Laptop, Arbeitsplatz, Smartphone, Tablet, Benutzer, WLAN, Drucker, Web |
| Cloud-Architektur | Rechenleistung, Objektspeicher, verwaltete Datenbank, Warteschlange, Funktion, CDN, Lastverteiler, Container, API-Gateway, Cache, Überwachung, Geheimnisse, virtuelles Netzwerk, Ereignisse |
| Wireframes | Browser-, Smartphone- und Tablet-Rahmen, Dialog, Schaltflächen, Eingabe- und Suchfeld, Kontrollkästchen, Optionsfeld, Schalter, Auswahlliste, Reiter, Navigationsleiste, Karte, Liste, Bild- und Symbolplatzhalter, Avatar, Text, Schieberegler, Fortschrittsbalken |

Alle Formen sind Vektorgrafiken, übernehmen Füllung, Linienfarbe und -stärke aus der Leiste, lassen sich verbinden und erscheinen genauso im SVG-, PNG- und Markdown-Export. Doppelklick bearbeitet den Text; bei Klassen und Entitäten trennt eine Zeile `--` die Abschnitte (Name, Attribute, Methoden). Die Cloud-Symbole sind neutrale, eigens für Flowplan gezeichnete Symbole – keine Logos oder Symbolsätze von AWS, Azure oder Google Cloud.

**Linienenden**: Bei ausgewählten Verbindungslinien wählst du Anfang und Ende getrennt: Pfeil, offener Pfeil, Dreieck (Vererbung), Raute (Aggregation), gefüllte Raute (Komposition), Kreis, Punkt, Kreuz und die Krähenfuß-Enden für ER-Diagramme (eins, genau eins, null oder eins, viele, eins oder viele, null oder viele).

**Andocken**: Während du eine Verbindungslinie oder eines ihrer Enden ziehst, hebt das Board das Element hervor, an dem das Ende haften wird, und ein Punkt zeigt die genaue Stelle auf seinem Rand oder Port. Ohne Hervorhebung bleibt das Ende frei liegen. Enden sitzen auf dem Umriss – bei Kreisen und Rauten auf der Rundung bzw. Kante. Gewinkelte Linien verlassen und treffen Formen rechtwinklig, der Pfeil zeigt in die Form. {since=0.13.4} Mit dem Werkzeug **Verbindungslinie** siehst du das schon vor dem Drücken: Über einer Form zeigt das Board, wo der Anfang andocken wird – ein gefüllter Punkt an einer Seite (fest) oder ein leerer Punkt in der Mitte (schwebend). {since=0.14.0}

**Feste und schwebende Enden**: Lässt du ein Linienende nahe einer Seite einer Form los, dockt es fest an – es behält seine Stelle auf dieser Seite, wenn du Formen verschiebst oder ihre Größe änderst, und die Mitte einer Seite fängt es, sobald es in ihre Nähe kommt (der Punkt ist dann gefüllt, die Mitten sind markiert). Lässt du es in der Mitte der Form los, schwebt das Ende und nimmt wie bisher die Stelle des Umrisses, die zum anderen Ende zeigt. **Andocken: Fest / Schwebend** in der Leiste einer ausgewählten Verbindungslinie schaltet ihre Enden um. Neue Linien zwischen Flussdiagramm- und BPMN-Formen docken fest an den zugewandten Seiten an; bestehende Linien bleiben, wie sie sind. Importierte draw.io- und Excalidraw-Diagramme behalten die Stellen, an die ihre Pfeile geheftet sind, JSON-Canvas-Dateien die Seiten. {since=0.13.4}

**Verbundene Formen**: Eine ausgewählte Form oder ein Notizzettel zeigt kleine Pfeile an allen vier Seiten. Ein Klick auf einen legt auf dieser Seite eine Form derselben Art und Größe an, fest verbunden – liegt dort schon etwas, rückt sie weiter hinaus –, und du kannst gleich ihren Text tippen. Ziehst du von einem Pfeil auf eine andere Form, verbindest du beide; lässt du auf freier Fläche los, wählst du dort eine Form: nach BPMN-Formen Aufgabe, Gateway, Zwischen- und Endereignis, nach Flussdiagramm-Formen Prozess, Entscheidung und Start/Ende, sonst die zuletzt benutzten Arten. Mit der Tastatur: ++⌥ →++ (oder eine andere Pfeiltaste) auf der ausgewählten Form. Ein ++⌘ Z++ nimmt es zurück. {since=0.13.4}

## Automatisch anordnen

Mehrere verbundene Formen auswählen → **Automatisch anordnen** → **Von oben nach unten** oder **Von links nach rechts**. Flowplan ordnet das Diagramm in Ebenen an (mit möglichst wenig Kreuzungen), die linke obere Ecke bleibt, wo sie war, und die Verbindungslinien bleiben angeheftet. Ein ++⌘ Z++ macht alles auf einmal rückgängig. Gesperrte Elemente bleiben stehen.

## Relationen als Diagramm {since=0.14.2}

Aus verknüpften Einträgen einer Datenbank wird ein Diagramm auf dem Board – etwa ein **Stammbaum** (Eltern, Kinder, Partner), ein **Organigramm** („Berichtet an“) oder ein Baum von Abhängigkeiten („Hängt ab von“).

::: steps

1. **Relationen als Diagramm …** unter **+** wählen. Ist eine Eintragskarte ausgewählt, ist sie gleich der Start.
2. Sonst Datenbank und Start-Eintrag wählen.
3. Die [Relationen](/properties-and-formulas#relationen) ankreuzen, denen Flowplan folgen soll, und für jede die Richtung: **führt nach oben** (Eltern, Vorgesetzte), **führt nach unten** (Kinder) oder **daneben** (Partner). Flowplan schlägt die Richtung nach dem Namen vor.
4. **Ebenen nach oben** und **nach unten** (je 0 bis 5), die **Anordnung** (Baum von oben nach unten oder von links nach rechts) und ob die Linien den Namen der Relation tragen → **Einfügen**.

:::

Die Einträge kommen als Eintragskarten, die aktuell bleiben, in einen Rahmen mit dem Namen des Start-Eintrags. Verbindungslinien zeigen die Relationen, jede Relation in einer eigenen Farbe: von oben nach unten mit Pfeil, Partner gestrichelt. Vom Start geht es nach oben zu den Vorfahren und nach unten zu den Nachkommen, nicht zu Geschwistern oder Cousins; Einträge daneben werden gezeigt, aber nicht weiterverfolgt. Eine Relation in nur eine Richtung genügt: Wer den Start als Elternteil nennt, erscheint als Kind darunter. Bei einer Relation in beide Richtungen steht jede Verbindung einmal da, auch wenn du beide Seiten ankreuzt. Jeder Eintrag erscheint nur einmal, auch bei Kreisen; Relationen in andere Datenbanken lassen sich genauso verfolgen.

Du siehst nur Einträge, die du lesen darfst. Ausgeblendete Eigenschaften werden nicht verfolgt, und ein verborgener Eintrag dient auch nicht als Zwischenschritt. Höchstens 200 Einträge: Sind es mehr, zeigt Flowplan die 200 nächsten und sagt es – mit weniger Ebenen oder Relationen siehst du alles.

Ist der Rahmen ausgewählt, stehen in seiner Leiste:

- **Aktualisieren** holt neu verknüpfte Einträge und fehlende Verbindungen dazu. Was du verschoben hast, bleibt, wo es ist; Neues kommt daneben, der Rahmen wächst mit. Entfernt wird nichts – Karten, deren Relation nicht mehr besteht, löschst du selbst.
- **Neu anordnen** ordnet alle Einträge des Diagramms neu an.
- **Bearbeiten …** ändert Start, Relationen, Ebenen und Anordnung.

## Mermaid und PlantUML importieren

Füge Mermaid- oder PlantUML-Text einfach auf dem Board ein (++⌘ V++), zieh eine `.mmd`- oder `.puml`-Datei darauf oder wähle **Mermaid/PlantUML importieren …** unter **+**. Daraus werden bearbeitbare Formen und Verbindungslinien, automatisch angeordnet:

- **Mermaid**: `flowchart`/`graph` (mit Formen, Beschriftungen, Untergraphen als Rahmen), `sequenceDiagram`, `classDiagram`, `erDiagram` (mit Krähenfüßen), `stateDiagram`, `mindmap`.
- **PlantUML**: Aktivitätsdiagramme (`start`, `:Aktion;`, `if`/`else`, `while`, `fork` …), Sequenz-, Klassen-, Anwendungsfall- und Komponentendiagramme sowie `@startmindmap`.

Alles wird auf deinem Gerät gelesen – kein PlantUML-Server, kein Java. Der Dialog zeigt vorab, was erkannt wurde. Zeilen, die Flowplan nicht versteht, werden übersprungen und mit Zeilennummer aufgelistet; reine Gestaltung (`style`, `skinparam`, Themes) wird stillschweigend ignoriert. Grenzen: 100.000 Zeichen, 400 Formen, 800 Verbindungen, 40 Teilnehmer im Sequenzdiagramm, Dateien bis 200 KB.

**Als Mermaid kopieren** (im Exportmenü) kopiert die ausgewählten Formen samt Verbindungen – oder das ganze Board – als Mermaid-Flussdiagramm in die Zwischenablage, etwa für ein Mermaid-Diagramm in einem Dokument.

## Excalidraw und draw.io importieren

Über **Importieren …** unter **+** – oder indem du die Datei aufs Board ziehst – übernimmst du Zeichnungen aus:

- **Excalidraw** (`.excalidraw`),
- **draw.io / diagrams.net** (`.drawio`, `.xml`, auch komprimiert und mit mehreren Seiten) sowie **SVG-Exporte von draw.io** mit eingebettetem Diagramm.

Formen, Texte, Pfeile mit ihren Verbindungen und Beschriftungen, Freihandstriche, Rahmen, Farben, Linienstärken, Strichelungen und Drehungen werden zu Whiteboard-Elementen. Mehrere draw.io-Seiten landen nebeneinander, jede in einem eigenen Rahmen. Was Flowplan nicht kennt (Schablonen, Einbettungen, externe Bilder), wird zu einer Notiz mit seinem Text. Eingebettete Bilder (PNG, JPEG, GIF, WebP) werden als Dateien der Seite gespeichert und zählen zum Speicherkontingent.

- Ziehst du eine solche Datei in ein **Dokument**, entsteht darunter ein neues Whiteboard, das gleich eingebettet wird.
- Im **ZIP-Import** (siehe [Importieren](/import-export-versions#importieren)) werden `.excalidraw`- und `.drawio`-Dateien zu Whiteboard-Seiten.
- Grenzen: 20 MB je Datei (30 MB entpackt), 3.000 Elemente, 50 Seiten. Flowplan lädt beim Import nichts aus dem Internet; Texte werden als reiner Text übernommen.

Zeichnungen des Obsidian-Plugins Excalidraw (`.excalidraw.md`, auch komprimiert) werden im ZIP- und Obsidian-Import ebenfalls zu Whiteboards, siehe [Von Obsidian](/migrate-notes). {since=0.13.3}

## Wireframes und klickbare Prototypen

Mit den Wireframe-Formen skizzierst du Bildschirme, am besten je Bildschirm einen **Rahmen** (z. B. mit dem Smartphone-Rahmen darin). Wähle ein Element aus – eine Schaltfläche, eine Form, einen Zettel – und stelle in der Leiste **Bei Klick → Rahmen** ein, oder **Bei Klick → zurück**. Ein kleines Pfeilsymbol am Element zeigt die Verknüpfung.

**Prototyp abspielen** (erscheint, sobald es Rahmen gibt) zeigt den ausgewählten Rahmen – oder den ersten – bildschirmfüllend. Klicks auf verknüpfte Elemente wechseln den Bildschirm; ein Klick daneben oder der Knopf **Klickbare Stellen zeigen** hebt kurz alle klickbaren Stellen hervor. **Zurück** (<kbd>←</kbd>), **Neu starten** (<kbd>Pos1</kbd>) und <kbd>Esc</kbd> zum Beenden. Verknüpfte Elemente sind auch per Tastatur erreichbar (<kbd>Tab</kbd>, <kbd>Enter</kbd>).

Beim Kopieren, Duplizieren und Einfügen zeigen Verknüpfungen auf die mitkopierten Rahmen; Archive und Exporte behalten sie.

## Zeitleisten (Roadmaps)

**Zeitleiste** unter **+** (oder in der Formenbibliothek unter „Planung“) legt eine Roadmap mit Zeitskala, Spuren und Balken an. Ist die Zeitleiste ausgewählt, verschiebst du Balken direkt auf dem Board – auch in eine andere Spur – und ziehst an ihren Enden, um Beginn oder Ende zu ändern. Eine rote Linie markiert heute.

Doppelklick oder **Zeitleiste bearbeiten** öffnet die Einstellungen: Titel, Skala (**Wochen**, **Monate**, **Quartale**), Zeitraum (bis etwa drei Jahre), Heute-Markierung, Spuren und Balken mit Titel, Spur, Daten und Farbe (bis 40 Spuren und 400 Balken).

Als **Quelle** kannst du statt eigener Balken eine **Datenbank** wählen: Die Einträge mit Datum werden zu Balken (Beginn, optional Ende), eine Auswahl-Eigenschaft liefert die Spuren. Die Zeitleiste ist live: Sie zeigt den aktuellen Stand, und wer die Einträge bearbeiten darf, verschiebt mit einem Balken die Daten des Eintrags (eine Uhrzeit bleibt erhalten). Jede Person sieht nur die Einträge, die sie in der Datenbank lesen darf; die Einträge werden nicht im Board gespeichert und erscheinen deshalb nicht in Exporten oder der Suche des Boards.
