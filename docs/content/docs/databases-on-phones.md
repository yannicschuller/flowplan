---
keywords: Checkliste, Einkaufsliste, Packliste, abhaken, Handy, Smartphone, iPhone, Android, mobil, Karten, Kartenansicht, wischen, Wischgeste, Schnell hinzufügen, Mehrfachauswahl, lang drücken, Datenbank auf dem Handy
---

# Datenbanken auf dem Handy

Auf dem Handy zeigt Flowplan Tabellenansichten als Liste von Karten statt als breites Raster. Das gilt im Browser und in den Apps für iPhone und Android, denn sie zeigen die Web-App. Auf Tablets und größeren Bildschirmen bleibt alles, wie es ist.

## Karten statt Tabelle {since=0.14.0}

- Jede Karte zeigt den Titel und darunter bis zu vier Eigenschaften als kleine Chips – Status, Fälligkeit, Person und Ähnliches.
- Flowplan wählt sie selbst, in dieser Reihenfolge: Status oder Auswahl, Datum, Person, Checkbox, Tags. Eigenschaften, die die Ansicht ausblendet oder die in keinem Eintrag einen Wert haben, lässt es aus.
- Selbst wählen: **Ansicht und Eigenschaften** → **Darstellung** → **Auf dem Handy zeigen**. **Automatisch wählen** ausschalten und bis zu vier Eigenschaften ankreuzen. Die Wahl gehört zur Ansicht und gilt für alle.
- Das Tabellensymbol in der Werkzeugzeile (**Als Tabelle zeigen**) zeigt die echte Tabelle, an derselben Stelle führt **Als Karten zeigen** zurück. Die Tabelle behält die Ansichten als Chips, dieselbe Werkzeugzeile und das **+** in der Leiste unten. Flowplan merkt sich das pro Ansicht auf diesem Gerät. {since=0.14.1}
- Verknüpfte Datenbanken in Dokumenten bleiben Tabellen.
- Große Datenbanken laden ihre Karten beim Scrollen nach und nach, wie die Tabelle.

## Ansichten und Werkzeuge {since=0.14.0}

- Oben stehen die Ansichten als Chips, die sich seitlich wischen lassen. Darunter **Suchen**, **Filter**, **Sortieren** und **Gruppieren** – jedes öffnet einen Bereich vom unteren Rand. Weiter rechts in derselben Zeile: Export, Import und die Werkzeuge der Datenbank.
- Der Chip der offenen Ansicht trägt ein **⋯**: Tippen darauf öffnet das Menü der Ansicht von unten – **Umbenennen**, **Duplizieren**, **Einstellungen …**, **Als Standardansicht festlegen**, **Nach links**, **Nach rechts** und **Ansicht löschen** (mit Rückfrage), wie das Menü eines Tabs am Computer. Langes Drücken auf einen Chip öffnet das Menü jeder Ansicht. Wer die Datenbank nur lesen darf, bekommt kein Menü. {since=0.14.1}
- Board, Kalender, Liste und alle anderen Ansichten haben dieselben Chips und dieselbe Werkzeugzeile wie die Tabelle. **Gruppieren** steht nur dort, wo die Ansicht es kann. {since=0.16.1}
- Im Filterbereich steht jede Bedingung als Satz über ihren Feldern, etwa „Status ist nicht Erledigt“. **Bedingung hinzufügen** fügt eine weitere hinzu, **Alle entfernen** leert den Filter, **Fertig** schließt den Bereich; daneben steht, wie viele Einträge übrig bleiben. Eine Bedingung ohne Wert verschwindet beim Schließen. {since=0.17.0} Sortieren hat unten dieselben Knöpfe, Gruppieren **Zurücksetzen** und **Fertig**.
- Aktive Filter stehen als Chips unter der Leiste; das ✕ eines Chips entfernt den Filter.
- Beim Scrollen nach unten klappt die Leiste weg, beim Scrollen nach oben kommt sie zurück.
- Eine Datenbank **in einer Seite oder einem Eintrag** hat eine einzige Zeile: links die Tabs der Ansichten, daneben **Suchen**, **Ansicht**, **Neu** und **⋯**. **Ansicht** enthält **Sortieren**, **Filtern**, **Gruppieren** und **Eigenschaften**; Importieren und Exportieren stehen unter **⋯**. {since=0.18.0}

## Einträge öffnen und durchblättern {since=0.14.0}

