---
keywords: Gruppieren nach, Gruppierung, Swimlanes, Spalten, Ansicht, Kanban, Board, Kalender, Timeline, Gantt, Galerie, Liste, CalDAV, Apple Kalender, Apple Calendar, Thunderbird, Nextcloud, DAVx5, iCal, iCalendar
---

# Ansichten

Eine Datenbank kann beliebig viele Ansichten haben. Jede Ansicht zeigt dieselben Einträge mit eigener Darstellung, eigenen Filtern, Sortierungen und Gruppen.

{since=0.12.0} Einträge ohne Wert stehen beim Sortieren immer am Ende, auf- wie absteigend.

{since=0.14.3} Auswahl und Mehrfachauswahl sortieren nach der **Reihenfolge der Optionen** wie die Board-Spalten. Ältere Sortierungen bleiben alphabetisch; im Sortiermenü umstellbar.

![Die Datenbank „Projects“ in der Kalenderansicht: oben die Reiter Table, Board, Calendar, Timeline, Gallery, darunter der November 2026 mit Einträgen](/screenshots/calendar.webp "Eine Datenbank in der Kalenderansicht, mit den Reitern der anderen Ansichten.")

Neue Ansicht: **+** neben den Ansichtsreitern, dann eine der {{facts.views|word}} Darstellungen anklicken. {since=0.15.1} **Ansichtseinstellungen** (Regler-Symbol rechts in der Werkzeugleiste) öffnen am rechten Rand ein Panel mit Unterseiten: **Layout** wechselt die Darstellung der Ansicht an Ort und Stelle, **Sichtbarkeit der Eigenschaften** trennt **Angezeigt** und **Ausgeblendet** (**Alle ausblenden** / **Alle anzeigen**, Reihenfolge per Ziehen), dazu **Filter**, **Sortieren**, **Gruppieren** und **Weitere Einstellungen**. **Esc** geht eine Seite zurück. Die Werkzeugleiste zeigt Filter, Sortieren, Automationen (Blitz), Suche und Einstellungen als Symbole. Das Filter-Symbol zeigt unter den Reitern eine Chip-Zeile: Ein Chip je Bedingung öffnet sie in einem kleinen Panel (**Filter löschen**, **Erweitert …**), **+ Filter** wählt die Eigenschaft der nächsten; **Exportieren** und **Importieren** stehen im **…**-Menü. **Neu** hat daneben einen Pfeil mit den Vorlagen der Datenbank und **Verknüpfung in der Seitenleiste**. Auf dem Smartphone bleibt es beim Dialog **Ansicht und Eigenschaften**.

Ein **Rechtsklick** oder Klick auf den gezeigten Ansichtsreiter öffnet sein Menü: **Umbenennen**, **Einstellungen …**, **Link zur Ansicht kopieren**, **Ansicht zur Seitenleiste hinzufügen**, **Als Standardansicht festlegen**, **Nach links**, **Nach rechts**, **Duplizieren** und **Ansicht löschen** (Einträge bleiben erhalten; die letzte Ansicht ist nicht löschbar). Mit der Maus **per Ziehen umsortieren**, Doppelklick benennt um. Auf Touchscreens scrollen die Reiter beim Wischen; langes Drücken öffnet das Menü mit **Nach links** und **Nach rechts**.

**Standardansicht:** Die Ansicht, die beim Öffnen der Datenbank zuerst erscheint – etwa das Board statt der Tabelle. Ohne Einstellung ist es die erste Ansicht. Ein kleiner Stern im Reiter markiert sie; einstellbar auch in den Einstellungen der Ansicht (praktisch auf dem Handy).

## Einträge per Ziehen ordnen

In Tabelle, Liste, Feed, Board und Galerie lassen sich Einträge am **Griff** (⋮⋮) an eine andere Stelle ziehen; Karten im Board und in der Galerie auch mit der Maus an der ganzen Karte.

