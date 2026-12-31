---
keywords: Block, Griff, Blockmenü, verschieben, ziehen, auswählen, duplizieren, einrücken, Textrichtung, Tabs, Reiter, Inhaltsverzeichnis, Unterseiten, Zuletzt geändert, Status-Badge
new: mehrere-bloecke-auswaehlen 2026-11-13
new: bloecke-am-handy-verschieben 2026-12-18
---

# Blöcke bearbeiten

Jeder Block hat links einen Griff: Daran ziehst du ihn an eine andere Stelle, ein Klick öffnet das Blockmenü zum Umwandeln, Färben, Duplizieren und Verschieben. Mehrere Blöcke wählst du mit der Maus oder der Tastatur auf einmal aus.

**Mehr zum Thema:** [Dokumente und Editor](/documents) · [Formatieren, Hinweise und Beschriftungen](/formatting) · [Tastenkürzel](/keyboard-shortcuts#im-dokument)

## Griff und Ziehen

Links neben einem Block erscheinen **+** und ein Griff (`⋮⋮`) – damit die Seite ruhig bleibt, nur am Block unter dem Mauszeiger (irgendwo in seiner Zeile, auch im Rand links davon); beim Tippen verschwinden sie, bis du die Maus wieder bewegst. Der Griff steht dort, wo der Text des Blocks beginnt, bei einem eingerückten Absatz also direkt neben dem Text. Auch Blöcke in aufklappbaren Blöcken, Hinweisen und Zitaten haben einen eigenen Griff; der Kasten selbst behält seinen. Bei Hinweisen und Zitaten steht der Griff des Kastens zugleich für seine erste Zeile, weitere Absätze darin haben eigene Griffe. {since=0.9.6} Ein [Besprechungsblock](/meetings) hat einen Griff in seiner Titelzeile für den ganzen Block; die Blöcke in seiner Zusammenfassung behalten ihre. Blöcke in einem zugeklappten Block haben keinen Griff, bis er aufgeklappt ist. Mit der Tastatur erreichst du die Griffe weiterhin (<kbd>Tab</kbd> außerhalb des Textes); ein Griff mit Tastaturfokus ist immer sichtbar und umrandet. Auf Touch-Geräten hat jeder Block einen blassen Griff, groß genug zum Antippen, der des Blocks mit dem Cursor ist kräftiger ([am Handy](#bloecke-am-handy-verschieben)). {since=0.16.0} Leere Absätze haben keinen Griff, solange der Cursor nicht darin steht. Wer alle Griffe sehen möchte, schaltet **Einstellungen → Darstellung & Sprache → Editor → Griffe immer anzeigen** ein (auf diesem Gerät). Im Lesemodus und auf gesperrten Seiten gibt es keine Griffe.

- **+** fügt darunter einen leeren Block ein und öffnet gleich das [Blockmenü mit /](/documents#das-blockmenue-mit); mit gedrückter <kbd>⌥</kbd>/<kbd>Alt</kbd> darüber. Das geht unter jedem Block, auch unter Tabellen, Bildern, Einbettungen und Spalten. Blöcke in Spalten haben kein eigenes **+** – dort gehen <kbd>Enter</kbd> und `/`. {since=0.9.6}
- **Ziehen** am Griff zeigt eine Einfügelinie – auch in Hinweise, Zitate oder Spalten hinein. Wie weit links oder rechts du ziehst, bestimmt die Ebene: Nach rechts über einem Listenpunkt wird der Block sein Unterpunkt (die Linie rückt ein), nach links landet er eine Ebene höher – so verschachtelst du Listen und ziehst Blöcke in aufklappbare Blöcke hinein oder heraus. Der Block, der das Abgelegte aufnimmt – Listenpunkt, Liste, aufklappbarer Block, Hinweis, Zitat oder Spalte –, ist beim Ziehen leicht hinterlegt. Am linken oder rechten Rand eines Blocks entstehen Spalten. Mit gedrückter <kbd>⌥</kbd>/<kbd>Alt</kbd> beim Loslassen wird eine **Kopie** eingefügt, das Original bleibt.

Listenpunkte und Aufgaben bleiben beim Verschieben, was sie sind: Außerhalb ihrer Liste bilden sie eine eigene Liste derselben Art, ein nummerierter Punkt behält seine Nummer. Direkt neben einer passenden Liste werden sie Teil davon; in einer anderen Listenart passen sie sich an. In eine Liste abgelegte Blöcke landen auf der Ebene der Einfügelinie, ohne leere Punkte: Absätze werden Listenpunkte, andere Blöcke wie Tabellen gehören zum Punkt davor.

++⌘ ⇧ ↑/↓++ verschiebt den aktuellen Block unter seinen Nachbarn. {since=0.11.5} Listenpunkte und Aufgaben wandern mit ihren Unterpunkten: Am Anfang oder Ende ihrer Liste verlassen sie sie und gehen am nächsten Block vorbei – Absatz, Überschrift oder eine andere Liste –, an eine Liste derselben Art schließen sie sich an. So schiebst du eine Aufgabe etwa aus „Backlog“ hinauf in den Abschnitt darüber. Ein Unterpunkt wandert am Rand seiner Liste in die Unterpunkte des vorigen oder nächsten Punkts; seine Ebene änderst du mit <kbd>Tab</kbd>/++⇧ Tab++. Status, Fälligkeit und Kommentare bleiben erhalten. Jede Blockaktion lässt sich einzeln rückgängig machen.

**Zwischen zwei Blöcken ohne Text** (etwa einer Tabelle und einem Bild) genügt ein Klick in den Zwischenraum oder an die Kante. Mit der Tastatur gehst du mit den Pfeiltasten bis zur blinkenden Linie und tippst los oder drückst <kbd>Enter</kbd>. <kbd>Enter</kbd> auf einem ausgewählten Bild fügt darunter einen Absatz ein. Das **+** der [Werkzeugleiste](/formatting#text-formatieren) über dem Text fügt den gewählten Block unter dem aktuellen ein – nur in einem leeren Absatz ersetzt es ihn. Umwandeln kannst du einen Block mit **Umwandeln in …** im Blockmenü. {since=0.9.6}

## Blockmenü

Ein Klick auf den Griff wählt den Block aus und öffnet das **Blockmenü** (am Handy von unten). <kbd>Esc</kbd> schließt das Menü, der Block bleibt [ausgewählt](#mehrere-bloecke-auswaehlen). {since=0.9.6} Mit der Maus öffnet es sich links vom Griff, damit der Block sichtbar bleibt; nur wenn links kein Platz ist, rechts davon. Oben steht, was für ein Block es ist, darüber ein **Suchfeld**: Tippen filtert alle Aktionen und Blocktypen, auch die unter **Mehr**, <kbd>Enter</kbd> führt den ersten Treffer aus. Mit der Maus öffnen sich Untermenüs seitlich – weiter links oder, wenn dort kein Platz ist, über dem Menü, nie über dem Block; am Handy an Ort und Stelle. Neben den Einträgen stehen ihre Tastenkürzel.

- **Umwandeln in …** – Text, Überschrift 1–4, Aufzählung, nummerierte Liste, Aufgabenliste, [aufklappbarer Block](/documents#aufklappbare-bloecke), aufklappbare Überschrift 1–4, Zitat, Hinweis, Code, Formel, **Seite** (der Block wird eine Unterseite, ein Link darauf bleibt stehen; im Text eines Eintrags liegt sie unter dem Eintrag {since=0.17.1}) oder **2, 3 oder 4 Spalten** {since=0.17.2}; Listenpunkte werden zum aufklappbaren Block mit ihren Unterpunkten als Inhalt, Zitate und Hinweise lassen sich auflösen
  **Text** auf einer Aufgabe oder einem Listenpunkt nimmt ihn aus der Liste: Die Liste wird um ihn herum geteilt, die übrigen Punkte bleiben, wie sie sind, Unterpunkte bleiben als Liste darunter. {since=0.11.5}
- **Farbe** – Text- oder Hintergrundfarbe für den ganzen Block (siehe [Blockfarben](/formatting#blockfarben))
- **Hinweistyp** (Hinweise) und **Anzeige** (PDFs, verknüpfte Datenbanken, siehe unten)
- **Kommentieren**, **Duplizieren** (++⌘ D++), **Link zum Block kopieren** und **Verschieben** (nach oben, nach unten oder mit **Verschieben nach …** an den Anfang, unter jeden Block der Seite oder ans Ende {since=0.16.0})
- **Mehr** – **Textrichtung**, **Einrücken**, **Ausrücken**, **Kopieren** (++⌘ C++), **Ausschneiden** (++⌘ X++), **Block darunter einfügen**, **Block darüber einfügen**, **KI fragen** und **Mehrere auswählen** (der Auswahlmodus auf Touch-Geräten), dazu passend zum Block **Symbol**, **Breite**, Beschriftung und Dateiversionen {since=0.17.2}
- **Löschen** – immer als Letztes

### Neue Datenbank in der Seite {since=0.17.0}

`/datenbank` legt eine Datenbank an, ohne dass du die Seite verlässt: als **Tabelle**, **Board** oder **Kalender**. Sie steht sofort da, der Cursor im Titel; <kbd>Enter</kbd> führt darunter weiter. Die Datenbank ist eine Unterseite dieser Seite, hier zeigt sie eine [verknüpfte Datenbank](/views#verknuepfte-datenbanken). Rückgängig entfernt nur den Block, die Datenbank bleibt. **Datenbank verknüpfen** hat dafür **Neu erstellen**. Das geht mit Verbindung und dort, wo du Seiten anlegen darfst, nicht in Vorlagen.

### Verknüpfte Datenbanken: Kompakt und Volle Breite {since=0.13.0}

Das Blockmenü einer [verknüpften Datenbank](/views#verknuepfte-datenbanken) hat unter **Anzeige** diese Schalter: {since=0.17.2}

- **Kompakt** blendet den Kopf (*Verknüpfte Datenbank · Quelle ↗*) und die Leiste der Ansicht aus – Ansichten, Filter, Sortierung, Gruppierung, Eigenschaften, Suche, KI, Export, **Neu** und **⋯**. Alle, die die Seite lesen, sehen nur die Einträge, etwa als saubere Liste zum Einsprechen; Einträge öffnen sich wie bisher. Wer die Seite bearbeitet, erreicht die Optionen über einen kleinen Griff oben rechts im Block – er erscheint beim Darüberfahren und mit <kbd>Tab</kbd>, auf Touch-Geräten immer. Dort und im Blockmenü gibt es **Suchen**, und dort schaltest du **Kompakt** wieder aus. Auf veröffentlichten Seiten fehlen Titelzeile und Suchfeld der Tabelle.
- **Ohne Rahmen** {since=0.16.0} blendet nur den Rahmen um den Block aus: Kopf, Ansichten und Leiste bleiben, die Ansicht steht bündig mit dem Text darum. Kompakte Blöcke haben ohnehin keinen Rahmen, dort fehlt der Schalter.
- **Volle Breite** zieht den Block über die ganze Breite des Fensters, auch wenn die Seite selbst normal breit ist; Kommentare und ein offenes Inhaltsverzeichnis behalten ihren Platz. Auf Telefonen bleibt der Block in der Textspalte.

Die Schalter gehören zum Block: Kopieren, Duplizieren, Seitenkopien, Vorlagen und das Archiv behalten sie. Den Block selbst löschst du wie jeden anderen, mit <kbd>Entf</kbd> oder **Löschen** im Blockmenü; die Quelle bleibt. {since=0.16.0}

## Mehrere Blöcke auswählen

Mit der Maus ziehst du aus dem Rand oder einer freien Stelle ein **Rechteck** auf: Jeder Block, den es berührt, wird ausgewählt und hellblau hinterlegt. <kbd>Esc</kbd> in einem Block oder ein Klick auf seinen Griff wählt ihn aus (nach dem Klick schließt <kbd>Esc</kbd> zuerst das Blockmenü, die Auswahl bleibt). ++↑++/++↓++ wählen den Block davor oder danach, ++⇧ ↑++/++⇧ ↓++ oder ++⇧++-Klick auf einen Griff erweitern die Auswahl, ++⌘ A++ (++Strg A++) wählt alle Blöcke. Im Text wählt das erste ++⌘ A++ den Text des Blocks, das zweite alle Blöcke. {since=0.9.6} Für die Auswahl gelten <kbd>Entf</kbd>, ++⌘ D++ (duplizieren), ++⌘ ⇧ ↑/↓++ (verschieben), <kbd>Tab</kbd>/++⇧ Tab++ (einrücken), ++⌘ C++/++⌘ X++/++⌘ V++ (Blöcke kopieren, ausschneiden, dahinter einfügen) und `/` (Blockmenü für alle); Ziehen an einem ihrer Griffe verschiebt alle. Kopierte oder ausgeschnittene Blöcke kommen beim Einfügen wieder als Blöcke an, auch in einer anderen Seite; andere Apps erhalten den Text, Listen mit einer Zeile je Punkt (`-`, `1.`, `[ ]`). Ein Klick in den Text oder <kbd>Esc</kbd> beendet die Auswahl; Tippen beendet sie auch und schreibt am Ende des Textes weiter, <kbd>Enter</kbd> setzt den Cursor dorthin. {since=0.17.1}

Auf Touch-Geräten startet **Mehrere auswählen** im Blockmenü unter **Mehr** den **Auswahlmodus**: Kreise stehen statt der Griffe, ein Tipp wählt einen Block aus, ein weiterer erweitert die Auswahl bis dorthin; sind alle Punkte einer Liste gewählt, gilt die ganze Liste. Die Leiste unten verschiebt, kopiert, dupliziert, verschiebt an eine andere Stelle oder löscht die Auswahl, **⋯** hat den Rest des Blockmenüs, darunter **Ausschneiden**. {since=0.9.6} **Fertig** oder <kbd>Esc</kbd> beendet den Modus.

## Blöcke am Handy verschieben {since=0.16.0}

Ohne Maus und ohne Tastatur geht es so:

- **Griff antippen:** Jeder Block zeigt links einen blassen Griff. Ein Tipp wählt den Block und öffnet das Blockmenü, ohne dass die Tastatur aufgeht. **Nach oben** und **Nach unten** unter **Verschieben** lassen das Menü offen, du kannst also mehrmals tippen; der Block bleibt dabei im Bild. {since=0.17.2}
- **Griff halten und ziehen:** Nach einem kurzen Halten hebt sich der Block, die Seite scrollt am oberen und unteren Rand mit – je näher am Rand, desto schneller. Tableiste und Tastatur zählen nicht als Rand. In der iPhone- und iPad-App nimmt die Zurück-Wischgeste vom linken Rand einen gehaltenen Griff nicht mehr weg (mit einer aktuellen App). Spalten legst du am Handy über **Nebeneinander** im Blockmenü an. {since=0.17.0}
- **Verschieben nach …** ebendort listet jede Stelle der Seite: **An den Anfang**, unter jedem Block (Überschriften mit ihrer Ebene) und **Ans Ende**.
- **Blöcke anordnen** (ebendort und im Menü **⋯** der Seite) zeigt alle Blöcke der Seite als kompakte Zeilen mit Art und einer Zeile Text. Halte den Griff rechts kurz und zieh die Zeile an ihren Platz, oder tippe auf ++↑++/++↓++. **Fertig** schließt die Ansicht.

Jedes Verschieben ist ein eigener Schritt zum Rückgängigmachen und erscheint bei allen, die die Seite gerade offen haben, sofort.

## Einrücken

- <kbd>Tab</kbd> am Anfang eines Absatzes oder einer Überschrift rückt ein (bis zu acht Stufen), ++⇧ Tab++ rückt zurück. Steht direkt darüber ein [aufklappbarer Block](/documents#aufklappbare-bloecke), schiebt <kbd>Tab</kbd> den Block stattdessen hinein und ++⇧ Tab++ wieder heraus. Früher eingerückte Zeilen bleiben, wie sie sind.
- **Ohne Tastatur** {since=0.9.8}: Im [Blockmenü](#blockmenue) stehen unter **Mehr** **Einrücken** und **Ausrücken** – sie tun dasselbe wie <kbd>Tab</kbd> und ++⇧ Tab++ und sind ausgegraut, wenn sich nichts bewegen würde. Mit [mehreren ausgewählten Blöcken](#mehrere-bloecke-auswaehlen) (auf Touch-Geräten über **Mehrere auswählen**) rücken alle auf einmal ein, ein Rückgängig holt alle zurück. In der Formatierungsleiste stehen sie immer neben **Liste** und rücken dort genauso ein, im Text wie in Listen ([Listen und Einrücken](/formatting#text-formatieren)). {since=0.12.5}
- <kbd>Backspace</kbd> am Anfang einer eingerückten Zeile nimmt zuerst eine Stufe weg.
- In Listen verschachtelt <kbd>Tab</kbd> den Eintrag unter den vorigen. Im ersten Punkt einer Liste oder Aufgabenliste (auch in einer Liste mit nur einem Punkt) rückt <kbd>Tab</kbd> stattdessen die ganze Liste vom linken Rand ein, bis zu acht Stufen wie ein Absatz; ++⇧ Tab++ in einem Punkt der obersten Ebene einer eingerückten Liste rückt sie zuerst wieder aus, erst am Rand wird ein Punkt zum Absatz. Der erste Unterpunkt einer verschachtelten Liste bleibt, wo er ist. {since=0.13.0} Geht nichts davon, passiert nichts – <kbd>Tab</kbd> verlässt den Text nie. <kbd>Enter</kbd> in einem leeren Listenpunkt rückt nur diesen Punkt eine Ebene höher, eine Ebene pro <kbd>Enter</kbd>; auf der obersten Ebene wird er ein normaler Absatz. <kbd>Enter</kbd> am Ende eines Punkts mit Unterpunkten beginnt einen neuen ersten Unterpunkt. In Codeblöcken fügt <kbd>Tab</kbd> zwei Leerzeichen ein, in Tabellen springt es zur nächsten Zelle. Über die [Blockauswahl](#mehrere-bloecke-auswaehlen) schiebt <kbd>Tab</kbd> auch Codeblöcke und Tabellen in einen aufklappbaren Block.

## Tabs {since=0.9.6}

Mit dem Block **Tabs** legst du Inhalte in Reitern übereinander – etwa Anleitungen für verschiedene Systeme oder Varianten eines Textes. Tippe `/tabs`, um ihn einzufügen. Jeder Tab hat einen Titel und kann beliebige Blöcke enthalten: Absätze, Listen, Tabellen, Bilder, aufklappbare Blöcke und sogar weitere Tabs.

- **Hinzufügen:** **+** rechts in der Tableiste – den Namen tippst du gleich ein.
- **Umbenennen:** Doppelklick auf den Tab oder <kbd>F2</kbd>.
- **Symbol und Textfarbe:** im Menü **⋯** rechts in der Tableiste, für den gerade gezeigten Tab: ein Emoji oder ein Symbol in einer Farbe deiner Wahl, dazu eine der neun Textfarben für den Namen. **Symbol entfernen** und **Standard** nehmen sie wieder weg. {since=0.17.2}
- **Verschieben:** den Tab mit der Maus ziehen oder ++⌘ ⇧ ←++/++⌘ ⇧ →++ (Windows/Linux: <kbd>Strg</kbd>+<kbd>Umschalt</kbd>+<kbd>←</kbd>/<kbd>→</kbd>).
- **Löschen:** <kbd>Entf</kbd> auf dem Tab; **Rückgängig** holt ihn zurück. Der letzte Tab bleibt – den ganzen Block löschst du über sein Blockmenü.
- **Am Handy:** Die Tableiste lässt sich wischen, alle Aktionen stehen im Menü **⋯**.
- **Tastatur:** <kbd>←</kbd>/<kbd>→</kbd>, <kbd>Pos1</kbd> und <kbd>Ende</kbd> wechseln den Tab, <kbd>Enter</kbd> springt in seinen Inhalt.

Welchen Tab du siehst, merkt sich Flowplan für dich auf diesem Gerät. Andere sehen ihren eigenen Tab, und durchs Umschalten entsteht keine neue Version. Ihr könnt gleichzeitig in verschiedenen Tabs schreiben.

**Umwandeln in → Tabs** macht aus markierten Blöcken Tabs: Jede Überschrift beginnt einen neuen Tab. **Umwandeln in → Überschriften mit Inhalt** macht daraus wieder normalen Text.

Beim Drucken, als PDF, in E-Books, im HTML-Export und auf veröffentlichten Seiten stehen alle Tabs untereinander, jeweils mit ihrem Titel als Überschrift; Word, Confluence und Jira bekommen ebenso eine Überschrift pro Tab. Die Textfarbe kommt überall mit, ein Emoji überall außer im PDF-Export, ein Symbol nur beim Drucken und auf veröffentlichten Seiten. {since=0.17.2}

**Markdown:** Flowplan schreibt und liest das Format des Obsidian-Plugins „Tabs“:

````markdown
```tabs
tab: Windows
Lade das Installationsprogramm herunter.

tab: Linux
Installiere das Paket mit deinem Paketmanager.
```
````

Enthält ein Tab selbst Codeblöcke, wird der äußere Zaun länger (`` ````tabs ``) – oder du nimmst `~~~tabs`. Eine Optionszeile des Plugins wie `top, multi` wird beim Import ignoriert. Symbol und Textfarbe stehen in einer Kommentarzeile unter `tab:`, etwa `<!-- flowplan:tab icon=emoji color=blue -->`; Obsidian zeigt sie nicht, und Flowplan liest sie wieder ein. {since=0.17.2}

## Inhaltsverzeichnis, Unterseiten und Zuletzt geändert {since=0.13.0}

Drei Blöcke halten eine Wissensdatenbank zusammen. Du fügst sie mit `/` ein; das Zahnrad oben rechts im Block öffnet ihre Einstellungen.

- **Inhaltsverzeichnis** (`/inhaltsverzeichnis`, `/toc`) listet die Überschriften der Seite bis zur gewählten Ebene (1–4); ein Klick springt dorthin. Es folgt jeder Änderung sofort.
- **Unterseiten** (`/unterseiten`) listet die Unterseiten dieser Seite – nur die direkten oder bis zu drei Ebenen, wie im Seitenbaum, nach Titel oder zuletzt geänderte zuerst. Mit **Nur mit Tag** zeigt er nur Seiten mit diesem Tag, als eine Liste.
- **Zuletzt geändert** (`/zuletzt`) zeigt die 5, 10, 20 oder 50 zuletzt bearbeiteten Seiten dieses Bereichs oder des ganzen Arbeitsbereichs, mit Bearbeiter und Zeit. Journaltage blendest du bei Bedarf ein.
- **Buch oder Regal** (`/regal`) zeigt ein [Buch oder Regal der Bibliothek](/library#buch-oder-regal-in-einer-seite) zum Navigieren. {since=0.17.2}

Die Listen sind live: Neue, umbenannte oder geänderte Seiten erscheinen nach wenigen Sekunden. Jede Person sieht nur Seiten, die sie öffnen darf; Seiten im Papierkorb, [archivierte Seiten](/archive-and-upkeep), Journale hinter einer PIN und verschlüsselte Seiten fehlen. Auf [veröffentlichten Seiten](/publishing) und über Freigabelinks zeigen Unterseiten und Zuletzt geändert nichts – das Inhaltsverzeichnis schon. Exporte (Markdown-Download, Word, PDF, EPUB) enthalten die Listen so, wie sie beim Export für dich aussehen; Sicherungen und Git-Synchronisation schreiben nur einen Hinweis, der Confluence-Export die passenden Makros.

## Status-Badge {since=0.13.0}

Ein **Status-Badge** (`/status`) ist ein kurzes farbiges Etikett mitten im Text, etwa „IN ARBEIT“ oder „FREIGEGEBEN“. Ein Klick darauf öffnet ein kleines Fenster: Text ändern, eine der neun Farben der Auswahloptionen wählen oder das Badge entfernen. Markdown schreibt es als `**[Text]**`, Word und PDF als fett gefärbten Text, der Confluence-Export als Status-Makro.

## Textrichtung

Absätze, Überschriften, Listen, Zitate, Hinweise und Tabellenzellen in Arabisch, Hebräisch oder Persisch laufen **automatisch von rechts nach links**: Die Richtung folgt dem ersten Buchstaben des Blocks. Aufzählungszeichen, Kästchen, Zitatbalken, Hinweissymbole und Blockgriffe stehen dann rechts.

Im Blockmenü (Klick auf den Griff `⋮⋮`) → **Mehr** → **Textrichtung** legst du für einen Block und alles darin **Automatisch**, **Links nach rechts** oder **Rechts nach links** fest. Die Richtung bleibt im HTML-Export erhalten; Markdown kennt sie nicht.
