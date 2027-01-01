---
keywords: Gruppieren nach, Gruppierung, Swimlanes, Spalten, Ansicht, Kanban, Board, Kalender, Timeline, Gantt, Galerie, Liste, CalDAV, Apple Kalender, Apple Calendar, Thunderbird, Nextcloud, DAVx5, iCal, iCalendar
---

# Ansichten

Eine Datenbank hat beliebig viele Ansichten. Jede zeigt dieselben Einträge mit eigener Darstellung, eigenen Filtern, Sortierungen und Gruppen.

{since=0.12.0} Einträge ohne Wert stehen beim Sortieren immer am Ende, auf- wie absteigend.

{since=0.14.3} Auswahl und Mehrfachauswahl sortieren nach der **Reihenfolge der Optionen** wie die Board-Spalten. Ältere Sortierungen bleiben alphabetisch; im Sortiermenü umstellbar.

![Die Datenbank „Projects“ in der Kalenderansicht: oben die Reiter Table, Board, Calendar, Timeline, Gallery, darunter der November 2026 mit Einträgen](/screenshots/calendar.webp "Eine Datenbank in der Kalenderansicht, mit den Reitern der anderen Ansichten.")

Neue Ansicht: **+** neben den Ansichtsreitern, dann eine der {{facts.views|word}} Darstellungen wählen. **Ansicht und Eigenschaften** steuert, welche Eigenschaften sichtbar sind und in welcher Reihenfolge.

Ein **Rechtsklick auf einen Ansichtsreiter** öffnet sein Menü: **Umbenennen**, **Duplizieren**, **Einstellungen …**, **Als Standardansicht festlegen**, **Nach links**, **Nach rechts** und **Ansicht löschen** (die Einträge bleiben erhalten; die letzte Ansicht ist nicht löschbar). Reiter lassen sich mit der Maus auch **per Ziehen neu anordnen**, ein Doppelklick benennt sie um. {since=0.17.0} **Einstellungen … → Darstellung** macht etwa aus einer Galerie eine Tabelle; Filter, Sortierung, Gruppierung und Eigenschaften bleiben. Auf Touchscreens scrollen die Reiter beim Wischen; langes Drücken öffnet das Menü.

**Standardansicht:** Die Ansicht beim ersten Öffnen (sonst die erste), mit einem Stern im Reiter. {since=0.17.1} Danach öffnet sich deine letzte, auf jedem Gerät; Links auf eine Ansicht gehen vor.

## Einträge per Ziehen ordnen

In Tabelle, Liste, Feed, Board und Galerie lassen sich Einträge am **Griff** (⋮⋮) an eine andere Stelle ziehen; Karten im Board und in der Galerie auch mit der Maus an der ganzen Karte.

