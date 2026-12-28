---
keywords: Gruppieren nach, Gruppierung, Swimlanes, Spalten, Ansicht, Kanban, Board, Kalender, Timeline, Gantt, Galerie, Liste, CalDAV, Apple Kalender, Apple Calendar, Thunderbird, Nextcloud, DAVx5, iCal, iCalendar
---

# Ansichten

Eine Datenbank hat beliebig viele Ansichten mit eigener Darstellung, Filtern, Sortierungen und Gruppen.

{since=0.12.0} Einträge ohne Wert stehen beim Sortieren immer am Ende, auf- wie absteigend.

{since=0.14.3} Auswahl und Mehrfachauswahl sortieren nach der **Reihenfolge der Optionen** wie die Board-Spalten. Ältere Sortierungen bleiben alphabetisch; im Sortiermenü umstellbar.

![Die Datenbank „Projects“ in der Kalenderansicht: oben die Reiter Table, Board, Calendar, Timeline, Gallery, darunter der November 2026 mit Einträgen](/screenshots/calendar.webp "Eine Datenbank in der Kalenderansicht, mit den Reitern der anderen Ansichten.")

Mit **+** neben den Reitern eine Ansicht anlegen, optional benennen und das Layout wählen. {since=0.15.1} **Ansichtseinstellungen** öffnet rechts **Layout**, **Sichtbarkeit der Eigenschaften**, **Filter**, **Sortieren** und **Gruppieren**. **Esc** führt zurück. Mobil erscheint **Ansicht und Eigenschaften**. **+ Filter** ergänzt eine Bedingung unter den Reitern. **…** bietet Import und Export, der Pfeil neben **Neu** Vorlagen.

Klick auf den aktiven Reiter, Rechtsklick oder langes Drücken öffnet das Menü für Einstellungen, Links, Seitenleistenverknüpfungen, Duplizieren und Löschen. Ziehen sortiert um, Doppelklick benennt um. **Ansichtseinstellungen → Layout** macht etwa aus einer Galerie eine Tabelle; Filter, Sortierung, Gruppierung und Eigenschaften bleiben. Beim Löschen bleiben die Einträge erhalten. Die letzte Ansicht lässt sich nicht löschen.

Die **Standardansicht** mit Stern öffnet sich zuerst, sonst der erste Reiter.

## Einträge per Ziehen ordnen

In Tabelle, Liste, Feed, Board und Galerie am **Griff** (⋮⋮) ziehen, mit der Maus auch an der ganzen Karte.