- Ein Eintrag öffnet sich immer bildschirmfüllend – aus jeder Ansicht, aus verknüpften Datenbanken, **Meine Aufgaben**, der Suche und über Links {since=0.17.0}: oben eine schmale Leiste, darunter groß der Titel und die Eigenschaften als Zeilen einer Gruppe – links der Name, rechts der Wert. Tippen auf eine Zeile öffnet ihren Editor als Bereich vom unteren Rand (Status, Person, Tags …). Darunter folgt der Inhalt; die Leiste zum Formatieren erscheint erst, wenn du im Text schreibst.
- In der Leiste steht, wo der Eintrag in der Ansicht steht, etwa **3 von 24**. Seitlich wischen oder die Pfeile daneben öffnen den vorherigen oder nächsten Eintrag – in der Reihenfolge und mit den Filtern der Ansicht. Kommst du von woanders, führt Zurück wieder dorthin und **Zur Datenbank** zu den anderen Einträgen. {since=0.17.0}
- **⋯** rechts oben sammelt alles Weitere: Favorit, Link kopieren und Teilen, **Lesemodus** (beim Lesen steht dort **Bearbeiten**), **Duplizieren**, **Erinnern …**, **Verschieben nach …** und **Kopieren nach …**, ganz unten **In den Papierkorb**. **Mehr …** hat Export und Drucken, Symbol und Cover, die Rechte, **Eigenschaften anordnen** und **Layout anpassen**. Der Knopf **⋯** einer Karte öffnet dasselbe Menü. {since=0.18.0}
- **Mehr … → Eigenschaften anordnen** zeigt vor jeder Eigenschaft einen Griff; Tippen darauf bietet **Nach oben** und **Nach unten**. **Fertig** blendet die Griffe wieder aus.
- **Datum:** Tippen auf ein Datum öffnet einen eigenen Bereich mit **Heute**, **Morgen**, **Nächste Woche** und **Kein Datum**, einem Kalender, dem Schalter **Uhrzeit** mit Stunde und Minute (im 24- oder 12-Stunden-Format deiner Einstellung) und der **Erinnerung**. Jede Wahl gilt sofort; **Fertig** schließt den Bereich. Eine gesetzte Erinnerung steht klein unter dem Datum. Derselbe Bereich öffnet sich beim Datum in einer Tabellenzelle und bei einem [Datum im Text](/links-and-mentions). {since=0.18.0}
- Wer nur lesen darf, sieht die Werte ohne Editor; gesperrte Seiten und gesperrte Eigenschaften lassen sich auch hier nicht ändern.

## Wischen auf Karten {since=0.14.0}

- **Nach rechts:** Der Eintrag ist erledigt – die Checkbox „Erledigt“ wird angehakt (ist sie schon angehakt, wird der Haken entfernt). Ohne Checkbox springt der Status zur nächsten Option. **Rückgängig** in der Meldung nimmt das zurück.
- **Nach links:** **Verschieben**, **Duplizieren** und **In den Papierkorb** erscheinen hinter der Karte. Gelöschte Einträge holt **Rückgängig** zurück.
- Nur seitliches Wischen zählt: Wer nach oben oder unten scrollt, löst nichts aus. In den Apps gibt es dazu eine kurze Vibration.
- Ohne Wischen geht dasselbe über das Menü **⋯** jeder Karte; dort wählst du mit **Status ändern …** auch jeden anderen Status. {since=0.17.0}

## Schnell hinzufügen {since=0.14.0}

- Das runde **+** in der Mitte der Leiste unten öffnet in einer Datenbank einen kleinen Bereich: oben groß der Titel, darunter die zwei, drei wichtigsten Eigenschaften als Zeilen, gewählt wie auf den Karten. Tippen auf eine Zeile öffnet ihren eigenen Bereich – beim Datum mit **Heute**, **Morgen** und Kalender.
- **Speichern** legt den Eintrag an und schließt den Bereich. **Speichern & nächster** leert ihn für den nächsten Eintrag – praktisch für mehrere hintereinander.
- Es gibt nur dieses eine **+**, in jeder Ansicht, und es verdeckt keinen Eintrag. Auf anderen Seiten legt es eine neue Seite an. {since=0.16.1}
- Filtert die Ansicht, bekommt der neue Eintrag die Werte der Filter, damit er sichtbar bleibt – wie bei **Neu** in der Tabelle.

