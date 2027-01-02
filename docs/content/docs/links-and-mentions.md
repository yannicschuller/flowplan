---
keywords: Link, Erwähnung, @, Backlinks, Wikilink, Blocklink, Graph, Verlinkt von, Einbetten, Transklusion
---

# Links, Erwähnungen und Graph

Seiten, Einträge und Personen mit @ verlinken, auf einzelne Blöcke zeigen und im Graph sehen, wie alles zusammenhängt.

## Seitenlinks und Erwähnungen

`@` sucht Seiten, Einträge aus Datenbanken und Personen – einfach weitertippen, um die Liste zu filtern. Die Pfeiltasten wandern durch die Treffer, <kbd>Enter</kbd> fügt den markierten ein. `@` öffnet die Liste am Zeilenanfang, nach einem Leerzeichen oder nach einer öffnenden Klammer oder einem Anführungszeichen; mitten im Wort – etwa in einer E-Mail-Adresse wie `ada@example.org` – wird `@` einfach geschrieben. <kbd>Esc</kbd> (oder <kbd>Enter</kbd> ohne Treffer) schließt die Liste und schreibt `@` und den gesuchten Text in den Text. Personen dieses Namens stehen zuerst, Textstellen zuletzt. {since=0.17.1} Journaltage stehen hinter den übrigen Seiten. `@heute`, `@gestern` oder ein Datum wie `@2026-10-27` bieten unter **Link zum Journal-Tag** einen Link auf diesen Tag des [Journals](/journal#tage-in-listen-suche-graph-und-export) an. Den Tag als Datum zum Einfügen gibt es dazu – bei `@heute` direkt unter dem Journal-Link, bei anderen Tagen darüber (siehe [Datum und Uhrzeit](#datum-und-uhrzeit)). {since=0.14.0} Einträge erscheinen mit ihrer Datenbank, etwa „Heizung – Wartung · Notizen“; angeboten werden nur Einträge, die du lesen darfst. Eine Erwähnung einer Person benachrichtigt sie im Posteingang.

Ein Link auf eine Seite, einen Eintrag oder einen Block (aus `/Seite`, `@` oder eingefügt) ist ein Baustein im Text {since=0.11.5}: Die Pfeiltasten springen mit einem Druck darüber, ++⇧ ←++/++⇧ →++ markiert ihn ganz, ++⌫++ direkt dahinter löscht ihn ganz, und du kannst ihn mit der Maus an eine andere Stelle ziehen. Ein Klick öffnet die Seite, beim Darüberfahren erscheint die Vorschau der Seite oder des Eintrags. Links mit eigener Formatierung mitten im Text bleiben normale Links. Im Markdown-Export steht er weiterhin als `[Titel](…)`.

Links auf Seiten und Einträge bleiben gültig, auch wenn sie umbenannt oder verschoben werden. Steht im Link der alte Titel, wird er beim Umbenennen durch den neuen ersetzt – in allen Dokumenten und Einträgen, die du bearbeiten darfst; ein Link mit eigenem Text behält ihn. Das Ziel zeigt alle Links darauf unter **Verlinkt von** (Seiten) bzw. **Verknüpft von** (Einträge). Dort stehen auch Einträge, in deren Text der Link steht. Wer einen verlinkenden Eintrag oder seine Seite nicht lesen darf, sieht ihn dort nicht.

Der Pfeil vor **Verlinkt von · 4** unter einer Seite klappt die Liste ein und aus, wie bei **Verwandte Seiten** und **Nicht verlinkte Erwähnungen**. Das gilt für alle Seiten und Geräte. {since=0.15.0} [Filtern, gruppieren, als Block](/ask-ai#rueckverweise-filtern-und-ordnen) {since=0.18.0}

Ein Link auf eine Seite oder einen Eintrag zeigt vor dem Text das Symbol des Ziels: ein Emoji, ein Zeichen oder ein eigenes Bild – ohne eigenes Symbol das Zeichen seiner Art (Dokument, Datenbank, Whiteboard, Eintrag). Ändert jemand das Symbol, ändert es sich in allen Links mit. Das gilt überall, auch in Kommentaren, in der Suche und auf veröffentlichten Seiten. Ein Link auf einen Block behält sein Absatzzeichen, solange die Seite kein eigenes Symbol hat. Für Seiten und Einträge, die du nicht lesen darfst, zeigt der Link nur das allgemeine Link-Zeichen. Beim Drucken erscheinen die Symbole mit; Markdown-Exporte enthalten nur den Linktext.

Links sind dünn unterstrichen; Links ins Web tragen hinter dem Text einen kleinen Pfeil nach außen. Wer den Pfeil nicht sehen möchte, schaltet unter **Einstellungen → Darstellung & Sprache → Symbol bei externen Links** aus – die Links bleiben dann farbig und unterstrichen, nur der Pfeil fehlt, in Dokumenten, Einträgen, Kommentaren und im Lesemodus. Die Einstellung gilt auf allen Geräten und für Seiten, die du veröffentlichst; im Dialog **Teilen** lässt sie sich im Reiter **Web** mit **Pfeil ↗ hinter Links zeigen** für jede Veröffentlichung ändern ([Im Web veröffentlichen](/publishing)). {since=0.9.7} Gedruckt wird der Pfeil nie; beim Drucken steht hinter einem Link seine Adresse.

### Seitenlinks als Karte {since=0.14.0}

Ein Seitenlink kann statt als Baustein im Text auch als **Karte** über die ganze Breite erscheinen – mit Symbol und Titel der Seite, alle Karten gleich hoch, etwa für eine Kapitelübersicht. Klick mit der rechten Maustaste auf den Link und wähl **Als Karte**; **Als Chip** macht ihn wieder klein. Für alle Links eines Absatzes findest du dasselbe im Blockmenü unter **Seitenlink anzeigen**. `/Seitenlink als Karte` fügt einen Link gleich als Karte ein. Die Karte öffnet die Seite wie jeder Link und erscheint auch im Lesemodus und auf veröffentlichten Seiten so; Exporte schreiben sie als normalen Link.

### Erwähnungen in Farbe {since=0.14.2}

Eine Datenbank kann die Erwähnungen ihrer Einträge einfärben – etwa Figuren nach ihrer Rolle oder Aufgaben nach ihrem Status. Öffne in der Datenbank das Menü **⋯**, wähl **Erwähnungen färben nach …** und dort eine Auswahl-Eigenschaft; **Ohne Farbe** schaltet es wieder ab. Jeder Seitenlink und jede @-Erwähnung eines Eintrags – in Dokumenten, im Lesemodus, in Kommentaren und im Chat – zeigt dann die Farbe der Option, die der Eintrag gerade hat (die Farben der Optionen legst du in den [Eigenschaften](/database-properties) fest). Änderst du Wert oder Farbe, folgen die Erwähnungen. Wer den Eintrag oder die Eigenschaft nicht lesen darf, sieht die Erwähnung ohne Farbe; auf veröffentlichten Seiten und in Exporten bleiben Erwähnungen schlicht.

### Eigenschaft eines Eintrags im Text {since=0.17.1}

Ein Satz kann den aktuellen Wert einer Eigenschaft zeigen. Such den Eintrag mit `@` und drück <kbd>→</kbd> auf dem Treffer (oder tipp auf den Pfeil am Zeilenende), dann wähl die Eigenschaft; <kbd>Esc</kbd> führt zurück. `/Eigenschaft eines Eintrags` öffnet dieselbe Auswahl.

Ändert sich der Eintrag, folgt der Text. Ein Klick öffnet den Eintrag. Jede Person sieht den Wert mit ihren Rechten; wer ihn nicht lesen darf, sieht **Nicht verfügbar**, ebenso alle auf veröffentlichten Seiten und über Freigabelinks. Exporte enthalten den Wert, den du gerade siehst; Sicherungen und Git behalten den Verweis. Nicht dabei sind Dateien, verschlüsselte Bereiche, Kommentare, Chat und Whiteboards.

Im Text eines Eintrags findet `@` auch dessen eigene Eigenschaften, unter **Dieser Eintrag**, sobald du zu tippen beginnst. Oder tipp `{{Name der Eigenschaft}}`: Daraus wird der Wert, Rückgängig holt den Text zurück. Unbekannte Namen bleiben stehen. [Vorlagen](/templates#platzhalter) nutzen `{{…}}` anders. {since=0.18.0}

Begriffe, die sich von selbst erklären, ohne verlinkt zu sein: [Vokabular](/vocabulary). {since=0.17.0}

### Datum und Uhrzeit {since=0.14.0}

Tippst du nach `@` ein Datum in Worten, steht es oben in der Liste unter **Datum einfügen**: `@heute`, `@morgen`, `@übermorgen`, `@nächsten Freitag`, `@Freitag 14 Uhr`, `@in 3 Tagen`, `@24.12.` oder `@2026-12-24` – und auf Englisch `@today`, `@tomorrow`, `@next friday 2pm` oder `@in 3 days`. Ein Wort, das du noch tippst (`@übermo`), bietet sein Datum hinter den Seiten an. <kbd>Enter</kbd> fügt das Datum als Baustein in den Text ein. Jede Person sieht ihn in ihrem eigenen Format: in ihrer Sprache, mit 12 oder 24 Stunden je nach Sprache (etwa „English (US)“) und in ihrer Zeitzone. Wer in Berlin „Freitag 14 Uhr“ einträgt, dem zeigt der Baustein 14:00 – in New York steht dort 8:00, und der Tooltip nennt die Zeit, wie sie eingetragen wurde.

Ein Klick auf den Baustein (oder <kbd>Enter</kbd>, wenn er markiert ist) öffnet **Datum ändern**: einen anderen Tag wählen, eine Uhrzeit hinzufügen oder entfernen, **Jetzt** oder **Datum entfernen** (am Handy **Kein Datum**). Der Baustein ändert sich sofort, auch bei allen, die gerade mitschreiben. **Journal-Tag öffnen** springt zu diesem Tag deines [Journals](/journal), wenn es dafür einen Eintrag gibt oder der Tag heute ist.

**Datum oder Journal-Link?** Bei `@heute` stehen beide untereinander: oben wie bisher **Link zum Journal-Tag** – ein Seitenlink auf den heutigen Eintrag, der dort unter **Verlinkt von** erscheint; <kbd>Enter</kbd> fügt ihn ein –, direkt darunter **Datum einfügen** – ein Datum, sonst nichts (<kbd>↓</kbd> und <kbd>Enter</kbd>). Bei allen anderen Daten (`@morgen`, `@gestern`, `@2026-10-27` …) steht das Datum oben. Bestehende Journal-Links bleiben, wie sie sind.

Gespeichert wird ein eindeutiger Wert: der Tag, mit Uhrzeit samt Zeitzone. Die Suche findet ihn als ISO-Datum (`2026-12-24`); beim Kopieren als Text und im Markdown-Export steht er so da (`2026-12-24`, mit Uhrzeit `2026-12-24T14:00+01:00`). Über [MCP](/mcp-blocks) lautet er `:date[2026-12-24T14:00+01:00]{zone=Europe/Berlin}` – so geschrieben wird er auch beim Markdown-Import wieder ein Baustein. Im Lesemodus und auf veröffentlichten Seiten erscheint er im Format der lesenden Person. Erinnerungen an einen Datums-Baustein gibt es nicht; dafür gibt es [Erinnerungen an Seiten](/tasks-in-documents#erinnerungen-an-seiten).

### Datum im Kalender wählen {since=0.15.0}

Alle kleinen Datumsauswahlen zeigen denselben Kalender: einen Monat mit den Wochentagen in der Reihenfolge deiner Sprache, Pfeile zum vorigen und nächsten Monat, heute hervorgehoben und den gewählten Tag in der Akzentfarbe. In **Datum ändern** und bei **Datum wählen …** in [Meine Aufgaben](/tasks-in-documents) steht er gleich offen, im Datumsfeld einer Eigenschaft öffnet ihn **Kalender**. In Filtern, bei **Erinnern …** und bei **+ Datum** einer Aufgabe öffnet ihn das Kalendersymbol oder ein Klick auf das Feld; bei „zwischen“ wählst du im Filter mit zwei Klicks Anfang und Ende. Tippen im Feld geht weiter, auf dem Telefon auch die Auswahl des Systems.

Mit der Tastatur: <kbd>Alt</kbd>+<kbd>↓</kbd> im Datumsfeld öffnet den Kalender. Die Pfeiltasten wandern um einen Tag oder eine Woche, <kbd>Bild ↑</kbd>/<kbd>Bild ↓</kbd> um einen Monat (mit <kbd>Umschalt</kbd> um ein Jahr), <kbd>Pos1</kbd>/<kbd>Ende</kbd> zum Anfang und Ende der Woche; <kbd>Enter</kbd> oder die Leertaste wählt, <kbd>Esc</kbd> schließt.

### Links ins Web setzen {since=0.11.6}

**Link** in der Formatierungsleiste öffnet ein Fenster mit **Text** und **Adresse**. Markierter Text steht im Feld Text; ist die Schreibmarke in einem Link, änderst du dessen ganzen Text und seine Adresse. Ohne Markierung fügt ein leerer Text die Adresse selbst ein. {since=0.18.0} Ein fehlendes `https://` oder `mailto:` ergänzt Flowplan. Ein geänderter Text behält Formatierungen wie Fett. Speichern ist ein Schritt zum Rückgängigmachen, <kbd>Esc</kbd> bricht ab.

### Automatische Links

Hat ein Eigentümer [automatische Links](/workspace-appearance#automatische-links) eingerichtet, wird passender Text zum Link, sobald du danach ein Leerzeichen, ein Satzzeichen oder <kbd>Enter</kbd> tippst, und ebenso beim Einfügen – in Seiten, in Dokumenten von Datenbankeinträgen und in Kommentaren. Es ist ein gewöhnlicher Link: Er bleibt beim Zusammenarbeiten, offline und in den Apps erhalten und lässt sich wie jeder andere bearbeiten oder entfernen. ++⌘ Z++ (++Strg Z++) direkt danach nimmt nur den Link zurück, der Text bleibt. Text, der schon dasteht, ändert sich nicht; in Code, vorhandenen Links, Formeln, Titeln und Tabellenzellen von Datenbanken wird nichts verlinkt.

**Auf Whiteboards:** Tippst du in einem Notizzettel, Text oder einer Form **@**, öffnet sich dieselbe Liste wie in Dokumenten – Journaltag (`@heute`, `@gestern`), Seiten und Whiteboards, Einträge und Personen; ++Enter++ übernimmt, ++Esc++ tippt das @ mit dem Suchtext. Die Wahl steht als Link im Text, ein Klick öffnet die Seite. Das Whiteboard erscheint dort unter **Verlinkt von** und im Graphen, eine Umbenennung übernimmt den neuen Titel, und erwähnte Personen werden benachrichtigt. {since=0.12.0} Erwähnte Seiten und Einträge zeigen ihr Symbol vor dem Titel, wie in Dokumenten – auch im PNG- und SVG-Export. {since=0.14.3}

## Links auf Blöcke

Jeder Block lässt sich verlinken: ein Absatz, eine Überschrift, ein Listenpunkt, eine Tabelle, ein Bild, ein Diagramm … Der Link ist die Adresse der Seite mit dem Block, etwa `https://flowplan.example.org/#page=…&block=k3x9a2b1` (bei Einträgen mit `&row=…`), und funktioniert überall im selben Arbeitsbereich.

**Link kopieren**

- im Blockmenü (Griff ⠿ links neben dem Block, auf dem Handy antippen): **Link zum Block kopieren**,
- bei Überschriften über das Link-Symbol, das beim Darüberfahren hinter der Überschrift erscheint,
- im [Inhaltsverzeichnis](/reading-and-presenting#inhaltsverzeichnis) über das Link-Symbol neben jeder Überschrift (auf dem Handy immer sichtbar),
- mit ++⌘ ⇧ L++ (Windows/Linux: ++Strg Umschalt L++) für den Block, in dem der Cursor steht.

Kopiert wird die Adresse; in andere Programme eingefügt (Mail, Chat, Word) erscheint sie als Link mit dem Text „Seite › Anfang des Blocks“.

**Link einfügen**

Einen kopierten Blocklink einfach in ein Dokument oder einen Eintrag desselben Arbeitsbereichs einfügen (++⌘ V++): Er wird zu einem Seitenlink mit dem Text „Seite › Anfang des Blocks“. Ist vorher Text markiert, wird dieser Text zum Link. Über `@` lassen sich auch Überschriften und Blöcke anderer Seiten suchen: `@Projekt › Ziele` (oder `@Projekt#Ziele`) zeigt die Überschriften der Seite „Projekt“, die „Ziele“ enthalten; ein Suchwort allein findet auch Absätze mit diesem Text. Überschriften der eigenen Seite stehen als „Diese Seite › …“ dabei.

Wird die verlinkte Seite (oder der Eintrag) umbenannt, ändert sich der Seitentitel im Linktext mit; der Teil hinter „›“ bleibt, wie er ist. Beim Darüberfahren zeigt die Vorschau den aktuellen Text des Blocks.

**Link öffnen**

Ein Klick öffnet die Seite (bei einem Eintrag den Eintrag im Dialog), scrollt zum Block und hebt ihn kurz hervor. Ein Block in einem eingeklappten Abschnitt wird dabei aufgeklappt. Gibt es den Block nicht mehr, öffnet sich die Seite mit einem Hinweis.

**Gut zu wissen**

- Ein Block behält seinen Link beim Bearbeiten, Verschieben (auch Ausschneiden und Einfügen) und Umwandeln. Kopien – **Duplizieren** oder Kopieren und Einfügen im selben Dokument – bekommen einen eigenen Link. Wird ein Block mit Enter geteilt, bleibt der Link beim ersten Teil.
- Vorschau und Linktext zeigen nur, was du lesen darfst: Für eine Seite ohne Leserecht erscheint nur „Verlinkter Block“, ohne Text.
- In [verschlüsselten Bereichen](/encrypted-spaces) funktionieren Blocklinks innerhalb des Bereichs ebenso; der Server kennt den Text dort nicht, deshalb gibt es keine Textvorschau.
- Auch wer eine Seite nur lesen darf, kann Links auf ihre Blöcke kopieren.

## Seiten einbetten {since=0.13.0}

**Seite einbetten** zeigt eine andere Seite oder einen ihrer Abschnitte live im Dokument – wie `![[Notiz]]` in Obsidian. Tippe `/einbetten` (oder im Blockmenü **Mehr → Block darunter einfügen → Seite einbetten**), suche die Seite und wähle unter **Abschnitt** **Ganze Seite** oder eine Überschrift; **Einbetten** fügt den Block ein. Schneller geht es mit `![[Titel]]` oder `![[Titel#Überschrift]]` allein in einer Zeile – getippt oder eingefügt: Gibt es ein Dokument mit diesem Titel, wird daraus die Einbettung.

- **Immer aktuell:** Der Block zeigt den Inhalt, wie er gerade ist. Ändert jemand die Quelle, folgt die Einbettung nach wenigen Sekunden, ohne Neuladen.
- **Ein Abschnitt** reicht von seiner Überschrift bis zur nächsten Überschrift derselben oder einer höheren Ebene. Benennst du die Überschrift um, bleibt der Abschnitt eingebettet.
- **Nur lesbar:** Bearbeitet wird an der Quelle – ein Klick auf den Kopf mit Titel und Abschnitt oder auf **Öffnen** führt dorthin.
- **Rechte:** Jeder sieht den Inhalt mit seinen eigenen Rechten. Wer die Quelle nicht lesen darf, sieht nur **Kein Zugriff** – ohne Titel und Inhalt. Liegt die Quelle im Papierkorb, im Archiv, hinter einer Journal-PIN oder in einem [verschlüsselten Bereich](/encrypted-spaces), steht dort ein Hinweis.
- **Grenzen:** Einbetten lassen sich Dokumente; gezeigt werden höchstens 300 Blöcke, der Rest steht auf der Seite. Eine Einbettung in einer Einbettung erscheint noch, eine Ebene tiefer nur als Link. Eine Seite, die sich selbst einbettet, zeigt einen Hinweis.
- **Verlinkt von:** Eine Einbettung zählt als Link auf die Quelle – unter **Verlinkt von** und im Graphen.
- **Export:** Der Markdown-Export schreibt `![[Titel#Abschnitt]]`, das der Obsidian-Import wieder als Einbettung liest. Word, PDF, EPUB und Drucken enthalten den aktuellen Inhalt.
- **Veröffentlicht und geteilt:** Auf veröffentlichten Seiten und über Freigabelinks erscheint eine Einbettung nur, wenn derselbe Link die Quelle mit freigibt; sonst bleibt die Stelle leer.

## Graph der Verlinkungen

Das Netz-Symbol unten in der Seitenleiste (oder `> graph` in der Schnellsuche) zeigt alle Seiten als Punkte und ihre Links als Linien. Datenbank-Einträge erscheinen, sobald ein Link sie verbindet. Große Punkte haben viele Verbindungen; Farben unterscheiden Dokumente, Datenbanken, Einträge, Whiteboards und Journale.

- Ziehen verschiebt, Mausrad, zwei Finger oder die Knöpfe unten links zoomen, ein Klick öffnet Seite oder Eintrag. Mit der Tastatur wandern Pfeiltasten von Punkt zu Punkt, <kbd>+</kbd>/<kbd>−</kbd> zoomen, <kbd>0</kbd> zeigt alles. {since=0.18.0}
- Überfahren hebt eine Seite und ihre Nachbarn hervor; **Hervorheben** markiert Seiten nach Titel.
- **Unterseiten verbinden** zeigt zusätzlich die Seitenhierarchie (gestrichelt), **Seiten ohne Verbindung** blendet einzelne Seiten ein oder aus.
- **Journaltage** steuert die Tage von [Journalen](/journal): **ausblenden**, **je Monat ein Punkt** (Standard; der Punkt sammelt die Links aller Tage des Monats, ein Klick öffnet das Journal) oder **einzeln zeigen**.
- Als Verbindung zählen Links auf Seiten und Einträge (auch aus dem Text eines Eintrags), eingebettete Seiten und Whiteboards, verknüpfte Datenbanken und synchronisierte Blöcke. Der Graph zeigt nur, was du sehen darfst.

### Nur bestimmte Bereiche oder Datenbanken {since=0.18.0}

- **Zeigen** grenzt den Graph auf Bereiche (samt Unterbereichen) und Datenbanken ein, auch mehrere zugleich. Eine gewählte Datenbank zeigt auch Einträge ohne Links, solange **Seiten ohne Verbindung** an ist. **Direkt Verlinktes mitzeigen** ergänzt, was daran hängt.
- **Relationen verbinden** zeichnet Relationen zwischen Einträgen als gebogene Strichpunktlinien, etwa von einer Figur zu ihrem Ort. Wähl dafür beide Datenbanken oder nimm direkt Verlinktes dazu.
- Höchstens 2.000 Punkte und 6.000 Linien erscheinen, ausgehend von den am besten verbundenen. Fehlt etwas, steht es darüber.

Das Gerät merkt sich die Auswahl. Auf dem Telefon liegen alle Schalter unter **Zeigen**.

## Nicht verlinkte Erwähnungen

Unter **Verlinkt von** am Seitenende listet **Nicht verlinkte Erwähnungen** Dokumente und Einträge, in denen der Titel dieser Seite vorkommt, ohne dass er verlinkt ist (Titel ab vier Zeichen), oder einer ihrer [Aliasse](/page-tags#aliasse) als ganzes Wort (ab zwei Zeichen); der gefundene Alias steht grau neben dem Treffer. **Verlinken** macht die erste Erwähnung dort zu einem Link auf diese Seite, zuerst über den Titel, sonst über einen Alias – der Text bleibt, wie er dasteht. Ein geöffneter Eintrag zeigt dasselbe für seinen Titel und seine Aliasse unter seinen Eigenschaften.
