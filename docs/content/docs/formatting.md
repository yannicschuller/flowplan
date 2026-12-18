---
keywords: fett, kursiv, Farbe, Markieren, Spoiler, Hinweis, Callout, Beschriftung, Abbildung, Formatierungsleiste, Blockfarbe, Inline-Code
new: blockfarben 2026-11-13
---

# Formatieren, Hinweise und Beschriftungen

Text formatieren, Hinweise in fünf Arten und mit eigenem Symbol, Bilder und Tabellen beschriften und nummerieren.

## Text formatieren

Die **Werkzeugleiste** über dem Text hat alle Formatierungen und Blöcke: Fett, Kursiv, Unterstrichen, Durchgestrichen, **Inline-Code** {since=0.11.5}, Markieren, Farbe und Hintergrundfarbe, Hoch- und Tiefgestellt, **Verdecken (Spoiler)**, Link, Überschrift, Aufgabe, Ausrichtung, Listen, Inline-Formel und weitere Blöcke. **Textstil** und **Ausrichtung** sind kleine Menüs: Der Knopf zeigt, was an der Cursorposition gilt („Aa“ für Text, „H1“ … „H4“ bzw. das Symbol der Ausrichtung). {since=0.9.7} Der Knopf für den Textstil ist so breit wie die anderen, mit einem kleinen Pfeil in der Ecke; sein voller Name steht im Tooltip („Textstil: Text“). Im Menü wählst du Text oder Überschrift 1–4 (++⌘ ⌥ 0++ bis ++⌘ ⌥ 4++) bzw. Linksbündig, Zentriert (++⌘ ⇧ E++), Rechtsbündig (++⌘ ⇧ R++) oder Blocksatz (++⌘ ⇧ J++); ist **Vorschlagen** an, zeigt der grüne Knopf das Wort „Vorschlagen“. {since=0.9.6} Text markieren – oder ein Rechtsklick hinein – öffnet das **Textmenü** mit den schnellen Aktionen direkt am Text: Reaktionen für den Absatz, **Fett**, *Kursiv*, Link, Code, **Kommentieren**, **Fußnote** und **Kopieren**, bei markierten Rechnungen die Ergebnisse, in Aufgaben auch **Fälligkeit**. Das Textmenü erscheint über der Markierung – direkt unter der Werkzeugleiste darunter, damit es sie nicht verdeckt. Ein Rechtsklick hat dort außerdem **Ausschneiden**, **Kopieren** und **Einfügen** als kleine Symbole (++Strg/⌘ X++, ++Strg/⌘ C++, ++Strg/⌘ V++) – mit Formatierung und Blöcken wie über die Tastatur. In der Desktop-App (ab 1.5.1) fügt **Einfügen** direkt ein; ein Browser fragt eventuell vorher, ob Flowplan die Zwischenablage lesen darf – erlaubt er es nicht, fügst du mit ++Strg/⌘ V++ ein. {since=0.15.0} Unterstrichen, Durchgestrichen und Markieren erreichst du über die Werkzeugleiste oder die Tastenkürzel (++Strg/⌘ U++, ++Strg/⌘ ⇧ S++, ++Strg/⌘ ⇧ H++); wo keine Werkzeugleiste zu sehen ist (etwa im Fokusmodus), bietet das Textmenü sie zusätzlich an.