- Ein Klick öffnet den Eintrag, am Griff **Eintrag verschieben**. Die blaue Linie zeigt das Ziel. Auf einer Gruppenüberschrift landet der Eintrag am Gruppenende.
- Am Rand scrollt die Ansicht automatisch. <kbd>Esc</kbd> bricht ab.
- **Touchscreens:** Den Griff kurz halten (etwa 0,3 Sekunden), bis sich der Eintrag abhebt, dann ziehen. Ein kurzes Tippen öffnet **Eintrag verschieben**. Im Board ziehen Griff und Spaltengriff sofort.
- **Tastatur:** Den Griff fokussieren, <kbd>Leertaste</kbd> hebt den Eintrag an, <kbd>↑</kbd>/<kbd>↓</kbd> verschieben ihn (im Board <kbd>←</kbd>/<kbd>→</kbd> in die Nachbarspalte, <kbd>Pos1</kbd>/<kbd>Ende</kbd> an den Anfang oder das Ende), <kbd>Leertaste</kbd> oder <kbd>Enter</kbd> legt ab, <kbd>Esc</kbd> bricht ab. ++Alt ↑/↓++ verschiebt weiterhin sofort um eine Stelle.
- Ein Eintrag lässt sich so auch auf eine **Datenbank in der Seitenleiste** ziehen (siehe [Einträge kopieren und verschieben](/databases#eintraege-kopieren-und-verschieben)).

## Tabelle

- Zellen direkt bearbeiten, Einträge über den Titel als Seite öffnen.
- Spalten an ihrer Überschrift auf eine andere Spalte ziehen – sie landen davor (blaue Linie) –, an den Rändern in der Breite ändern. Auf Touchscreens die Überschrift erst kurz halten. Ein Klick öffnet [ihr Menü](/properties-and-formulas#menue-der-spaltenueberschrift).
- **Fußzeile** {since=0.15.0}: **Neue Zeile** legt eine Zeile zum Tippen an (**Öffnen** öffnet den Eintrag, **+** links einer Zeile fügt darunter ein), dann Anzahl und Berechnungen; ein Klick öffnet die Auswahl. {since=0.15.1}
- **Gruppieren:** **Ansichtseinstellungen → Gruppieren** → **Gruppieren nach** (voreingestellt **Keine Gruppierung**) gruppiert die Tabelle, **Untergruppen nach** fügt eine Ebene hinzu und **Weitere Ebenen …** bis zu fünf. Gruppen lassen sich einklappen und zeigen Zusammenfassungen.
- **Spalten fixieren** {since=0.15.0}: Die Titelspalte bleibt beim seitlichen Scrollen stehen. **Spalte fixieren** im [Spaltenmenü](/properties-and-formulas#menue-der-spaltenueberschrift) hält weitere links fest, **Fixierung lösen** gibt sie frei; ihre Zellen bleiben bearbeitbar. Auf dem Smartphone bleibt nur die erste (höchstens 40 % breit).
- **Seiten** {since=0.15.0} unter **Weitere Einstellungen**: 20 bis 200 Einträge pro Seite statt Nachladen beim Scrollen, Blättern in der Fußzeile („1–50 von 65.904“). Neue Suche, Filter und Sortierung beginnen auf Seite 1.
- Beim Scrollen nach unten bleibt die Kopfzeile mit den Spaltennamen oben stehen – auch in Dokumenten, geöffneten Einträgen und der geteilten Ansicht. Sie scrollt seitlich mit den Zeilen mit. {since=0.9.7}
- **Zellen umbrechen** unter **Weitere Einstellungen** zeigt den ganzen Inhalt jeder Zelle: Text bricht um, Mehrfachauswahlen, Relationen und Personen stehen auf mehreren Zeilen, höchstens zehn Zeilen je Zelle, danach „…“. Gilt für alle, auch in verknüpften Datenbanken und veröffentlichten Tabellen. {since=0.12.3} Ein Klick auf die nebeneinanderstehenden Dateivorschauen öffnet die Bilder zum Durchblättern. {since=0.16.0}
- **Weitere Einstellungen** bietet **Zeilen abwechselnd hinterlegen** {since=0.16.0} und **Tabellenstil** {since=0.16.0}. **Klassisch** (Standard) zeigt Rahmen, Spaltenlinien und hinterlegte Kopfzeilen, **Minimal** nur feine Zeilenlinien. **Alle Gruppen einklappen** und **ausklappen** stehen am Ende der Reiterzeile (am Computer beim Darüberfahren).

## Board

Die Kanban-Ansicht gruppiert Karten in Spalten, etwa nach Status, Auswahl, Person oder Relation.

- Karten per Drag and Drop verschieben – in eine andere Spalte ändert das die gruppierende Eigenschaft; die Zielspalte öffnet der Karte eine Lücke.
- **Neu** am Fuß einer Spalte, eine umrandete Zeile in der Farbe der Spalte, legt einen Eintrag direkt in dieser Gruppe an.
- Die Überschrift zeigt Namen und Anzahl; **…** öffnet **Gruppen bearbeiten**, **Anzahl ausblenden**, Einklappen, Verschieben, **Gruppe ausblenden** und die Farben der Option {since=0.15.1}. „Ohne Gruppe“ sammelt Einträge ohne Wert und erscheint nur, wenn es solche gibt – oder beim Ziehen einer Karte, um ihre Gruppe zu entfernen. {since=0.11.6}
- **Spalten und Swimlanes:** **Ansichtseinstellungen → Gruppieren** öffnet **Gruppieren nach**: **Automatisch** – die Voreinstellung – nimmt die erste Auswahl-Eigenschaft, oder du wählst eine beliebige Eigenschaft. Ist eine Eigenschaft gewählt, teilt **Swimlanes nach** das Board nach einer zweiten in Zeilen (**Keine Swimlanes** entfernt sie); darunter folgen **Leere Gruppen ausblenden**, **Gruppen sortieren** und **Spalten einfärben**. {since=0.15.1}
- **Gruppen** darunter: ▲▼ sortiert um, das Auge blendet eine Spalte aus (die Einträge bleiben), **Alle ausblenden** alle, **Neue Gruppe** (auch nach der letzten Spalte) legt eine neue Option und Spalte an. {since=0.15.1}
- Ohne Auswahl-Eigenschaft bietet das Board **Gruppe hinzufügen**: Es legt eine Eigenschaft „Status“ mit deiner Gruppe als erster Option an und gruppiert das Board danach; die Einträge bleiben in „Ohne Gruppe“. {since=0.13.3}
- {since=0.14.1} Karten zeigen jede angehakte Eigenschaft mit Wert, auf festen Zeilen: Titel, Relationen (grau mit Symbol oder Punkt), Personen, Datum, Rest, danach die Zahl der Kommentare. {since=0.17.0} Kästchen auch leer. **Spalten einfärben** (voreingestellt an) tönt jede Spalte und ihre Karten in der Farbe ihrer Option.
- Bei Mehrfachauswahl und Relationen steht eine Karte in mehreren Spalten; Verschieben ersetzt nur diese Zuordnung.
- Mit der Maus erscheinen auf einer Karte beim Darüberfahren oder Fokus ein Stift (an Ort und Stelle umbenennen) und **…** (das Menü des Eintrags), unten rechts der Griff. Auf Touchgeräten bleibt er stehen: Karten am Griff ziehen (Wischen scrollt), Spalten am Griff ⋮⋮ ihrer Überschrift. <kbd>Esc</kbd> bricht ab. {since=0.15.1}

## Kalender

Monats-, Wochen- und Tagesansicht nach einem Datumsfeld.

- Woche und Tag: Stundenraster mit Ganztagszeile, Überschneidungen nebeneinander.
- Termine in 15-Minuten-Schritten verschieben, an den Rändern verlängern oder verkürzen.
- Ganztägige Einträge (Monatsansicht und Ganztagszeile) mit der Maus auf einen anderen Tag ziehen, auf Touchgeräten nach kurzem Halten {since=0.16.1}; der Zieltag ist gestrichelt umrandet, <kbd>Esc</kbd> bricht ab. Mit der Tastatur verschiebt ++Alt ←/→++ einen fokussierten Eintrag um einen Tag, ++Alt ↑/↓++ in der Monatsansicht um eine Woche.
- Jede Ansicht hat eine eigene Zeitzone (sonst die des Browsers); weicht sie von der des Geräts ab, steht sie unter der Kopfzeile, sonst in den Optionen. {since=0.11.0}
- **Wochenbeginn** (Montag oder Sonntag) pro Ansicht; ohne Einstellung folgt er der Sprache der Person – Sonntag in [English (US)](/languages), sonst Montag.
- In Woche und Tag verschiebt ++Alt ↑/↓++ um 15 Minuten.
- **Kopfzeile:** links der Monat, rechts **Abonnieren** und **‹ Heute ›**. Die **Kalenderoptionen** halten Ansicht (Monat, Woche, Tag), Datumseigenschaft, Öffnen als, Wochenenden, Symbole, **Titel umbrechen**, Wochenbeginn, **Gehe zu Datum**, Zeitzone und **Meeting planen**. {since=0.15.1}
- Neue Einträge: **+** eines Monatstags (beim Darüberfahren oder per Tastatur), eine Stunde oder **Ganztägig +**. Mehrtägige Einträge sind ein Balken je Woche; ein Rechtsklick öffnet ihr Menü mit **Termin bearbeiten …**. {since=0.15.1}
- **Auf dem Smartphone** {since=0.11.0}: Der Monat zeigt alle sieben Tage mit den Titeln als kurze Balken. Ein Tipp auf einen Tag listet seine Einträge darunter – mit Griff ⋮⋮ zum Verschieben, dem Kalendersymbol für den Termin und **+ Neu**. Die Woche zeigt drei Tage auf einmal und lässt sich seitlich wischen.

### Kalender abonnieren

**Abonnieren** in Kalender oder Timeline (auch im Menü der Ansicht) erzeugt deinen persönlichen Link für Apple Kalender, Google Kalender oder Outlook. Er zeigt die Einträge dieser Ansicht mit ihren Filtern – nur, was du sehen darfst – und Wiederholungen als Serien. Der Link ist geheim und nur einmal sichtbar; **Neuen Link erzeugen** macht den alten ungültig, **Abo beenden** schaltet ihn ab. Verlierst du den Zugriff auf die Datenbank, liefert der Link nichts mehr.

### In beide Richtungen synchronisieren (CalDAV)

Im selben Dialog richtet **Zugang einrichten** eine Synchronisation für Apple Kalender, Thunderbird oder DAVx⁵ (Android) ein. Dort angelegte, verschobene, umbenannte oder gelöschte Termine landen in der Datenbank. Ein neuer Termin – hier wie beim Kalender-Sync unten – bekommt die Werte, die die Filter der Ansicht verlangen (etwa „Zuständig ist Anna“), damit er im Kalender bleibt; Titel und Datum kommen aus dem Termin. {since=0.13.0}

- **Zugangsdaten**: Du bekommst Server, Benutzername und ein Passwort, das nur einmal angezeigt wird.
- **Apple**: **In Apple Kalender einrichten** (in der App, in Safari oder auf dem Mac) lädt ein Konfigurationsprofil mit dem Account – installieren unter Einstellungen → **Profil geladen**. Mehrere Kalender auf einmal: **Einstellungen → Kalender & Issues → Auf iPhone, iPad und Mac**. Von Hand: Account hinzufügen → Andere → CalDAV-Account, Typ „Manuell“.
- **Thunderbird und DAVx⁵**: Sie nehmen die Kalender-Adresse direkt.
- **Mehrere Geräte**: Jedes Profil bekommt einen eigenen Zugang, ein auf dem Mac eingerichteter Kalender läuft also weiter, wenn du das Profil auf dem iPhone installierst. **Zugang beenden** oder **Neues Passwort erzeugen** beendet alle Zugänge zu diesem Kalender, auch die der Profile.
- **Rechte**: Es gelten deine Rechte – wer die Datenbank nur lesen darf, kann im Kalender nichts ändern.

Google Kalender: siehe Kalender-Sync unten.

### Kontakte als Adressbuch (CardDAV)

Kontakte-Datenbanken lassen sich wie Kalender abonnieren – als Adressbuch in Apple Kontakte, Thunderbird oder DAVx⁵, nur lesend, mit denselben Zugängen (Passwort nur einmal sichtbar) und einem Konfigurationsprofil für iPhone, iPad und Mac. Siehe [Als Adressbuch abonnieren](/contacts#als-adressbuch-abonnieren-carddav).

### Mit Google Kalender oder Outlook synchronisieren

Mit dem **Kalender-Sync** hältst du eine Ansicht mit Datum und einen Kalender in Google Kalender, Microsoft Outlook / 365 oder auf einem CalDAV-Server (Nextcloud, iCloud, Fastmail, mailbox.org, Radicale … {since=0.11.5}) in beide Richtungen gleich – persönlich, mit deinem eigenen Konto.

::: steps

1. **Einstellungen → Kalender & Issues → Kalender verbinden** führt Schritt für Schritt durch Art, Zugang, Kalender und Ansicht {since=0.14.1}; bei Google und Microsoft meldest du dich beim Anbieter an.
   Bei CalDAV {since=0.11.5}: Server-Adresse (meist genügt der Server, z. B. `caldav.icloud.com`, `caldav.fastmail.com`, `dav.mailbox.org` oder deine Nextcloud), Benutzername und ein **App-Passwort** (bei iCloud Pflicht: appleid.apple.com → Anmeldung und Sicherheit → App-spezifische Passwörter). Flowplan sucht deine Kalender selbst, bietet nur die an, in die es schreiben darf, und speichert das Passwort verschlüsselt. Serien kommen als einzelne Einträge je Termin im Zeitraum an; änderst oder löschst du einen davon, betrifft das nur diesen Termin der Serie, die Regel selbst änderst du im Kalender. Erinnerungen, Teilnehmende und Ort eines Termins bleiben stehen, wenn Flowplan ihn ändert.
2. In der Datenbank unter **…** **Kalender-Sync** öffnen {since=0.12.1}, die Ansicht, das Konto und den Kalender wählen und **Verbinden**.

:::

Noch keine Datenbank? Wähle in **Kalender verbinden** unter **Wo** „Neue Datenbank anlegen“. {since=0.17.0}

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
- **Trennen** im Menü `⋯` unter **Einstellungen → Kalender & Issues** {since=0.16.0} beendet alle Synchronisierungen dieser Verbindung. Den Zugriff kannst du zusätzlich in deinem Google- oder Microsoft-Konto widerrufen.
- Die Administration muss die Anbieter einmal einrichten, siehe [Konfiguration](/configuration-integrations#kalender-sync).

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

Kompakte Zeilen mit Titel und so vielen ausgefüllten Eigenschaften, wie hineinpassen (Handy: drei). {since=0.17.0} Der Stift beim Darüberfahren benennt um. {since=0.15.1}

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
- **Weitere Werte** stellen bis zu vier zusätzliche Berechnungen neben den Hauptwert. Jeder Wert wird eine eigene Reihe mit Legende; beides zusammen – Datenreihen und weitere Werte – geht nicht.

**Sankey-Diagramm (Flüsse)** lässt jeden Eintrag vom Wert seiner **Quelle** zum Wert seines **Ziels** fließen – etwa *Von* und *Nach* – mit einem Eintrag je Fluss (Anzahl) oder der Summe einer Zahl-Eigenschaft als Betrag; optional mit **Einheit** wie `€`. Gleiche Werte in Quelle und Ziel sind ein Knoten, so lassen sich Flüsse über mehrere Stufen verketten. Die Wertetabelle listet jeden Fluss; ein Klick zeigt seine Einträge. Flüsse, die einen Kreis schließen, oder negative Beträge fehlen im Bild (ein Hinweis sagt, wie viele), stehen aber in Tabelle und CSV.

## Formular

Sammelt Einträge über ein Formular, auch von Personen ohne Konto. Siehe [Formulare](/forms).

## Verknüpfte Datenbanken

In einem Dokument zeigt `/db` eine Ansicht einer vorhandenen Datenbank. Die Einbettung hat eigene Ansichten, Filter und Sortierungen; Einträge gehören weiter zur Quelle. Der Quellname im Kopf öffnet die vollständige Datenbank.

Im Blockmenü blendet **Kompakt** Kopf und Leiste für alle Lesenden aus, **Volle Breite** nutzt die ganze Fensterbreite – siehe [Blöcke](/blocks#verknuepfte-datenbanken-kompakt-und-volle-breite). {since=0.13.0}

Zum Lesen braucht man Zugriff auf Dokument und Quelle. Die Einbettung erteilt keine zusätzlichen Rechte, **Löschen** entfernt nur den Block.

### Nur die Einträge dieses Eintrags {since=0.12.3}

Steht die verknüpfte Datenbank im Inhalt eines Eintrags, kann ihr Filter auf den Eintrag selbst zeigen: Wähle bei einer Relation zur Datenbank des Eintrags den Wert **Dieser Eintrag**. Im Inhalt eines Projekts zeigt eine Ansicht der Aufgaben mit *Projekt ist Dieser Eintrag* dann nur die Aufgaben dieses Projekts. Alle Aufgaben bleiben in einer gemeinsamen Datenbank.

- **Neu** in dieser Ansicht verknüpft die neue Aufgabe gleich mit dem Projekt, auch wenn die Relation in der Ansicht ausgeblendet ist.
- In einer **Datensatzvorlage** bleibt *Dieser Eintrag* ein Verweis auf den jeweiligen Eintrag: Jedes Projekt, das du aus der Vorlage anlegst, zeigt seine eigenen Aufgaben.
- Beim Einfügen mit `/db` legt **Nur Einträge zeigen, die mit diesem Eintrag verknüpft sind** den Filter in einem Schritt an, mit der ersten Relation der gewählten Datenbank zu diesem Eintrag.
- Du siehst nur Einträge, die du auch in der Quelle sehen darfst. Auf einer normalen Seite steht *Dieser Eintrag* für keinen Eintrag; ein Hinweis in der Einbettung sagt das.
