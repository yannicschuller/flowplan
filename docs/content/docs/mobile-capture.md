---
keywords: erfassen, Siri, Kurzbefehle, teilen, scannen, Spotlight, iPad, Handoff, Apple Kalender
---

# Erfassen, Teilen und Scannen in den Apps

Notizen, Aufgaben und Sprachnotizen schnell erfassen, aus anderen Apps teilen, Dokumente scannen – und was die Apps auf iPhone und iPad zusätzlich können.

## Erfassen, Siri, Kontrollzentrum

Alle Wege führen in das Erfassen der App: Notiz oder Aufgabe tippen, Sprachnotiz aufnehmen (läuft auch bei gesperrtem Bildschirm weiter; wird transkribiert, wenn deine Instanz das kann) oder Foto aufnehmen/auswählen.

| Weg | Was es bietet |
| --- | --- |
| **Widget Schnellerfassung** | Notiz, Aufgabe, Sprachnotiz, Foto – in das im Widget gewählte Ziel |
| **Siri und Kurzbefehle** (Deutsch, Englisch, Französisch) | „Notiz zu Flowplan hinzufügen“ (in deinen Erfassungs-Eingang), „Aufgabe zu Flowplan hinzufügen“, „Was steht heute in Flowplan an“, „Was ist heute in Flowplan fällig“, „Seite in Flowplan öffnen“, „In Flowplan suchen“, „Timer in Flowplan starten“, „Timer in Flowplan stoppen“, „Sprachnotiz in Flowplan aufnehmen“, „Fokus in Flowplan starten“ |
| **Kontrollzentrum und Aktionstaste** (iOS 18) | Neue Notiz, Schnellerfassung, Heutige Aufgaben (zeigt, wie viele fällig sind), Sprachnotiz, Fokus starten, Timer (Schalter) |
| **App-Symbol lange drücken** (iPhone, iPad) | Posteingang, Meine Aufgaben, Suchen, Neue Notiz, Profil wechseln. Das iPhone zeigt davon die ersten vier, abgemeldet *Profil wechseln*. |
| **App-Symbol lange drücken** (Android) | *Neue Notiz* und *Neue Aufgabe* (immer da, auch vor dem ersten Anmelden), dann die **zuletzt geöffneten Seiten**, Posteingang, Meine Aufgaben, Suchen, Sprachnotiz und Profil wechseln. Die meisten Launcher zeigen vier davon; jede Verknüpfung lässt sich auf den Home-Bildschirm ziehen. Verknüpfungen zu Seiten eines anderen Profils sind ausgegraut, bis das Profil wieder aktiv ist. |
| **Android-Schnelleinstellungen** | Kacheln „Neue Notiz“ und „Schnell erfassen“ (auch vom Sperrbildschirm), **Timer** (startet oder stoppt den Timer). Ab Android 13 fügt **App-Einstellungen → Widgets → „Schnell erfassen“ zu den Schnelleinstellungen hinzufügen** die Kachel mit einem Tipp hinzu; sonst über das Stift-Symbol der Schnelleinstellungen. |