## Mehrere Einträge auswählen {since=0.14.0}

- Lang auf eine Karte drücken wählt sie aus; danach wählt ein Tippen weitere Karten aus oder ab.
- Unten erscheint eine Leiste: **Status**, **Person** und **Datum** setzen einen Wert für alle ausgewählten Einträge, **Verschieben** bringt sie in eine andere Datenbank, **In den Papierkorb** löscht sie. Das ✕ hebt die Auswahl auf.

## Gruppen einklappen {since=0.14.0}

- Gruppierte Ansichten zeigen Abschnitte mit der Anzahl ihrer Einträge. Tippen auf die Überschrift klappt einen Abschnitt ein und wieder aus.
- Was du einklappst, merkt sich Flowplan für dich – auf allen deinen Handys. Die eingeklappten Gruppen der Ansicht für alle bleiben davon unberührt.

## Checkliste {since=0.14.2}

Die Ansicht **Checkliste** macht aus einer Aufgabendatenbank – mit einer Checkbox „Erledigt“ oder einem Status – eine Liste zum Abhaken: für Einkauf, Packliste oder nächste Schritte. Du findest sie unter **+** neben den Ansichten, nur bei solchen Datenbanken; auf großen Bildschirmen funktioniert sie genauso.

- Jeder Eintrag ist eine Zeile mit einem großen Kästchen; ein Tippen auf den Titel öffnet ihn. Bis zu drei kleine Angaben darunter – Menge, Fälligkeit, Person – wählst du unter **Ansicht konfigurieren** bei **Unter dem Titel zeigen**.
- **Gruppieren nach** (ebenfalls dort) nimmt eine Auswahl-Eigenschaft, etwa den Gang im Laden oder einen Kontext wie @unterwegs; die Gruppen folgen der Reihenfolge ihrer Optionen. **Leere Gruppen ausblenden** lässt Optionen ohne Einträge weg.
- Abgehakte Einträge klappen in **Erledigt (n)** am Ende ihrer Gruppe – oder mit **Erledigte Einträge → Eingeklappt am Ende der Liste** am Ende der ganzen Liste. Nimmst du das Häkchen weg, rutscht der Eintrag zurück nach oben. Was du auf- oder zuklappst, merkt sich Flowplan je Ansicht für dich, auf allen Geräten.
- **+ Hinzufügen** unter jeder Gruppe: tippen, <kbd>Enter</kbd> – der Eintrag bekommt den Wert der Gruppe und die Werte, die die Filter der Ansicht verlangen. Eine Ansicht mit dem Filter *Ort = Hütte* legt also für die Hütte an. Mehrere eingefügte Zeilen werden je ein Eintrag.
- **Erledigte in den Papierkorb** legt die abgehakten Einträge in den Papierkorb, **Alle wieder öffnen** macht sie für die nächste Reise wieder offen. Beides fragt vorher nach und bietet **Rückgängig**.
- Abhaken, Hinzufügen und Löschen klappen auch offline und werden gesendet, sobald das Gerät wieder online ist. Wer nur lesen darf, sieht die Kästchen ausgegraut, ohne **+ Hinzufügen** und die Knöpfe darüber.
- Veröffentlicht erscheint die Checkliste nur zum Lesen, mit abgehakten und offenen Einträgen, wenn ihre Erledigt-Eigenschaft öffentlich ist.

## Neu laden und Menüs {since=0.16.0}

- Ganz oben die Karten, die Tabelle oder die Liste nach unten ziehen: Ein runder Pfeil kommt mit, und lässt du hinter der Schwelle los, lädt die Datenbank neu. Posteingang und **Meine Aufgaben** gehen genauso. Bei reduzierten Bewegungen folgt der Pfeil dem Finger nicht.
- Das **⋯** einer Karte und das Menü nach langem Drücken öffnen als Blatt von unten mit Griff, Titel und **Schließen**; nach unten wischen schließt es.
- In der Tabelle öffnet ein Datum seinen Editor als Bereich vom unteren Rand mit dem Namen der Eigenschaft, nicht mehr als kleines Feld neben der Zelle.
- **Speichern** beim Schnell hinzufügen sowie **Erledigt** und **In den Papierkorb** im **⋯** einer Karte geben dieselbe kurze Vibration wie das Wischen.

Mehr zu den Ansichten: [Ansichten](/views). Zu den Apps: [Apps für iPhone, iPad und Android](/mobile-apps).