- **Menü bei Textauswahl**: Unter **Einstellungen → Darstellung & Sprache → Editor → Menü bei Textauswahl** legst du fest, wann das Textmenü beim Markieren erscheint – **Immer**, **Nur am Computer** (Standard) oder **Nie**. „Nur am Computer“ richtet sich danach, womit du markierst: mit Maus, Trackpad oder Tastatur (<kbd>⇧</kbd> + Pfeiltasten) erscheint das Menü, mit dem Finger auf Smartphone oder Tablet nicht – dort übernehmen das Auswahlmenü des Systems (Ausschneiden, Kopieren, Einfügen) und die Werkzeugleiste über der Tastatur mit Formatierung und **Kommentieren**. Auf einem iPad mit Trackpad erscheint es also beim Markieren mit dem Trackpad, nicht beim Markieren mit dem Finger. Ein **Rechtsklick** öffnet das Textmenü in jeder Einstellung, auch bei „Nie“. Die Einstellung gilt für dein Konto auf allen Geräten.
- **Formatierungsleiste**: Unter **Einstellungen → Darstellung & Sprache → Editor → Formatierungsleiste** blendest du die feste Leiste über dem Text von Seiten und Einträgen aus (**Anzeigen** ist Standard, **Ausblenden**). Ausgeblendet bietet das Textmenü über markiertem Text alle Formatierungen, wie im Fokusmodus: vorne **Umwandeln in** mit dem aktuellen Blocktyp („Text ⌄“ – Text, Überschrift 1–3, Aufzählung, nummerierte Liste, Aufgabenliste, aufklappbarer Block, Zitat, Hinweis, Code, Formel), dann **Fett**, *Kursiv*, Unterstrichen, Durchgestrichen, Code, Markieren, **Farbe** (Text und Hintergrund), Link, **Inline-Formel** und **Formatierung entfernen** (Links und Kommentare bleiben). Unter **…** liegen Hoch- und Tiefgestellt, Verdecken (Spoiler), Ausrichtung, Block nach oben/unten, Vorschlagen, Autoren anzeigen und das Inhaltsverzeichnis. Kommentieren, KI, Fußnote und Kopieren bleiben wie gewohnt; Rückgängig und Wiederholen gehen mit ++⌘ Z++ und ++⌘ ⇧ Z++. Auf dem Handy bleibt die Leiste über der Tastatur – dort ist sie die Formatierungsreihe der Tastatur. Die Einstellung gilt für dein Konto auf allen Geräten. Ist sie eingeblendet, tritt sie zurück, solange du in einer [verknüpften Datenbank](/views#verknuepfte-datenbanken) der Seite arbeitest; ein Klick in den Text holt sie wieder. {since=0.15.1}
- **Erledigte Aufgaben durchstreichen** {since=0.11.5}: unter **Einstellungen → Darstellung & Sprache → Editor** (an). Aus zeigen erledigte Aufgaben nur das Häkchen und blassere Schrift – in Dokumenten, Journalen, Einträgen, Meine Aufgaben und den Widgets der Startseite; abgebrochene bleiben durchgestrichen. Nur deine Ansicht: Dokument, Exporte und veröffentlichte Seiten bleiben, wie sie sind.
- **Formatierungsleiste anpassen** {since=0.9.7}: Unter **Einstellungen → Darstellung & Sprache → Editor → Formatierungsleiste anpassen** (Stufe [Experte](/settings#einstellungsstufen)) öffnet **Anpassen …** die Liste aller Schaltflächen der Leiste über Seiten und Einträgen. Ein Häkchen blendet eine Schaltfläche ein oder aus; die Reihenfolge änderst du durch Ziehen am Griff oder mit **Nach oben** / **Nach unten** (auch mit Tastatur und Screenreader). **Trennlinie danach einfügen** setzt eine Trennlinie, **Trennlinie entfernen** nimmt sie wieder weg. **Mit der nächsten Schaltfläche gruppieren** fasst Schaltflächen zu einer zusammen: In der Leiste zeigt sie das Symbol der gerade aktiven (sonst der ersten) mit einem kleinen Pfeil und öffnet ein Menü mit allen; **Aus der Gruppe nehmen** und **Gruppe auflösen** machen das rückgängig. Zwei **Fertige Gruppen** gibt es schon: **Listen** (Aufzählung, nummerierte Liste, Aufgabenliste) und **Hoch-/Tiefgestellt & Durchgestrichen**. Aufzählung und nummerierte Liste sind neue Schaltflächen und anfangs ausgeblendet, damit die Leiste wie bisher aussieht. **Trennlinie einfügen** neben den fertigen Gruppen fragt, nach welcher Schaltfläche die Trennlinie stehen soll. Über der Liste siehst du die Leiste so, wie sie aussehen wird; Gruppen wie **Aa** klappen dort zum Ansehen auf. Unter **Blöcke** stehen alle Blöcke aus dem `/`-Menü (Tabelle, Hinweis, Code, Formel, Diagramm, Datenbank …), anfangs ausgeblendet: Eingeblendet fügt ein Klick den Block unter dem aktuellen ein wie **+**; Text, Überschriften und Zitat wandeln den aktuellen Absatz um, Erwähnung, Bruch, Fußnote und Quelle kommen an die Schreibmarke. Blöcke, die auf einer Seite nicht gehen (etwa KI ohne Freigabe), fehlen dort in der Leiste. Die Zeile über **Anpassen …** zeigt, ob deine Leiste **Angepasst** ist oder dem **Standard der Instanz** bzw. dem **Standard** folgt. **Zurücksetzen** stellt den Standard wieder her – den der Instanz, wenn die Administration einen festgelegt hat ([Instanz](/administration#instanz)). Jede Änderung wird sofort gespeichert und gilt für dein Konto auf allen Geräten, auch für die Leiste über der Tastatur am Handy (sie scrollt weiter seitlich). Blendest du Unterstrichen, Durchgestrichen oder Markieren aus, bietet das Textmenü sie über markiertem Text an. Die Leiste auf geteilten Seiten und das Textmenü selbst ändern sich nicht.
- **Auf dem Smartphone**: **Kommentieren** steht in der Werkzeugleiste über der Tastatur (und unter dem Dokument **Textkommentare** mit **Neu** {since=0.9.8}), **Fußnote** im **+**-Menü bzw. mit `/fußnote`. Reaktionen erreichst du über das Textmenü – mit **Immer** beim Markieren, auf Android auch per langem Druck, wenn der Browser ihn als Rechtsklick meldet: Der lange Druck markiert wie gewohnt das Wort, und sobald du den Finger hebst, erscheint das Menü unter der Auswahl und ihren Griffen {since=0.13.3}.
- **Inline-Code** {since=0.11.5}: Der Knopf steht in der Werkzeugleiste direkt nach Durchgestrichen – auch in der Leiste über der Tastatur am Handy. Er macht den markierten Text zu Code (wie ++Strg/⌘ E++). Hattest du die Leiste angepasst, erscheint er dort nach Durchgestrichen; ausblenden, verschieben und gruppieren geht wie bei den anderen Knöpfen.
- **Listen und Einrücken** {since=0.12.4}: Der Knopf **Liste** nach dem Textstil öffnet ein kleines Menü mit **Aufzählung** (++⌘ ⇧ 8++), **Nummerierte Liste** (++⌘ ⇧ 7++) und **Aufgabenliste** (++⌘ ⇧ 9++); sein Symbol zeigt die Liste, in der die Schreibmarke steht. Eine andere Art wandelt die Liste um, die aktuelle noch einmal gewählt macht wieder Text daraus. Gleich daneben stehen immer **Einrücken** und **Ausrücken** und tun, was <kbd>Tab</kbd> und ++⇧ Tab++ an der Stelle tun: In einem Listenpunkt oder einer Aufgabe schieben sie den Punkt unter den davor bzw. eine Ebene zurück – im ersten Punkt rücken sie die ganze Liste vom linken Rand ein und wieder aus {since=0.13.0} –, sonst rücken sie den Absatz oder die Überschrift ein oder aus – auf dem Handy ohne Tab-Taste der Weg dazu. Ausgegraut sind sie, wenn sich nichts bewegen würde; die Leiste bleibt dabei, wie sie ist. {since=0.12.5} Der eigene Knopf **Aufgabenliste** steckt jetzt im Menü und ist ausgeblendet; hattest du die Leiste angepasst, kommt **Liste** nach dem Textstil dazu und Einrücken und Ausrücken werden eingeblendet. Auf geteilten Seiten stehen Einrücken und Ausrücken immer neben den drei Listenknöpfen. {since=0.12.5}
- **Wischen auf dem Handy** {since=0.12.4}: Die Leiste über der Tastatur lässt sich auch wischen, wenn der Finger auf **Farbe**, **Textstil**, **Liste** oder **Ausrichtung** landet – deren Menü, wie das deiner eigenen Gruppen, öffnet sich erst beim Tippen.

- Formatierungen gelten nur für die aktuelle Zeile. Nach <kbd>Enter</kbd> beginnt die neue Zeile als normaler Text – nur Listen und Aufgaben setzen sich mit einem neuen Eintrag fort, nach einer Überschrift folgt ein Absatz.
- **Umwandeln in**: Im Textmenü (auch per Rechtsklick in eine Zeile; bei ausgeblendeter Formatierungsleiste oder im Fokusmodus vorne als Liste „Text ⌄“) wechselt eine Zeile ihren Typ, ohne dass der Text verloren geht – Text, Überschrift 1–3, Aufzählung, nummerierte Liste, Aufgabe, Zitat oder Codeblock. Der aktuelle Typ ist hervorgehoben.
- **Verschachtelte Listen** wechseln je Ebene ihre Zeichen: nummeriert 1. → a. → i., Aufzählungen • → ◦ → ▪, ab der vierten Ebene wieder von vorn. Die Ebene zählt über Listenarten hinweg – eine nummerierte Liste unter einer Aufzählung oder Aufgabe beginnt mit a. So sieht es auch auf veröffentlichten Seiten, im Druck, im PDF und in Word aus; der Markdown-Export schreibt weiter `1.`.
- **Code und Markieren**: Inline-Code erscheint in einer Akzentfarbe auf grauem Grund und lässt sich mit Fett, Kursiv, Durchgestrichen und Links kombinieren (auch beim Markdown-Import von `**`code`**`). Eine Markierung ohne Farbe ist gelb, im dunklen Modus durchscheinend.

### Spoiler

Verdeckter Text bleibt auch beim Schreiben verdeckt. Ein Klick auf die Fläche deckt ihn auf, ein weiterer verdeckt ihn wieder. ++⌘ ⌥ H++ verdeckt die Auswahl. Auch auf Whiteboards lassen sich Zettel und Texte verdecken.

### Blockfarben

Im [Blockmenü](/blocks#blockmenue) gibt **Farbe** einem ganzen Block (Absatz, Überschrift, Listenpunkt, Zitat, aufklappbarer Block) eine **Textfarbe** oder eine **Hintergrundfarbe** – dieselben neun Farben wie beim Text, **Standard** nimmt sie wieder weg. Mehrere [ausgewählte Blöcke](/blocks#mehrere-bloecke-auswaehlen) färbst du auf einmal. Die Farben passen sich dem hellen und dunklen Design an.

Beim Markdown-Export steht die Farbe als Kommentar vor dem Block, bei Listenpunkten am Ende der Zeile; andere Programme zeigen ihn nicht, der Import liest ihn wieder:

```markdown
<!-- flowplan:color red-background -->

Wichtiger Absatz
```

## Hinweise

Hinweise gibt es in fünf Arten, wie bei GitHub, Forgejo und Obsidian: **Hinweis** (blau), **Tipp** (grün), **Wichtig** (lila), **Warnung** (gelb) und **Achtung** (rot). Jede Art hat ihr Symbol und ihren Titel in der Sprache der Lesenden. Steht der Cursor in einem Hinweis, ändert `/tipp`, `/warnung` usw. seine Art; ebenso das Blockmenü (Klick auf den Griff `⋮⋮`) → **Hinweistyp**.

### Eigenes Symbol und eigene Farbe

Damit ein Hinweis auch für anderes taugt – eine Idee 💡, ein Termin 📅, ein Merksatz ★ –, bekommt er im Blockmenü ein eigenes Symbol und eine eigene Farbe:

- **Symbol** → **Emoji oder Zeichen wählen …** öffnet die Emoji-Auswahl (dieselbe wie für Seitensymbole, mit Suche, Kategorien und Hautton). Unter **Oder ein eigenes Zeichen** tippst du auch ein Zeichen wie ★, → oder ✓ ein – erlaubt ist genau ein Emoji oder Symbolzeichen, keine Buchstaben, Ziffern, Satzzeichen oder Leerzeichen. **Symbol entfernen** stellt das Symbol der Art wieder her.
- **Farbe** bietet die neun Textfarben (Grau, Braun, Orange, Gelb, Grün, Blau, Lila, Pink, Rot); **Standard** nimmt wieder die Farbe der Art. Die Farben sind im hellen und im dunklen Design gut lesbar.

Die Art bleibt dabei erhalten: Sie gibt den Titel („Tipp“, „Warnung“ …) und gilt beim Markdown-Export. Symbol und Farbe bleiben beim Kopieren, Duplizieren, in Vorlagen, Versionen, veröffentlichten Seiten, beim Drucken sowie im PDF-, EPUB- und Word-Export erhalten. In [verschlüsselten Bereichen](/encrypted-spaces) gibt es keine Hinweise.

### Hinweise in Markdown

Beim Markdown-Export werden Hinweise zu GitHub-Hinweisen (`> [!WARNING]`). Ein eigenes Symbol steht am Anfang des Textes, eine eigene Farbe als Kommentar am Ende, den GitHub nicht anzeigt:

```markdown
> [!TIP]
>
> 💡 Mit / geht es schneller.
>
> <!-- flowplan:callout color=green -->
```

Beim Import (Markdown, ZIP, Notion) werden `> [!NOTE]` bis `> [!CAUTION]` wieder zu Hinweisen der passenden Art; die weiteren Arten von Obsidian landen bei der nächstliegenden (etwa `danger` → Achtung, `hint` → Tipp), ein eigener Titel (`> [!WARNING] Vorher lesen`) wird zur fetten ersten Zeile. Steht am Anfang des Textes ein einzelnes Emoji oder Symbol mit Leerzeichen dahinter, wird es zum Symbol des Hinweises; der Farbkommentar stellt die Farbe wieder her. Hinweise aus Notions Markdown-Export (`<aside>💡 …</aside>`) werden zu Hinweisen mit ihrem Emoji.

## Beschriftungen

Bilder, Tabellen und Codeblöcke können eine kurze **Beschriftung** bekommen – eine Zeile, die beschreibt, was der Block zeigt. Sie steht klein und gedämpft unter dem Block.

- **Hinzufügen**: bei Bildern über **Beschriftung** in der [Bildleiste](/media-and-files#bilder-dateien-und-einbettungen) oben rechts, bei Tabellen über **Beschriftung** im Menü eines Zeilen- oder Spaltengriffs, bei Codeblöcken über **Beschriftung hinzufügen** unten in der Ecke des Blocks (beim Zeigen oder mit dem Cursor darin). Alternativ im Blockmenü (Griff `⋮⋮`) → **Beschriftung hinzufügen**.
- **Tippen**: Die Beschriftung ist reiner Text in einer Zeile (bis 500 Zeichen). <kbd>Enter</kbd> oder <kbd>↓</kbd> gehen unter dem Block weiter, <kbd>Esc</kbd> oder <kbd>↑</kbd> zurück in den Block. Andere sehen die Beschriftung beim gemeinsamen Bearbeiten sofort; ++⌘ Z++ im Dokument macht Änderungen rückgängig.
- **Entfernen**: Text löschen und das Feld verlassen (oder <kbd>⌫</kbd> im leeren Feld), oder Blockmenü → **Beschriftung entfernen**.
- **Bilder**: Die Beschriftung ersetzt nicht den Alternativtext für Screenreader. Hat ein Bild eine Beschriftung, bietet das Blockmenü **Beschriftung als Alternativtext** an.
- Beschriftungen bleiben beim Kopieren und Einfügen, Verschieben, Duplizieren, in Vorlagen, Versionen, auf veröffentlichten Seiten, beim Drucken und in allen Exporten erhalten, und die Suche findet sie. Aus HTML (etwa beim Einfügen von Webseiten oder dem Notion-HTML-Export) werden `<figure>` mit `<figcaption>` und Tabellen mit `<caption>` zu Beschriftungen.

### Beschriftungen nummerieren

**Seitenaktionen (…) → Beschriftungen nummerieren** stellt den Beschriftungen einer Seite eine Nummer voran: „Abbildung 1“, „Tabelle 1“, „Listing 1“ (für Code). Gezählt wird je Art in der Reihenfolge des Dokuments, und nur Blöcke, die eine Beschriftung haben. Die Bezeichnung folgt der Sprache, in der Flowplan angezeigt wird (Deutsch: Abbildung/Tabelle/Listing, Englisch: Figure/Table/Listing, Französisch: Figure/Tableau/Listing). Der Schalter gilt für die ganze Seite und für alle, die sie lesen – auch auf veröffentlichten Seiten, beim Drucken und in den Exporten. Kopien der Seite übernehmen ihn. In Eintragsdokumenten von Datenbanken gibt es ihn nicht.