**Schnell erfassen** (Kachel in den Android-Schnelleinstellungen) öffnet das Erfassen-Fenster der App: Ziel ist der **Eingang** (deine Standard-Datenbank zum Erfassen, siehe [Erfassen in eine Datenbank](/offline-and-apps#erfassen-in-eine-datenbank)), **Speichern in** wählt mit Suche eine andere Seite oder Datenbank. Dateien und Links aus anderen Apps kommen über **Teilen** (unten).

**Kürzel beim Erfassen** {since=0.14.1}: Im Erfassen-Fenster der App liest Flowplan Aufgaben wie in **Meine Aufgaben**: „morgen 15 Uhr“, „jeden Montag“ oder „!1h“ erscheinen als 📅, 🔁 und 🔔 unter dem Titel und werden beim Speichern Fälligkeit, Wiederholung und Erinnerung. Nennt der Text ein Datum, geht **Heute fällig** aus. **Speichern in** sucht unter allen Zielen und merkt sich das letzte. Mit der nächsten App-Version findet es auch vorhandene Datenbank-Einträge am Titel; Aufgabe, Notiz oder Foto landet dann in deren Text (Server 0.17.1). Schließt du es ohne zu speichern, bleibt dann ein Entwurf. In der App öffnet auch die Schnellerfassung (⌘⇧N bzw. Strg+Umschalt+N, Befehlspalette, Startseite) dieses Fenster. Ohne Verbindung bleibt das Erfasste auf dem Gerät („Warten auf diesem Gerät“) und geht von selbst raus, sobald du wieder online bist; was der Server ablehnt, kannst du woanders speichern oder verwerfen. Mit der nächsten App-Version öffnet ein Tipp auf „Warten auf diesem Gerät“ die Liste, und jeder Eintrag darin lässt sich verwerfen.

**#Schlagwort, @Person, !Priorität und >Eintrag** {since=0.14.2}: Wie in der [Desktop-App](/desktop-capture#kuerzel-im-text) zeigt das Fenster auch, was das gewählte Ziel aufnimmt – 🏷️ eine Option, 👤 jemanden, der es öffnen darf, ❗ eine Priorität, 🔗 einen Eintrag, den du lesen darfst – und übernimmt es in die Eigenschaften der Datenbank. In einem Dokument zählt nur @Person: Sie bekommt die Aufgabe. App 1.3.3.

Was Siri erledigt, ohne die App zu öffnen:

- **Aufgabe hinzufügen:** Siri fragt nach der Aufgabe; in der Kurzbefehle-App legst du zusätzlich ein **Fälligkeitsdatum** und die **Liste oder Datenbank** fest (sonst dein Erfassungs-Ziel). In einer Datenbank landet das Datum in ihrer ersten Datums-Eigenschaft.
- **Was ist heute fällig:** Siri sagt, wie viele Aufgaben heute fällig und überfällig sind, nennt die ersten drei und zeigt die Liste.
- **In Flowplan suchen:** durchsucht Seiten, Einträge und Kommentare in allen deinen Arbeitsbereichen und zeigt die besten Treffer; in einem Kurzbefehl lassen sie sich weitergeben (etwa an *Seite öffnen*). Die Aktion *In der App suchen* öffnet stattdessen die Suche von Flowplan mit dem Text.
- **Seite öffnen:** Siri fragt nach der Seite – nenne einen Teil des Titels – und öffnet sie in der App. In Kurzbefehlen wählst du die Seite aus einer Liste.

In der Kurzbefehle-App gibt es außerdem die Aktion **Flowplan-Details kopieren** (ab der App 1.1.12). Sie kopiert dieselbe Zeile wie **Für Bug-Report kopieren** unter **Einstellungen → Über Flowplan** – Version und Build deines Flowplan-Servers, als Admin auch Node.js, Installationsart, Datenbank, Speicher und Betriebsart – und ergänzt das genaue Gerätemodell (etwa „iPad Pro 11-inch (M4)“), die iOS- bzw. iPadOS-Version und die Version der App. Die Zeile liegt danach in der Zwischenablage, über die universelle Zwischenablage auch auf deinem Mac, und steht im Kurzbefehl als Ergebnis für den nächsten Schritt bereit. Den Server-Teil gibt es mit einem Flowplan-Server ab 0.12.2, solange du in der App angemeldet bist; ist der Server nicht erreichbar, kopiert die Aktion nur App und Gerät und sagt das.

Siri, Kurzbefehle und Steuerelemente nutzen das **aktive** Profil. Seiten aus Ende-zu-Ende-verschlüsselten Bereichen erscheinen nicht (auch nicht ihre Titel). Aufgaben hinzufügen, Fälliges, Seiten öffnen, Suchen, die neuen Steuerelemente und Fokus-Filter brauchen einen Flowplan-Server ab 0.7.0.

Erfassen auf der Apple Watch (Diktat, Kritzeln, Sprachnotiz): [Uhren](/watches).

## Beim Öffnen gleich erfassen {since=0.9.7}

Unter **Einstellungen → Darstellung & Sprache → Seitenleiste & Öffnen → Beim Öffnen** {since=0.14.1} wählst du für **Beim Öffnen auf dem Handy** zwischen **Startseite** (Standard) und **Schnellerfassung** (ab der [Stufe](/settings#einstellungsstufen) Normal). Mit **Schnellerfassung** öffnet Flowplan auf dem Handy (App, Web-App oder Browser) zuerst das Erfassen über den ganzen Bildschirm: Der Titel hat den Cursor, Ziel ist deine Standard-Datenbank zum Erfassen, **Text verbessern** gibt es wie im [Erfassen-Fenster](/offline-and-apps#erfassen-in-eine-datenbank). Nach dem Speichern: **Noch eins** oder **Zur App**. Links, Mitteilungen und Geteiltes öffnen weiter ihr Ziel, Tablets und Computer immer die App. Ohne Verbindung wartet der Eintrag auf dem Gerät. Die Wahl gilt auf allen deinen Geräten.

## Teilen aus anderen Apps

In jeder App, die etwas teilen kann (Browser, Fotos bzw. Galerie, Dateien, Mail, Scanner …), öffnet **Teilen → Flowplan** (iPhone, iPad) bzw. **Teilen → In Flowplan speichern** (Android) ein kleines Fenster mit Titel, Text, Link und Dateien.

- **Was geht:** Text, Links, Fotos und PDFs – auch mehrere Dateien auf einmal (höchstens 10). Andere Dateitypen werden nicht übernommen.
- **Wohin:** vorgewählt ist der **Eingang**, deine Standard-Datenbank zum Erfassen (im Browser mit **Als Standard zum Erfassen verwenden** festgelegt, siehe [Erfassen in eine Datenbank](/offline-and-apps#erfassen-in-eine-datenbank)). **Speichern in** (iPhone, iPad) bzw. **Ändern** (Android) zeigt alle Seiten und Datenbanken, in die du schreiben darfst, mit Suche.
- **Was entsteht:** In einer Datenbank (auch dem Eingang) ein **Eintrag** – der Link in der ersten URL-Eigenschaft (falls vorhanden), die Dateien in der ersten Datei-Eigenschaft und im Eintrag selbst. Auf einer Seite eine **Unterseite** mit Text, Link, Fotos und PDFs.

**In den Chat:** Ist der [Chat](/chat) eingeschaltet, stehen in der Liste auch deine letzten Unterhaltungen, in die du schreiben darfst (*Chat · eine Nachricht*; keine archivierten und keine Ende-zu-Ende-verschlüsselten). Titel, Text, Link und Dateien werden dort eine Nachricht (App 1.3 oder neuer, auf iPhone, iPad und Android).

**In einen Bereich:** Teilst du Fotos oder PDFs, stehen in der Liste auch deine Bereiche (*Bereich · eine Seite pro Datei*): Jede Datei wird dann eine eigene Seite auf der obersten Ebene des Bereichs, mit dem Dateinamen als Titel; Titel, Text und Link des Teilens bleiben weg (siehe [Dateien als eigene Seiten hochladen](/media-and-files#dateien-als-eigene-seiten-hochladen)). Das braucht einen Flowplan-Server ab 0.12.1.

**Auf iPhone und iPad** bleibst du in der App, aus der du teilst. Flowplan merkt sich die letzte Wahl des Ziels je Profil. Das Fenster nutzt die Anmeldung der App: Öffne Flowplan einmal und melde dich an, sonst weist es darauf hin. Fotos im HEIC-Format werden zu JPEG.

**Auf Android** nennt das Fenster unter *Nicht übernommen*, was es nicht übernehmen kann (andere Dateitypen, mehr als 10 Dateien). PDFs bekommen im Eintrag eine Vorschau der ersten Seite. Den Titel kannst du ändern; leer bleibt er die erste Zeile des Texts, die Adresse des Links oder der erste Dateiname. Nach **Speichern** führt **Zurück zur App** in die App, aus der du geteilt hast; **Öffnen** zeigt das Ergebnis in Flowplan. Noch nicht angemeldet? Texte und Links gehen dann wie im Browser zur Vorschau der Instanz und nach dem Anmelden weiter.

Das Teilen-Fenster auf iPhone und iPad sowie Fotos und PDFs auf Android brauchen einen Flowplan-Server ab 0.7.0.

## Dokumente scannen und Spotlight (iPhone und iPad)

**Dokumente scannen.** Tippe in einer Seite `/` und wähle **Dokument scannen** (in den Apps für iPhone, iPad und Android). Die Kamera findet die Ränder und richtet jede Seite gerade aus; nimm so viele Seiten auf, wie du möchtest. Flowplan erkennt den Text auf dem Gerät (Deutsch, Englisch, Französisch) und fügt ein PDF am Ende der Seite ein – oder des Eintrags, in dem du gerade bist. Das PDF trägt den Text unsichtbar mit, sodass du ihn in jedem PDF-Programm markieren und durchsuchen kannst, und **die Suche in Flowplan findet den Scan sofort über seinen Text**. Der Link `flowplan://scan` (z. B. in einem Kurzbefehl) öffnet den Scanner mit der Wahl zwischen Eingang, Seite und Datenbank. Nach dem Sichern bleibt das PDF nicht auf dem Telefon. Ab der nächsten App-Version wartet ein Scan, der sich nicht speichern ließ, unter **Schnell erfassen**.

**Auf Android** scannt Flowplan mit dem Dokumentenscanner der Google Play-Dienste: Er findet die Ränder, richtet die Seiten gerade aus und lässt dich zuschneiden; den Text erkennt Flowplan auf dem Gerät (Sprachen in lateinischer Schrift) und fügt wie auf dem iPhone ein durchsuchbares PDF ein. Eine Kamera-Berechtigung braucht die App dafür nicht. Beim ersten Scan laden die Play-Dienste Scanner und Texterkennung einmal herunter; bis dahin kommt ein Scan ohne Text an. Ohne Google Play-Dienste bietet **Dokument scannen** an, stattdessen ein PDF oder Foto als Datei hinzuzufügen.

**Spotlight.** Die App legt die Titel deiner zuletzt geänderten Seiten (bis zu 500, mit Ort und einer Zeile Inhalt) und deine offenen Aufgaben – auch Datenbank-Einträge, die dir zugewiesen sind, die mit Fälligkeit zuerst – in die Suche des Telefons. Ein Tipp auf einen Treffer öffnet ihn in Flowplan. Nichts aus Ende-zu-Ende-verschlüsselten Bereichen, hinter einer Journal-PIN oder aus Journaltagen landet dort; Abmelden oder ein Profilwechsel leert die Suche. Der Index bleibt auf dem Telefon.

## Den Eingang sortieren {since=0.13.4}

Was du erfasst – in der App, mit Siri, über Teilen, den Web-Clipper oder **Schnell erfassen** –, landet in deinem Eingang: der Datenbank mit **Als Standard zum Erfassen verwenden** ([Erfassen in eine Datenbank](/offline-and-apps#erfassen-in-eine-datenbank)). Die Seitenleiste zeigt daneben, wie viele Einträge noch **ungeordnet** sind. In dieser Datenbank öffnet **Sortieren** – nur für dich und wenn du sie bearbeiten darfst – einen Eintrag nach dem anderen: Titel, Text (bei Sprachnotizen die Abschrift) und Anhänge, dazu ein Ziel mit seinem Pfad. Woher der Vorschlag kommt, steht daneben:

- **Regel**: deine Regeln unter **Regeln** – „Wenn Titel / Inhalt / Titel oder Inhalt … enthält → Ziel“, mehrere Wörter mit Komma getrennt. Die erste passende Regel gilt; die Reihenfolge änderst du mit den Pfeilen.
- **Wie zuletzt**: gelernt, wohin du ähnliche Einträge verschoben hast – über gemeinsame Stichwörter, ohne KI.
- **KI**: wenn KI für dich eingeschaltet ist, ein Ziel aus deiner Struktur (etwa Projekte, Bereiche, Ressourcen und Archiv nach PARA), mit deinem Modell und deinem [KI-Kontingent](/ai-quotas).
- **Zuletzt benutzt**: sonst das Ziel, das du zuletzt gewählt hast.

**Einsortieren** (++Enter++) verschiebt den Eintrag – in eine andere Datenbank als Eintrag, auf eine Seite als Unterseite, in einen Bereich auf dessen oberste Ebene. **Ziel ändern** (++E++) öffnet die Zielsuche wie beim Verschieben, **Überspringen** (++→++) geht weiter, **In den Papierkorb** (++Entf++) löscht den Eintrag, ++Esc++ schließt. **Rückgängig** holt den zuletzt sortierten oder gelöschten Eintrag zurück. Ziele, in die du nicht schreiben darfst, gesperrte Seiten und Ende-zu-Ende-verschlüsselte Bereiche sind nicht wählbar.

Mit KI kommen ein besserer Titel und ein aufgeräumter Text dazu – etwa eine Sprachnotiz als Stichpunkte oder Aufgaben –, alt und neu nebeneinander. Übernommen wird nur, was du ankreuzt, und erst mit **Einsortieren**; der bisherige Text bleibt als Version des Eintrags erhalten, Anhänge bleiben darunter.

## Sprachnotizen in Seiten

In der App nimmt **Sprachnotiz** (`/sprachnotiz`) in einem Dokument mit dem Mikrofon des Telefons auf – bis zu 30 Minuten, auch bei gesperrtem Bildschirm. **Einfügen** legt die Aufnahme als Audio in die Seite:

- **Als Text einfügen** (iPhone, iPad, Android ab 13): Das Gesprochene wird mit der Spracherkennung des Geräts zu Text – die Aufnahme verlässt das Telefon nicht. Der Text folgt unter dem Audio als **Transkript** (auf iPhone und iPad mit Zeitmarken). Die App fragt einmal nach der Erlaubnis. Das geht für die Sprachen, die das Gerät selbst erkennt (nach der Sprache des Geräts; die meisten großen Sprachen, je nach iOS-Version).
- Wo das Gerät es nicht kann (ältere Android-Versionen, andere Sprachen), macht die Spracherkennung deiner Instanz daraus Text, wenn sie eingerichtet ist ([Sprachnotizen](/media-and-files#sprachnotizen-und-besprechungen)); sonst bleibt das Audio allein.
- **Danach mit KI zusammenfassen** setzt eine Zusammenfassung unter den Text, wenn dir die [KI](/ai-writing#zusammenfassungen) zur Verfügung steht.

Das braucht einen Flowplan-Server ab 0.7.0. Im Browser nimmt `/sprachnotiz` wie bisher auf.

## KI auf dem Gerät und Schreibtools (iPhone und iPad)

**Optional:** Auf einem iPhone oder iPad mit **iOS/iPadOS 26** oder neuer, das Apple Intelligence unterstützt, und mit **eingeschaltetem Apple Intelligence** (Einstellungen → Apple Intelligence & Siri) laufen der Schreibassistent und die Zusammenfassung offener Seiten mit dem Sprachmodell von Apple **auf dem Gerät**. Der Text verlässt das Gerät nicht, auch nicht in verschlüsselten Bereichen; die Instanz braucht dafür keinen KI-Anbieter. Ergebnisse tragen das Kennzeichen **Auf diesem Gerät**.

- **Abschalten:** **Einstellungen → KI → Auf diesem Gerät → Aus** {since=0.16.0} – dann fragt Flowplan das Gerät nie. Dort steht auch, ob Apple Intelligence auf diesem Gerät verfügbar, in den Einstellungen ausgeschaltet oder nicht unterstützt ist. Die Administration kann es für die ganze Instanz abschalten.
- **Server-KI bleibt:** Fragen an den Arbeitsbereich, KI in Datenbanken und KI-Aktionen laufen weiter über die Instanz, wenn sie eingerichtet ist; zu lange Texte übernimmt sie ebenfalls.
- **Ältere Geräte und iOS-Versionen** (ab iOS 16.4) nutzen die App wie bisher, nur ohne diesen Weg.
- **Schreibtools:** Apples Schreibtools (Korrekturlesen, Umschreiben, Zusammenfassen) funktionieren direkt im Editor – Text markieren und im Textmenü **Schreibtools** wählen (ab iOS 18 mit Apple Intelligence).

Mehr: [KI auf dem Gerät](/ai#ki-auf-dem-geraet-apple).

## Kalender in Apple Kalender

**Einstellungen → Kalender & Issues → Auf iPhone, iPad und Mac**: **Kalenderansichten wählen** aufklappen {since=0.16.0}, Ansichten wählen und **In Apple Kalender einrichten** tippen. Die App öffnet ein Konfigurationsprofil in Safari; den Download bestätigen und es dann unter **Einstellungen → Profil geladen** installieren (auf dem Mac: Systemeinstellungen → Profile). Jede Ansicht wird ein CalDAV-Account in Apple Kalender, in beide Richtungen – siehe [In beide Richtungen synchronisieren](/views#in-beide-richtungen-synchronisieren-caldav). Am Computer zeigt die Seite stattdessen einen QR-Code; ihn mit der Kamera des iPhones scannen. Der Link gilt einmal und zehn Minuten lang.

## iPad: Fenster, Tastatur und Handoff

- **Mehrere Fenster:** Im Menü einer Seite (Rechtsklick oder lange drücken in der Seitenleiste) gibt **In neuem Fenster öffnen** der Seite ein eigenes Fenster – nebeneinander in Split View, in Slide Over oder im Stage Manager. Auf dem iPhone Duo nur auf dem aufgeklappten Display. Links, die einen neuen Tab öffnen würden, tun dasselbe. App-Symbol lange drücken → **Alle Fenster einblenden** listet sie. Das erste Fenster hat die App-Einstellungen, Mitteilungen und Widgets; die anderen zeigen eine Seite und kommen nach einem Neustart mit ihr zurück. Alle Fenster nutzen das aktive Profil und die App-Sperre. Android-Tablets und Chromebooks (App ab 1.6.0) können das auch: im geteilten Bildschirm, in Desktop-Fenstern und auf großen Bildschirmen.
- **Hardware-Tastatur:** Halte <kbd>⌘</kbd>, und das iPad listet die Tastenkürzel von Flowplan – Suche ++⌘ K++, neue Seite ++⌘ N++, schnell erfassen ++⌘ ⌥ N++, die Übersicht ++⌘ /++ und die anderen mit <kbd>⌘</kbd>, <kbd>⌃</kbd> oder <kbd>⌥</kbd>, auch [deine eigenen](/keyboard-shortcuts#eigene-tastenkuerzel). Ein Kürzel wirkt im Fenster im Vordergrund. Die Kürzel des Editors (Fett, Rückgängig …) wirken wie im Browser. Unter Android listet ++Meta /++ sie (mit <kbd>Strg</kbd>).
- **Trackpad und Maus:** Der Zeiger reagiert auf Knöpfe und Links wie in Safari.
- **Handoff:** Die Seite im Vordergrund wird deinem Mac und deinen anderen Geräten angeboten (gleicher Apple Account, Handoff an). Auf dem Mac öffnet sie sich in der [Desktop-App](/desktop-app), ohne sie im Browser. Seiten vom Mac oder einem anderen Gerät öffnen sich in der App im Profil ihrer Instanz; Seiten einer Instanz ohne Profil öffnen sich in Safari. Solange die App-Sperre sperrt, wird nichts angeboten.
