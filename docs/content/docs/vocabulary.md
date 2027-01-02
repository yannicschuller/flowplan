---
keywords: Vokabular, Glossar, Begriffe, Begriff, Definition, Erklärung, Synonyme, Aliasse, Fachbegriffe, Abkürzungen, Wörterbuch, markieren, unterstrichen, Tooltip, Terminologie
---

# Vokabular

Ein Vokabular sammelt die Begriffe deines Teams und erklärt sie dort, wo sie stehen: Flowplan markiert sie in Dokumenten, Einträgen und Whiteboards und zeigt beim Überfahren die Erklärung.

Der erste Schritt ist immer, eine Datenbank zum Vokabular zu machen. Erst danach kannst du Begriffe auch direkt aus einem Text aufnehmen.

## Vokabular anlegen {since=0.17.0}

Jede Datenbank kann ein Vokabular sein. Öffne in der Datenbank das Menü **⋯ → Vokabular** und schalte **Diese Datenbank ist ein Vokabular** ein (Bearbeitungsrecht nötig). Jeder Eintrag ist dann ein Begriff:

- **Titel:** der Begriff.
- **[Aliasse](/properties-and-formulas#aliasse):** Synonyme, Abkürzungen und gebeugte Formen, etwa „Verträge“ zu „Vertrag“. Sie werden genauso markiert.
- **Inhalt des Eintrags:** die Erklärung, mit Formatierung, Links und Bildern. Ist er leer, erscheint die erste ausgefüllte Text-Eigenschaft.

Schneller geht es mit der Vorlage **Glossar** aus dem [Marktplatz](/marketplace): Sie bringt Definition, Bereich und Aliasse mit und ist schon ein Vokabular. Ein Arbeitsbereich kann mehrere Vokabulare haben.

## Aussehen der Markierung {since=0.17.0}

Im selben Dialog wählst du für jedes Vokabular:

- **Markierung:** gepunktete, gestrichelte, durchgezogene oder gewellte Linie oder ein farbiger Hintergrund. Voreingestellt ist eine dünne gepunktete Linie.
- **Farbe:** eine der Optionsfarben oder keine.
- **Farbe je Begriff nach:** eine Auswahl-Eigenschaft, etwa **Bereich**. Jeder Begriff nimmt dann die Farbe seiner Option; Begriffe ohne Wert behalten die Farbe des Vokabulars.

## Mehrzahl mit -s markieren {since=0.18.0}

Schalte im selben Dialog **Auch mit -s am Ende markieren** ein, dann gehören „APIs“ zu „API“ und „Teams“ zu „Team“, ohne eigene Aliasse. Das gilt für alle Titel und Aliasse des Vokabulars und ist zuerst ausgeschaltet.

- **Ein kleines s am Wortende:** „LTS“ bleibt eine andere Abkürzung als „LT“.
- **Kein automatisches -s** bekommen Namen, die auf s, ß, x, z, ein Zeichen oder eine einzelne Zahl enden, etwa „Box“, „C++“ oder „Version 3“, und Namen in anderen Schriften. „MP3s“ wird erkannt.
- **Eigene Namen gehen vor:** Ist „News“ selbst Titel oder Alias, auch in einem anderen Vokabular, das dort gilt, erscheint dieser Eintrag und nicht „New“.

Andere Formen wie „Verträge“ trägst du weiter als Alias ein.

## Nur in bestimmten Bereichen markieren {since=0.17.1}

Ein Vokabular gilt im ganzen Arbeitsbereich. Soll es nur für ein Team gelten, wählst du im selben Dialog unter **Gilt** die Option **Nur in ausgewählten Bereichen** und hakst die Bereiche an. Unterbereiche gehören dazu.

- **Es zählt der Bereich der Seite, zu der der Text gehört.** Bei einem Eintrag ist das der Bereich seiner Datenbank. Stehen zwei Seiten nebeneinander oder ist eine in die andere eingebettet, gilt für jede ihr eigener. Ein synchronisierter Block richtet sich nach der Seite, die ihn zeigt.
- **Verschiebst du eine Seite** in einen anderen Bereich, wechseln die Markierungen mit.
- **Gelöschte Bereiche:** Liegt ein gewählter Bereich im Papierkorb, wird dort nichts markiert; nach dem Wiederherstellen gilt er wieder. Sind alle gewählten Bereiche endgültig gelöscht, markiert das Vokabular nichts, bis du neu wählst.
- **Bereiche, die du nicht siehst,** nennt der Dialog nicht beim Namen. Er sagt nur, dass es weitere gibt, und lässt sie beim Speichern stehen.
- **Verschlüsselte Bereiche** stehen nicht zur Wahl.

Die Wahl ändert nur, wo markiert wird. Wer die Begriffe lesen darf, regeln weiterhin die Rechte der Datenbank. Beim Verschieben der Datenbank in einen anderen Arbeitsbereich, in Vorlagen und beim Import ohne die gewählten Bereiche gilt das Vokabular wieder im ganzen Arbeitsbereich.

## Erklärung ansehen {since=0.17.0}

Fahr mit der Maus über einen markierten Begriff oder tippe ihn auf dem Handy oder Tablet an. Die Karte zeigt den Begriff, seine Aliasse und die Erklärung; Links darin kannst du anklicken, Seitenlinks öffnen im selben Fenster. **Eintrag öffnen** führt zum Begriff. Ein Link auf den Eintrag, etwa in einer Verknüpfung, zeigt dieselbe Karte {since=0.18.0}. In schreibgeschützten Seiten erreichst du die erste Stelle jedes Begriffs auch mit <kbd>Tab</kbd>: <kbd>Enter</kbd> springt in die Karte, <kbd>Esc</kbd> schließt sie.

## Begriff aus einem Text aufnehmen {since=0.17.0}

Dafür braucht der Arbeitsbereich schon [ein Vokabular](#vokabular-anlegen), also eine Datenbank, in der **Diese Datenbank ist ein Vokabular** eingeschaltet ist. Ohne eines fehlt der Eintrag im Textmenü.

Markiere dann im Dokument ein Wort oder eine kurze Wortgruppe und wähl im Textmenü **Zum Vokabular hinzufügen**. Du kannst die Erklärung gleich dazuschreiben oder mit **Hinzufügen und öffnen** im Eintrag weiterarbeiten. Bei mehreren Vokabularen wählst du eines aus; die, die im Bereich des Textes gelten, stehen oben. Gibt es den Begriff schon, heißt der Eintrag **Im Vokabular öffnen**. Fehlt der Eintrag trotz Vokabular, darfst du in keinem davon Einträge anlegen.

Die Erklärung landet in der ersten Text-Eigenschaft, die alle lesen dürfen. Hat das Vokabular keine, schreibst du sie im Eintrag.

## Was markiert wird {since=0.17.0}

- **Ganze Wörter, überall:** jedes Vorkommen, ohne auf Groß- und Kleinschreibung oder Akzente zu achten. „API“ in „APIs“ wird nicht markiert, außer du schaltest die [Mehrzahl mit -s](#mehrzahl-mit-s-markieren) ein; für andere Formen gibt es Aliasse. In Schriften ohne Leerzeichen wie Chinesisch, Japanisch oder Thai und im Koreanischen auch innerhalb einer Zeichenkette.
- **Der längste Begriff gewinnt:** „Definition of Done“ geht vor „Definition“.
- **Titel vor Alias** {since=0.17.1}: Ist ein Name bei einem Eintrag der Titel und bei einem anderen ein Alias, erscheint der Eintrag mit dem Titel. So können zwei Einträge einander als Alias nennen.
- **Nicht markiert** wird in Links, Code, Formeln und Erwähnungen, im eigenen Eintrag des Begriffs und in Präsentationen.
- **Whiteboards:** Haftnotizen, Textfelder und der Text von Formen.

Die Markierung ist nur Anzeige. Sie steht nie im Dokument oder im Whiteboard und fehlt deshalb im Verlauf, in Exporten, beim Drucken und auf veröffentlichten Seiten und Freigabelinks. In [verschlüsselten Bereichen](/encrypted-spaces) gibt es weder Vokabulare noch Markierungen.

## Wer die Begriffe sieht {since=0.17.0}

Alle, die die Datenbank lesen dürfen. Eingeschränkte Einträge und Eigenschaften gelten auch hier: Wer einen Begriff nicht lesen darf, sieht weder die Markierung noch den Namen. Gäste sehen nur Vokabulare, die mit ihnen geteilt sind.

Stören dich die Markierungen, schalte sie für dich ab: **Einstellungen → Darstellung & Sprache → Vokabular markieren**. Für andere ändert sich nichts.

## Grenzen {since=0.17.0}

- 5.000 Begriffe je Arbeitsbereich, über alle Vokabulare.
- Begriffe und Aliasse von 2 bis 100 Zeichen.
- 5.000 Markierungen je Dokument.
- Die Karte zeigt die ersten 20 Blöcke der Erklärung; mehr steht im Eintrag.

Neue und geänderte Begriffe erscheinen in offenen Dokumenten nach einem Moment, ohne neu zu laden.