- **Maus:** Erst nach ein paar Pixeln Bewegung beginnt das Ziehen – ein einfacher Klick öffnet weiterhin den Eintrag bzw. am Griff den Dialog **Eintrag verschieben**. Während des Ziehens folgt eine angehobene Kopie dem Zeiger, und eine blaue Linie zeigt, wo der Eintrag landet. Über einer Gruppenüberschrift landet er am Ende dieser Gruppe (und wechselt die Gruppe).
- **Am Rand scrollen:** Nahe am Rand der Tabelle, des Boards oder des Fensters scrollt die Ansicht mit, waagrecht wie senkrecht.
- **Abbrechen:** <kbd>Esc</kbd> während des Ziehens legt alles zurück, nichts wird geändert.
- **Touchscreens:** Den Griff kurz halten (etwa 0,3 Sekunden), bis sich der Eintrag abhebt, dann ziehen. Ein schnelles Wischen über den Griff scrollt wie gewohnt; ein kurzes Tippen öffnet **Eintrag verschieben**. Im Board ziehen Griff und Spaltengriff sofort.
- **Tastatur:** Den Griff fokussieren, <kbd>Leertaste</kbd> hebt den Eintrag an, <kbd>↑</kbd>/<kbd>↓</kbd> verschieben ihn (im Board <kbd>←</kbd>/<kbd>→</kbd> in die Nachbarspalte, <kbd>Pos1</kbd>/<kbd>Ende</kbd> an den Anfang oder das Ende), <kbd>Leertaste</kbd> oder <kbd>Enter</kbd> legt ab, <kbd>Esc</kbd> bricht ab. Screenreader hören jede Position. ++Alt ↑/↓++ verschiebt weiterhin sofort um eine Stelle.
- Ein Eintrag lässt sich so auch auf eine **Datenbank in der Seitenleiste** ziehen (siehe [Einträge kopieren und verschieben](/databases#eintraege-kopieren-und-verschieben)).

## Tabelle

- Zellen direkt bearbeiten, Einträge über den Titel als Seite öffnen.
- Spalten an ihrer Überschrift auf eine andere Spalte ziehen – sie landen davor (blaue Linie) –, an den Rändern in der Breite ändern. Auf Touchscreens die Überschrift erst kurz halten. Ein Rechtsklick öffnet [ihr Menü](/properties-and-formulas#menue-der-spaltenueberschrift).
- **Fußzeile** {since=0.15.0}: **Neue Zeile**, darunter eine schmale Zeile mit Anzahl und Berechnungen unter ihren Spalten.
- **Gruppieren:** **Ansichtseinstellungen → Gruppieren** → **Gruppieren nach** (voreingestellt **Keine Gruppierung**) gruppiert die Tabelle, **Untergruppen nach** fügt eine Ebene hinzu und **Weitere Ebenen …** bis zu fünf. Gruppen lassen sich einklappen und zeigen Zusammenfassungen.
- **Spalten fixieren** {since=0.15.0}: Die Titelspalte bleibt beim seitlichen Scrollen stehen. **Spalte fixieren** im [Spaltenmenü](/properties-and-formulas#menue-der-spaltenueberschrift) hält weitere links fest, **Fixierung lösen** gibt sie frei; ihre Zellen bleiben bearbeitbar. Auf dem Smartphone bleibt nur die erste (höchstens 40 % breit).
- **Seiten** {since=0.15.0} unter **Ansichtseinstellungen → Weitere Einstellungen**: 20 bis 200 Einträge pro Seite statt Nachladen beim Scrollen, Blättern in der Fußzeile („1–50 von 65.904“). Neue Suche, Filter und Sortierung beginnen auf Seite 1.
- Beim Scrollen nach unten bleibt die Kopfzeile mit den Spaltennamen oben stehen – auf der ganzen Seite, in einer Datenbank in einem Dokument, in einem geöffneten Eintrag und in der geteilten Ansicht. Sie scrollt seitlich mit den Zeilen mit und verschwindet erst, wenn das Ende der Tabelle vorbei ist. {since=0.9.7}
- **Zellen umbrechen** unter **Ansichtseinstellungen → Weitere Einstellungen** zeigt den ganzen Inhalt jeder Zelle: Text bricht um, Mehrfachauswahlen, Relationen und Personen stehen auf mehreren Zeilen, und jede Zeile wird so hoch wie ihre höchste Zelle – höchstens zehn Zeilen je Zelle, danach folgt „…“. Die Einstellung gehört zur Ansicht und gilt für alle, auch in verknüpften Datenbanken und veröffentlichten Tabellen. Ausgeschaltet bleibt jede Zeile einzeilig. {since=0.12.3}
- **Zeilen abwechselnd hinterlegen** {since=0.15.1} unter **Ansichtseinstellungen → Weitere Einstellungen** hinterlegt jede zweite Zeile dezent (pro Ansicht, anfangs aus).

## Board

Die Kanban-Ansicht gruppiert Karten in Spalten, etwa nach Status, Auswahl, Person oder Relation.

- Karten per Drag and Drop verschieben – in eine andere Spalte ändert das die gruppierende Eigenschaft; die Zielspalte öffnet der Karte eine Lücke.
- **Neu** am Fuß einer Spalte legt einen Eintrag direkt in dieser Gruppe an.
- Spalten umsortieren, ausblenden oder einklappen; „Ohne Gruppe“ sammelt Einträge ohne Wert und erscheint nur, wenn es solche gibt – oder während du eine Karte ziehst, um dort ihre Gruppe zu entfernen. {since=0.11.6}
- **Gruppe hinzufügen** rechts neben den Spalten legt einen eigenen Status an, etwa „Warten auf Kunde“, als neue Option der gruppierenden Auswahl-Eigenschaft und eigene Spalte.
- Ohne Auswahl-Eigenschaft legt **Gruppe hinzufügen** eine Eigenschaft „Status“ mit deiner Gruppe als erster Option an und gruppiert das Board danach; die Einträge bleiben in „Ohne Gruppe“. Ein Hinweis über dem Board öffnet **Gruppieren nach**. {since=0.13.3}
- **Spalten und Swimlanes:** **Ansichtseinstellungen → Gruppieren** öffnet **Gruppieren nach**: **Automatisch** – die Voreinstellung – nimmt die erste Auswahl-Eigenschaft, oder du wählst eine beliebige Eigenschaft. Ist eine Eigenschaft gewählt, teilt **Swimlanes nach** das Board nach einer zweiten in Zeilen (**Keine Swimlanes** entfernt sie); darunter folgen **Leere Gruppen ausblenden** und **Gruppen sortieren**.
- {since=0.14.1} Karten zeigen jede angehakte Eigenschaft mit Wert, auf festen Zeilen: Titel, Relationen (grau mit Symbol oder Punkt), Personen, Datum, Rest. **Spalten einfärben** unter **Ansichtseinstellungen → Weitere Einstellungen** (voreingestellt an) tönt jede Spalte in der Farbe ihrer Option.
- Bei Mehrfachauswahl und Relationen kann eine Karte in mehreren Spalten erscheinen; Verschieben ersetzt nur die jeweilige Zuordnung.
- Griff und Öffnen-Symbol erscheinen mit der Maus beim Darüberfahren oder Fokus. Auf Touchgeräten bleiben sie stehen: Karten am Griff ziehen (Wischen scrollt), Spalten am Griff ⋮⋮ ihrer Überschrift, mit der Maus an der Überschrift. <kbd>Esc</kbd> bricht ab. {since=0.14.1}

## Kalender

Monats-, Wochen- und Tagesansicht nach einem Datumsfeld.

- Woche und Tag zeigen ein Stundenraster mit Ganztagszeile und nebeneinander angeordneten Überschneidungen.
- Termine in 15-Minuten-Schritten verschieben, an den Rändern verlängern oder verkürzen.
- Ganztägige Einträge (Monatsansicht und Ganztagszeile) mit der Maus auf einen anderen Tag ziehen, auf Touchgeräten am Griff ⋮⋮; der Zieltag ist gestrichelt umrandet, <kbd>Esc</kbd> bricht ab. Mit der Tastatur verschiebt ++Alt ←/→++ einen fokussierten Eintrag um einen Tag, ++Alt ↑/↓++ in der Monatsansicht um eine Woche.
- Klick auf eine Stunde legt einen Termin an, **Ganztägig +** einen Ganztagseintrag.
- Jede Ansicht hat eine eigene Zeitzone; ohne Einstellung gilt die des Browsers. Weicht sie von der deines Geräts ab, steht sie unter der Kopfzeile; sonst öffnet **Zeitzone** bei den Optionen das Feld. {since=0.11.0}
- **Wochenbeginn** (Montag oder Sonntag) lässt sich pro Ansicht festlegen; ohne Einstellung folgt er der Sprache der Person, die den Kalender ansieht – Sonntag in [English (US)](/languages), sonst Montag.
- Tastatur: ++Alt ↑/↓++ verschiebt um 15 Minuten, ++Alt ←/→++ um einen Tag.
- **Auf dem Smartphone** {since=0.11.0}: Oben stehen nur **‹ Heute ›** und der Monat; das Symbol rechts daneben (**Kalenderoptionen**) öffnet Ansicht, Wochenbeginn, Wochenenden, Datum, Zeitzone und **Abonnieren**. Der Monat zeigt alle sieben Tage mit den Titeln als kurze Balken. Tippe auf einen Tag, um seine Einträge darunter zu sehen – mit Griff ⋮⋮ zum Verschieben auf einen anderen Tag, dem Kalendersymbol für den Termin und **+ Neu** für einen Eintrag an diesem Tag. Die Woche zeigt drei Tage auf einmal und lässt sich seitlich wischen.

### Kalender abonnieren

**Abonnieren** in der Kalenderansicht erzeugt deinen persönlichen Link für Apple Kalender, Google Kalender oder Outlook. Er zeigt die Einträge dieser Ansicht mit ihren Filtern – nur, was du sehen darfst – und Wiederholungen als Serien. Der Link ist geheim und nur einmal sichtbar; **Neuen Link erzeugen** macht den alten ungültig, **Abo beenden** schaltet ihn ab. Verlierst du den Zugriff auf die Datenbank, liefert der Link nichts mehr.

### In beide Richtungen synchronisieren (CalDAV)

Im selben Dialog richtet **Zugang einrichten** eine Synchronisation für Apple Kalender, Thunderbird oder DAVx⁵ (Android) ein. Dort angelegte, verschobene, umbenannte oder gelöschte Termine landen in der Datenbank. Ein neuer Termin – hier wie beim Kalender-Sync unten – bekommt die Werte, die die Filter der Ansicht verlangen (etwa „Zuständig ist Anna“), damit er im Kalender bleibt; Titel und Datum kommen aus dem Termin. {since=0.13.0}

- **Zugangsdaten**: Du bekommst Server, Benutzername und ein Passwort, das nur einmal angezeigt wird.
- **Apple**: **In Apple Kalender einrichten** (in der App, in Safari oder auf dem Mac) lädt ein Konfigurationsprofil mit dem Account – installieren unter Einstellungen → **Profil geladen**. Mehrere Kalender auf einmal: **Einstellungen → Kalender & Issues → Kalender auf iPhone, iPad und Mac**. Von Hand: Account hinzufügen → Andere → CalDAV-Account, Typ „Manuell“.
- **Thunderbird und DAVx⁵**: Sie nehmen die Kalender-Adresse direkt.
- **Mehrere Geräte**: Jedes Profil bekommt einen eigenen Zugang, ein auf dem Mac eingerichteter Kalender läuft also weiter, wenn du das Profil auf dem iPhone installierst. **Zugang beenden** oder **Neues Passwort erzeugen** beendet alle Zugänge zu diesem Kalender, auch die der Profile.
- **Rechte**: Es gelten deine Rechte – wer die Datenbank nur lesen darf, kann im Kalender nichts ändern. Workflow und Automationen gelten wie bei jeder Änderung.

Google Kalender kennt keine CalDAV-Konten; dafür gibt es den Kalender-Sync unten.

### Kontakte als Adressbuch (CardDAV)

Kontakte-Datenbanken lassen sich wie Kalender abonnieren – als Adressbuch in Apple Kontakte, Thunderbird oder DAVx⁵, nur lesend, mit denselben Zugängen (Passwort nur einmal sichtbar) und einem Konfigurationsprofil für iPhone, iPad und Mac. Siehe [Als Adressbuch abonnieren](/contacts#als-adressbuch-abonnieren-carddav).

### Mit Google Kalender oder Outlook synchronisieren

Mit dem **Kalender-Sync** hältst du eine Ansicht mit Datum und einen Kalender in Google Kalender, Microsoft Outlook / 365 oder auf einem CalDAV-Server (Nextcloud, iCloud, Fastmail, mailbox.org, Radicale … {since=0.11.5}) in beide Richtungen gleich – persönlich, mit deinem eigenen Konto.

::: steps

1. **Einstellungen → Kalender & Issues → Kalender verbinden** führt Schritt für Schritt durch Art, Zugang, Kalender und Ansicht {since=0.14.1}; bei Google und Microsoft meldest du dich beim Anbieter an.
   Bei CalDAV {since=0.11.5}: Server-Adresse (meist genügt der Server, z. B. `caldav.icloud.com`, `caldav.fastmail.com`, `dav.mailbox.org` oder deine Nextcloud), Benutzername und ein **App-Passwort** (bei iCloud Pflicht: appleid.apple.com → Anmeldung und Sicherheit → App-spezifische Passwörter). Flowplan sucht deine Kalender selbst, bietet nur die an, in die es schreiben darf, und speichert das Passwort verschlüsselt. Serien kommen als einzelne Einträge je Termin im Zeitraum an; änderst oder löschst du einen davon, betrifft das nur diesen Termin der Serie, die Regel selbst änderst du im Kalender. Erinnerungen, Teilnehmende und Ort eines Termins bleiben stehen, wenn Flowplan ihn ändert.
2. In der Datenbank unter **…** **Kalender-Sync** öffnen {since=0.12.1}, die Ansicht, das Konto und den Kalender wählen und **Verbinden**.

:::

Was synchronisiert wird:

- **Titel** ↔ Titel des Termins.
- **Datum** ↔ Beginn und Ende: Datum ohne Uhrzeit wird ein ganztägiger Termin, Datum mit Uhrzeit ein Termin mit Uhrzeit. Die Ansicht bestimmt, welche Datumseigenschaften Beginn und Ende sind; die Zeitzone der Kalenderansicht gilt für Termine ohne eigene Zeitzone.
- **Dokument des Eintrags** → Beschreibung, als reiner Text mit Link zurück zum Eintrag. Nur in diese Richtung: Eine im Kalender geänderte Beschreibung lässt das Dokument unberührt; nur ein neuer Termin bringt seine mit. {since=0.14.0}
- **Neu, geändert, gelöscht** – in beide Richtungen. Im Kalender gelöschte Termine landen als Einträge im Papierkorb der Datenbank.

Gut zu wissen:

- Flowplan gleicht **alle zehn Minuten** ab und holt dabei nur Änderungen; **Jetzt synchronisieren** im Dialog sofort.
- {since=0.14.0} Gemischte Uhrzeiten gehen ganztägig hinaus; der Dialog zeigt jede Synchronisierung mit **Jetzt synchronisieren**, **Synchronisierung beenden** und **Hierher verschieben**.
- **Konflikte**: Ändern beide Seiten denselben Termin, gewinnt die spätere Änderung. Das Protokoll hält jeden Konflikt fest.
- **Rechte**: Nur Einträge, die du sehen und bearbeiten darfst, gehen in den Kalender und werden vom Kalender geändert. Workflow und Automationen gelten wie bei jeder Änderung.
- **Zeitraum**: Termine von 90 Tagen zurück bis ein Jahr voraus. Wiederholte Termine aus dem Kalender kommen als einzelne Einträge an; ein wiederholter Eintrag geht mit seinem ersten Termin in den Kalender.
- **Trennen** unter **Einstellungen → Kalender & Issues** beendet alle Synchronisierungen dieser Verbindung. Den Zugriff kannst du zusätzlich in deinem Google- oder Microsoft-Konto widerrufen.
- Die Administration muss die Anbieter einmal einrichten, siehe [Konfiguration](/configuration-integrations#kalender-sync).

## Sprints

Backlog, Sprints mit Ziel und Zeitraum, Burndown und Velocity – siehe [Projekte, Tickets und Sprints](/projects-and-tickets#sprints).

## Lernen {since=0.10.0}

Karteikarten mit Wiederholung in Abständen; die Filter der Ansicht wählen einen Teilstapel – siehe [Lernkarten](/flashcards).

## Timeline

Die [Timeline](/timeline) zeigt Einträge mit Zeitraum als Balken auf einer Zeitachse, mit Zoom, Meilensteinen und Abhängigkeiten.

## Galerie

Karten mit Vorschaubild und allen angehakten Eigenschaften, die einen Wert haben (wie im Board). Das Bild kommt wahlweise aus dem Inhalt des Eintrags, seinem Cover oder einer Dateien-Eigenschaft, füllend oder eingepasst.

{since=0.14.0} Neue Galerien starten mit **Cover, sonst erstes Bild**.

## Liste

Kompakte Zeilen mit Titel und bis zu drei ausgefüllten Eigenschaften, gut für lange Sammlungen.

Ziehe den rechten Rand der Titel, um ihre Breite festzulegen: Die Eigenschaften folgen dann direkt dahinter statt am rechten Rand. Die Breite gilt für die Ansicht; ein Doppelklick auf den Rand stellt wieder automatisch ein. Auf dem Handy bleiben Titel und Eigenschaften untereinander. {since=0.13.3}

## Feed

Einträge samt Dokumentinhalt untereinander, wie ein Blog oder ein Protokoll. Titel, **Eintrag öffnen** oder die Kommentaranzahl öffnen den vollständigen Eintrag. Weitere Einträge laden in Schritten von 20.

{since=0.13.4} **Kompakt** zeigt Dokumente formatiert – mit Codeblöcken, Tabellen und Listen –, aber auf eine feste Höhe gekürzt und unten ausgeblendet; **Vollständigen Inhalt anzeigen** klappt sie auf.

{since=0.14.0} Der Pfeil eines Eintrags klappt ihn auf Titel und Eigenschaften ein, **Alle einklappen** / **Alle ausklappen** gilt für alle – gemerkt je Ansicht, auf allen Geräten.

## Checkliste {since=0.14.2}

Aufgaben groß abhaken, gruppiert: [Checkliste](/databases-on-phones#checkliste).

## Diagramm

**Diagramm konfigurieren** (nur mit Bearbeitungsrechten) wählt Säulen, Balken, Linie oder Donut, die Gruppierung und die Berechnung – Anzahl, Summe, Mittelwert, Minimum, Maximum. Datumswerte lassen sich nach Tag, Woche, Monat oder Jahr zusammenfassen. Ein Klick auf einen Datenpunkt zeigt die zugehörigen Einträge; **Auswertung als CSV** exportiert alle Werte – auch für Leser, mit den Einträgen, die sie lesen dürfen.

- **Datenreihen** teilen jede Gruppe nach einer weiteren Eigenschaft auf, nebeneinander oder gestapelt.
- **Weitere Werte** stellen bis zu vier zusätzliche Berechnungen neben den Hauptwert, etwa „Summe von Kosten“ neben „Summe von Umsatz“ je Monat. Jeder Wert wird eine eigene Reihe mit Legende; beides zusammen – Datenreihen und weitere Werte – geht nicht.

**Sankey-Diagramm (Flüsse)** ist eine weitere Diagrammart: Jeder Eintrag fließt vom Wert seiner **Quelle** zum Wert seines **Ziels** – zwei Eigenschaften, etwa *Von* und *Nach* – mit einem Eintrag je Fluss (Anzahl) oder der Summe einer Zahl-Eigenschaft als Betrag; optional mit **Einheit** wie `€`. Gleiche Werte in Quelle und Ziel sind ein Knoten, so lassen sich Flüsse über mehrere Stufen verketten. Die Wertetabelle listet jeden Fluss („Lohn → Budget“), ein Klick zeigt seine Einträge. Flüsse, die einen Kreis schließen, oder negative Beträge fehlen im Bild (ein Hinweis sagt, wie viele), stehen aber in Tabelle und CSV. Als Block im Dokument gibt es Flussdiagramme auch, siehe [Flussdiagramme](/math-and-code#formeln-diagramme-und-code).

## Formular

Sammelt Einträge über ein Formular, auch von Personen ohne Konto. Siehe [Formulare](/forms).

## Verknüpfte Datenbanken

In einem Dokument zeigt `/db` eine Ansicht einer vorhandenen Datenbank. Die Einbettung hat eigene Ansichten, Filter und Sortierungen; Einträge und ihre Änderungen gehören weiter zur Quelle. Der Quellname im Kopf öffnet die vollständige Datenbank.

Im Blockmenü blendet **Kompakt** Kopf und Leiste für alle Lesenden aus, **Volle Breite** nutzt die ganze Fensterbreite – siehe [Blöcke](/blocks#verknuepfte-datenbanken-kompakt-und-volle-breite). {since=0.13.0}

Zum Lesen braucht man Zugriff auf Dokument und Quelle. Die Einbettung erteilt keine zusätzlichen Rechte, **Entfernen** löscht nur den Block.

### Nur die Einträge dieses Eintrags {since=0.12.3}

Steht die verknüpfte Datenbank im Inhalt eines Eintrags, kann ihr Filter auf den Eintrag selbst zeigen: Wähle bei einer Relation zur Datenbank des Eintrags den Wert **Dieser Eintrag**. Im Inhalt eines Projekts zeigt eine Ansicht der Aufgaben mit *Projekt ist Dieser Eintrag* dann nur die Aufgaben dieses Projekts. Alle Aufgaben bleiben in einer gemeinsamen Datenbank.

- **Neu** in dieser Ansicht verknüpft die neue Aufgabe gleich mit dem Projekt, auch wenn die Relation in der Ansicht ausgeblendet ist.
- In einer **Datensatzvorlage** bleibt *Dieser Eintrag* ein Verweis auf den jeweiligen Eintrag: Jedes Projekt, das du aus der Vorlage anlegst, zeigt seine eigenen Aufgaben.
- Beim Einfügen mit `/db` legt **Nur Einträge zeigen, die mit diesem Eintrag verknüpft sind** den Filter in einem Schritt an, mit der ersten Relation der gewählten Datenbank zu diesem Eintrag.
- Du siehst nur Einträge, die du auch in der Quelle sehen darfst. Auf einer normalen Seite steht *Dieser Eintrag* für keinen Eintrag; ein Hinweis in der Einbettung sagt das.