- **Maus:** Ein einfacher Klick öffnet weiterhin den Eintrag bzw. am Griff den Dialog **Eintrag verschieben**. Beim Ziehen zeigt eine blaue Linie, wo der Eintrag landet. Über einer Gruppenüberschrift landet er am Ende dieser Gruppe (und wechselt die Gruppe).
- **Am Rand scrollen:** Nahe am Rand der Tabelle, des Boards oder des Fensters scrollt die Ansicht mit, waagrecht wie senkrecht.
- **Abbrechen:** <kbd>Esc</kbd> während des Ziehens legt alles zurück, nichts wird geändert.
- **Touchscreens:** Den Griff kurz halten (etwa 0,3 Sekunden), bis sich der Eintrag abhebt, dann ziehen. Ein schnelles Wischen über den Griff scrollt wie gewohnt; ein kurzes Tippen öffnet **Eintrag verschieben**. Im Board ziehen Griff und Spaltengriff sofort.
- **Tastatur:** Den Griff fokussieren, <kbd>Leertaste</kbd> hebt den Eintrag an, <kbd>↑</kbd>/<kbd>↓</kbd> verschieben ihn (im Board <kbd>←</kbd>/<kbd>→</kbd> in die Nachbarspalte, <kbd>Pos1</kbd>/<kbd>Ende</kbd> an den Anfang oder das Ende), <kbd>Leertaste</kbd> oder <kbd>Enter</kbd> legt ab, <kbd>Esc</kbd> bricht ab. Screenreader hören jede Position. ++Alt ↑/↓++ verschiebt weiterhin sofort um eine Stelle.
- Ein Eintrag lässt sich so auch auf eine **Datenbank in der Seitenleiste** ziehen (siehe [Einträge kopieren und verschieben](/databases#eintraege-kopieren-und-verschieben)).

## Tabelle

- Zellen direkt bearbeiten, Einträge über den Titel als Seite öffnen.
- Spalten an ihrer Überschrift auf eine andere Spalte ziehen – sie landen davor (blaue Linie) –, an den Rändern in der Breite ändern. Auf Touchscreens die Überschrift erst kurz halten. Ein Rechtsklick öffnet [ihr Menü](/properties-and-formulas#menue-der-spaltenueberschrift).
- **Fußzeile** {since=0.15.0}: **Neue Zeile**, darunter eine schmale Zeile mit Anzahl und Berechnungen unter ihren Spalten.
- **Gruppieren:** Chip **Gruppieren** → **Gruppieren nach** (voreingestellt **Keine Gruppierung**) gruppiert die Tabelle, **Untergruppen nach** fügt eine Ebene hinzu und **Weitere Ebenen …** bis zu fünf. Gruppen lassen sich einklappen und zeigen Zusammenfassungen.
- **Spalten fixieren** {since=0.15.0}: Die Titelspalte bleibt beim seitlichen Scrollen stehen. **Spalte fixieren** im [Spaltenmenü](/properties-and-formulas#menue-der-spaltenueberschrift) hält weitere links fest, **Fixierung lösen** gibt sie frei; ihre Zellen bleiben bearbeitbar. Auf dem Smartphone bleibt nur die erste (höchstens 40 % breit).
- **Seiten** {since=0.15.0} unter **Ansicht konfigurieren**: 20 bis 200 Einträge pro Seite statt Nachladen beim Scrollen, Blättern in der Fußzeile („1–50 von 65.904“). Neue Suche, Filter und Sortierung beginnen auf Seite 1.
- Beim Scrollen bleibt die Kopfzeile oben stehen, auch in Dokumenten, geöffneten Einträgen und der geteilten Ansicht. {since=0.9.7}
- **Zellen umbrechen** unter **Ansicht konfigurieren** zeigt den ganzen Inhalt jeder Zelle auf mehreren Zeilen (höchstens zehn, dann „…“). Pro Ansicht, auch in verknüpften Datenbanken und veröffentlichten Tabellen. {since=0.12.3} Bilder einer Dateien-Eigenschaft stehen dann als Vorschauen nebeneinander; ein Klick öffnet sie zum Durchblättern. {since=0.16.0} Ohne diese Einstellung bleibt eine Zeile niedrig: Von Auswahlwerten, Personen und Relationen zeigt sie die ersten vier und dahinter die Zahl der übrigen („+3“). {since=0.17.1}
- Pro Ansicht unter **Ansicht konfigurieren**: **Zeilen abwechselnd hinterlegen** {since=0.16.0} hinterlegt jede zweite Zeile dezent. **Tabellenstil** {since=0.16.0}: **Klassisch** (voreingestellt) mit Rahmen, Spaltenlinien und hinterlegten Kopfzeilen oder **Minimal** nur mit feinen Linien zwischen den Zeilen. **Alle Gruppen einklappen** und **ausklappen** sind Symbole am Ende der Reiterzeile (am Computer beim Darüberfahren).

## Board

Die Kanban-Ansicht gruppiert Karten in Spalten, etwa nach Status, Auswahl, Person oder Relation.

- Karten per Drag and Drop verschieben – in eine andere Spalte ändert das die gruppierende Eigenschaft; die Zielspalte öffnet der Karte eine Lücke.
- **Neu** am Fuß einer Spalte legt einen Eintrag direkt in dieser Gruppe an.
- Spalten umsortieren, ausblenden oder einklappen; „Ohne Gruppe“ sammelt Einträge ohne Wert und erscheint nur, wenn es solche gibt – oder während du eine Karte ziehst, um dort ihre Gruppe zu entfernen. {since=0.11.6}
- **Gruppe hinzufügen** rechts neben den Spalten legt einen eigenen Status an, etwa „Warten auf Kunde“, als neue Option der gruppierenden Auswahl-Eigenschaft und eigene Spalte.
- Ohne Auswahl-Eigenschaft legt **Gruppe hinzufügen** eine Eigenschaft „Status“ mit deiner Gruppe als erster Option an und gruppiert das Board danach; die Einträge bleiben in „Ohne Gruppe“. Ein Hinweis über dem Board öffnet **Gruppieren nach**. {since=0.13.3}
- **Spalten und Swimlanes:** Der Chip **Gruppieren** in der Werkzeugleiste öffnet **Gruppieren nach**: **Automatisch** – die Voreinstellung – nimmt die erste Auswahl-Eigenschaft, oder du wählst eine beliebige Eigenschaft. Ist eine Eigenschaft gewählt, teilt **Swimlanes nach** das Board nach einer zweiten in Zeilen (**Keine Swimlanes** entfernt sie); darunter folgen **Leere Gruppen ausblenden** und **Gruppen sortieren**.
- {since=0.14.1} Karten zeigen jede angehakte Eigenschaft mit Wert, auf festen Zeilen: Titel, Relationen, Personen, Datum, Rest. {since=0.17.0} Kästchen auch leer. **Spalten einfärben** unter **Ansicht konfigurieren** (voreingestellt an) tönt die Spalten.
- Bei Mehrfachauswahl und Relationen kann eine Karte in mehreren Spalten erscheinen; Verschieben ersetzt nur die jeweilige Zuordnung.
- Griff und Öffnen-Symbol erscheinen mit der Maus beim Darüberfahren oder Fokus. Auf Touchgeräten bleiben sie stehen: Karten am Griff ziehen (Wischen scrollt), Spalten am Griff ⋮⋮ ihrer Überschrift, mit der Maus an der Überschrift. <kbd>Esc</kbd> bricht ab. {since=0.14.1}

## Kalender

Monat, Woche und Tag nach einem Datumsfeld.

- Woche und Tag zeigen ein Stundenraster mit Ganztagszeile und nebeneinander angeordneten Überschneidungen.
- Die **Wochenübersicht** zeigt die Tage als große Felder ohne Stundenraster: erst ganztägige Einträge, dann nach Uhrzeit. Auf dem Handy in zwei Spalten, das achte Feld ist der erste Tag der Folgewoche. {since=0.17.1}
- **Kalenderwochen** zeigt die Wochennummern: ab Montag nach ISO 8601, ab Sonntag ist die Woche mit dem 1. Januar die erste. {since=0.17.1}
- Termine in 15-Minuten-Schritten verschieben, an den Rändern verlängern oder verkürzen.
- Ganztägige Einträge (Monatsansicht und Ganztagszeile) mit der Maus auf einen anderen Tag ziehen, auf Touchgeräten nach kurzem Halten {since=0.16.1}; <kbd>Esc</kbd> bricht ab. Mit der Tastatur verschiebt ++Alt ←/→++ einen fokussierten Eintrag um einen Tag, ++Alt ↑/↓++ in der Monatsansicht um eine Woche.
- Klick auf eine Stunde legt einen Termin an, **Ganztägig +** einen ganztägigen.
- Jede Ansicht hat eine eigene Zeitzone; ohne Einstellung gilt die des Browsers. Weicht sie von der deines Geräts ab, steht sie unter der Kopfzeile; sonst öffnet **Zeitzone** bei den Optionen das Feld. {since=0.11.0}
- **Wochenbeginn** (Montag oder Sonntag) lässt sich pro Ansicht festlegen; ohne Einstellung folgt er der Sprache der lesenden Person – Sonntag in [English (US)](/languages), sonst Montag.
- Tastatur: ++Alt ↑/↓++ verschiebt um 15 Minuten, ++Alt ←/→++ um einen Tag. Pfeiltasten wechseln die Stunde, <kbd>Enter</kbd> legt einen Termin an. {since=0.18.0}
- **Auf dem Smartphone** {since=0.11.0}: Das Symbol neben dem Monat (**Kalenderoptionen**) öffnet Ansicht, Datum und die übrigen Optionen. Tippe auf einen Tag, um seine Einträge darunter zu sehen, mit Griff ⋮⋮ zum Verschieben und **+ Neu**. Die Woche zeigt drei Tage auf einmal und lässt sich seitlich wischen.

### Kalender abonnieren

**Abonnieren** in der Kalenderansicht erzeugt deinen persönlichen Link für Apple Kalender, Google Kalender oder Outlook. Er zeigt die Einträge dieser Ansicht mit ihren Filtern – nur, was du sehen darfst – und Wiederholungen als Serien. Der Link ist geheim und nur einmal sichtbar; **Neuen Link erzeugen** macht den alten ungültig, **Abo beenden** schaltet ihn ab. Verlierst du den Zugriff auf die Datenbank, liefert der Link nichts mehr.

### In beide Richtungen synchronisieren (CalDAV)

Im selben Dialog richtet **Zugang einrichten** eine Synchronisation für Apple Kalender, Thunderbird oder DAVx⁵ (Android) ein. Dort angelegte, verschobene, umbenannte oder gelöschte Termine landen in der Datenbank. Ein neuer Termin – hier wie beim Kalender-Sync unten – bekommt die Werte, die die Filter der Ansicht verlangen (etwa „Zuständig ist Anna“), damit er im Kalender bleibt; Titel und Datum kommen aus dem Termin. {since=0.13.0}

- **Zugangsdaten**: Du bekommst Server, Benutzername und ein Passwort, das nur einmal angezeigt wird.
- **Apple**: **In Apple Kalender einrichten** (in der App, in Safari oder auf dem Mac) lädt ein Konfigurationsprofil mit dem Account – installieren unter Einstellungen → **Profil geladen**. Mehrere Kalender auf einmal: **Einstellungen → Kalender & Issues → Auf iPhone, iPad und Mac**. Von Hand: Account hinzufügen → Andere → CalDAV-Account, Typ „Manuell“.
- **Thunderbird und DAVx⁵**: Sie nehmen die Kalender-Adresse direkt.
- **Mehrere Geräte**: Jedes Profil bekommt einen eigenen Zugang, ein auf dem Mac eingerichteter Kalender läuft also weiter, wenn du das Profil auf dem iPhone installierst. **Zugang beenden** oder **Neues Passwort erzeugen** beendet alle Zugänge zu diesem Kalender, auch die der Profile.
- **Rechte**: Es gelten deine Rechte – wer die Datenbank nur lesen darf, kann im Kalender nichts ändern. Workflow und Automationen gelten wie bei jeder Änderung.

Für Google Kalender (ohne CalDAV-Konten) gibt es den Kalender-Sync unten.

### Kontakte als Adressbuch (CardDAV)

Kontakte-Datenbanken lassen sich wie Kalender abonnieren – als Adressbuch in Apple Kontakte, Thunderbird oder DAVx⁵, nur lesend, mit denselben Zugängen (Passwort nur einmal sichtbar) und einem Konfigurationsprofil für iPhone, iPad und Mac. Siehe [Als Adressbuch abonnieren](/contacts#als-adressbuch-abonnieren-carddav).

### Mit Google Kalender oder Outlook synchronisieren

Mit dem **Kalender-Sync** hältst du eine Ansicht mit Datum und einen Kalender in Google Kalender, Microsoft Outlook / 365 oder auf einem CalDAV-Server (Nextcloud, iCloud, Fastmail, mailbox.org, Radicale … {since=0.11.5}) in beide Richtungen gleich – persönlich, mit deinem eigenen Konto.

::: steps

1. **Einstellungen → Kalender & Issues → Kalender verbinden** führt Schritt für Schritt durch Art, Zugang, Kalender und Ansicht {since=0.14.1}; bei Google und Microsoft meldest du dich beim Anbieter an.
   Bei CalDAV {since=0.11.5}: Server-Adresse (meist genügt der Server, z. B. `caldav.icloud.com`, `caldav.fastmail.com`, `dav.mailbox.org` oder deine Nextcloud), Benutzername und ein **App-Passwort** (bei iCloud Pflicht: appleid.apple.com → Anmeldung und Sicherheit → App-spezifische Passwörter). Flowplan sucht deine Kalender selbst, bietet nur die an, in die es schreiben darf, und speichert das Passwort verschlüsselt. Serien kommen als einzelne Einträge je Termin im Zeitraum an; änderst oder löschst du einen davon, betrifft das nur diesen Termin der Serie, die Regel selbst änderst du im Kalender. Erinnerungen, Teilnehmende und Ort eines Termins bleiben stehen, wenn Flowplan ihn ändert.
2. In der Datenbank **… → Verbindungen → Kalender-Sync** öffnen {since=0.18.0}, die Ansicht, das Konto und den Kalender wählen und **Verbinden**.

:::

Noch keine Datenbank? Wähle in **Kalender verbinden** unter **Wo** „Neue Datenbank anlegen“. {since=0.17.0}

Was synchronisiert wird:

- **Titel** ↔ Titel des Termins.
- **Datum** ↔ Beginn und Ende: Datum ohne Uhrzeit wird ein ganztägiger Termin, Datum mit Uhrzeit ein Termin mit Uhrzeit. Die Ansicht bestimmt, welche Datumseigenschaften Beginn und Ende sind; die Zeitzone der Kalenderansicht gilt für Termine ohne eigene Zeitzone.
- **Dokument des Eintrags** → Beschreibung, als reiner Text mit Link zurück zum Eintrag. Nur in diese Richtung: Eine im Kalender geänderte Beschreibung lässt das Dokument unberührt; nur ein neuer Termin bringt seine mit. {since=0.14.0}
- **Neu, geändert, gelöscht** – in beide Richtungen. Im Kalender gelöschte Termine landen im Papierkorb der Datenbank.

Gut zu wissen:

- Flowplan gleicht **alle zehn Minuten** ab und holt dabei nur Änderungen; **Jetzt synchronisieren** im Dialog sofort.
- {since=0.18.0} Die erste Synchronisierung zeigt ihren Fortschritt und läuft bei geschlossenem Fenster weiter. Lehnt der Kalender einen Termin ab, gehen die anderen trotzdem hinüber.
- {since=0.14.0} Gemischte Uhrzeiten gehen ganztägig hinaus; der Dialog zeigt jede Synchronisierung mit **Jetzt synchronisieren**, **Synchronisierung beenden** und **Hierher verschieben**.
- **Konflikte**: Ändern beide Seiten denselben Termin, gewinnt die spätere Änderung; das Protokoll hält es fest.
- **Rechte**: Nur Einträge, die du sehen und bearbeiten darfst, gehen in den Kalender und werden vom Kalender geändert. Workflow und Automationen gelten wie bei jeder Änderung.
- **Zeitraum**: Termine von 90 Tagen zurück bis ein Jahr voraus. Wiederholte Termine kommen als einzelne Einträge an; ein wiederholter Eintrag geht mit seinem ersten Termin hinaus.
- **Trennen** im Menü `⋯` unter **Einstellungen → Kalender & Issues** {since=0.16.0} beendet alle Synchronisierungen dieser Verbindung. Den Zugriff widerrufst du zusätzlich bei Google oder Microsoft.
- Die Administration richtet die Anbieter einmal ein, siehe [Konfiguration](/configuration-integrations#kalender-sync).

## Sprints

Backlog, Sprints mit Ziel und Zeitraum, Burndown und Velocity – siehe [Projekte, Tickets und Sprints](/projects-and-tickets#sprints).

## Lernen {since=0.10.0}

Karteikarten mit Wiederholung in Abständen; die Filter der Ansicht wählen einen Teilstapel – siehe [Lernkarten](/flashcards).

## Timeline

Die [Timeline](/timeline) zeigt Einträge mit Zeitraum als Balken auf einer Zeitachse, mit Zoom, Meilensteinen und Abhängigkeiten.

## Galerie

Karten mit Vorschaubild und allen angehakten, ausgefüllten Eigenschaften (wie im Board). Das Bild kommt aus Inhalt, Cover oder einer Dateien-Eigenschaft, füllend oder eingepasst.

{since=0.14.0} Neue Galerien starten mit **Cover, sonst erstes Bild**.

**Gruppieren** {since=0.16.0} fasst Karten in einklappbaren Gruppen zusammen, wie in Tabellen.

## Liste

Kompakte Zeilen mit Titel und so vielen ausgefüllten Eigenschaften, wie hineinpassen (Handy: drei). {since=0.17.0}

Ziehe den rechten Rand der Titel, um ihre Breite festzulegen: Die Eigenschaften folgen dann direkt dahinter; ein Doppelklick stellt wieder automatisch ein. {since=0.13.3}

## Feed

Einträge samt Dokumentinhalt untereinander, wie ein Blog oder ein Protokoll. Titel, **Eintrag öffnen** oder die Kommentaranzahl öffnen den vollständigen Eintrag. Weitere Einträge laden in Schritten von 20.

{since=0.13.4} **Kompakt** zeigt Dokumente formatiert – mit Codeblöcken, Tabellen und Listen –, aber auf eine feste Höhe gekürzt und unten ausgeblendet; **Vollständigen Inhalt anzeigen** klappt sie auf.

{since=0.14.0} Der Pfeil eines Eintrags klappt ihn auf Titel und Eigenschaften ein, **Alle einklappen** / **Alle ausklappen** gilt für alle – gemerkt je Ansicht, auf allen Geräten.

## Checkliste {since=0.14.2}

Aufgaben groß abhaken, gruppiert: [Checkliste](/databases-on-phones#checkliste).

## Diagramm

**Diagramm konfigurieren** (nur mit Bearbeitungsrechten) wählt Säulen, Balken, Linie oder Donut, die Gruppierung und die Berechnung – Anzahl, Summe, Mittelwert, Minimum, Maximum. Datumswerte lassen sich nach Tag, Woche, Monat oder Jahr zusammenfassen. Ein Klick auf einen Datenpunkt zeigt die zugehörigen Einträge; **Auswertung als CSV** exportiert alle Werte – auch für Leser, mit den Einträgen, die sie lesen dürfen.

Diagramme passen in die Breite; Datum und Zahlen folgen dem Format ihrer Eigenschaft. {since=0.17.0}

- **Datenreihen** teilen jede Gruppe nach einer weiteren Eigenschaft auf, nebeneinander oder gestapelt.
- **Weitere Werte** stellen bis zu vier zusätzliche Berechnungen neben den Hauptwert, etwa „Summe von Kosten“ neben „Summe von Umsatz“ je Monat. Jeder Wert wird eine eigene Reihe mit Legende; beides zusammen – Datenreihen und weitere Werte – geht nicht.

**Sankey-Diagramm (Flüsse)** lässt jeden Eintrag vom Wert seiner **Quelle** zum Wert seines **Ziels** fließen – etwa *Von* und *Nach* – mit einem Eintrag je Fluss (Anzahl) oder der Summe einer Zahl-Eigenschaft als Betrag; optional mit **Einheit** wie `€`. Gleiche Werte in Quelle und Ziel sind ein Knoten, so lassen sich Flüsse über mehrere Stufen verketten. Die Wertetabelle listet jeden Fluss („Lohn → Budget“), ein Klick zeigt seine Einträge. Flüsse, die einen Kreis schließen, oder negative Beträge fehlen im Bild (ein Hinweis sagt, wie viele), stehen aber in Tabelle und CSV. Als Block im Dokument: [Flussdiagramme](/math-and-code#formeln-diagramme-und-code).

## Formular

Sammelt Einträge über ein Formular, auch von Personen ohne Konto. Siehe [Formulare](/forms).

## Verknüpfte Datenbanken

In einem Dokument zeigt `/db` eine Ansicht einer vorhandenen Datenbank. Die Einbettung hat eigene Ansichten, Filter und Sortierungen; Einträge und ihre Änderungen gehören weiter zur Quelle. Der Quellname im Kopf öffnet die vollständige Datenbank.

Im Blockmenü unter **Anzeige** {since=0.18.0} blendet **Kompakt** Kopf und Leiste für alle Lesenden aus, **Volle Breite** nutzt die ganze Fensterbreite – siehe [Blöcke](/blocks#verknuepfte-datenbanken-kompakt-und-volle-breite). {since=0.13.0}

Zum Lesen braucht man Zugriff auf Dokument und Quelle. Die Einbettung erteilt keine zusätzlichen Rechte, **Löschen** entfernt nur den Block.

### Nur die Einträge dieses Eintrags {since=0.12.3}

Steht die verknüpfte Datenbank im Inhalt eines Eintrags, kann ihr Filter auf den Eintrag selbst zeigen: Wähle bei einer Relation zur Datenbank des Eintrags den Wert **Dieser Eintrag**. Im Inhalt eines Projekts zeigt eine Ansicht der Aufgaben mit *Projekt ist Dieser Eintrag* dann nur die Aufgaben dieses Projekts. Alle Aufgaben bleiben in einer gemeinsamen Datenbank.

- **Neu** in dieser Ansicht verknüpft die neue Aufgabe gleich mit dem Projekt, auch wenn die Relation in der Ansicht ausgeblendet ist.
- In einer **Datensatzvorlage** bleibt *Dieser Eintrag* ein Verweis auf den jeweiligen Eintrag: Jedes Projekt, das du aus der Vorlage anlegst, zeigt seine eigenen Aufgaben.
- Beim Einfügen mit `/db` legt **Nur Einträge zeigen, die mit diesem Eintrag verknüpft sind** den Filter in einem Schritt an, mit der ersten Relation der gewählten Datenbank zu diesem Eintrag.
- Du siehst nur Einträge, die du auch in der Quelle sehen darfst. Auf einer normalen Seite steht *Dieser Eintrag* für keinen Eintrag; ein Hinweis in der Einbettung sagt das.
