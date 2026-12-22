---
keywords: Widget, Startbildschirm, Sperrbildschirm, Mitteilung, Live-Aktivität, Dynamic Island, Fokus
---

# Widgets und Mitteilungen in den Apps

Auf iPhone, iPad und Android: Widgets für den Startbildschirm, Knöpfe an Mitteilungen, Live-Aktivitäten und Fokus-Filter.

## Widgets

Jedes Widget zeigt **eine Sache** und hat **eigene Einstellungen**. Ein neu hinzugefügtes Widget funktioniert sofort mit sinnvollen Vorgaben; kleine Größen zeigen weniger. Ein Tipp öffnet die Aufgabe bzw. Seite in der App.

**Einstellungen ändern:**

::: tabs
== iPhone und iPad
Widget lange drücken → *Widget bearbeiten* (iOS 17 oder neuer).
== Android
Widget lange drücken → *Einstellungen* (beim Hinzufügen kann man den Schritt überspringen).
:::

Die Auswahllisten (Datenbanken, Ansichten, Eigenschaften, Kalender, Formulare …) kommen direkt von deiner Flowplan-Instanz.

| Widget | Was es zeigt | Einstellungen |
| --- | --- | --- |
| **Mein Tag** (mittel und groß) | Die Termine von heute, was heute fällig oder überfällig ist, und die Gewohnheiten von heute – Aufgaben und Gewohnheiten **direkt abhaken** | Kalender, Gewohnheiten-Datenbank |
| **Aufgaben** | Offene Aufgaben – **direkt im Widget abhaken**; groß: etwa zehn, gruppiert nach *Überfällig*, *Heute*, *Später* | Meine Aufgaben, Einträge einer Datenbank (mit Ansicht) oder To-dos einer Seite; alle offenen, heute fällig (samt Überfälligem, oben {since=0.16.0}) oder überfällig |
| **Heute** | Termine und fällige Aufgaben; klein: der **nächste Termin** mit Countdown und **Beitreten**; oben die ungelesenen Erwähnungen | Kalender, Zeitraum (heute, 3 Tage, Woche), fällige Aufgaben ein/aus |
| **Seiten** | Deine Favoriten, **zuletzt geöffnete** Seiten und Bücher (Weiterlesen, mit Lesefortschritt) oder eine Seite / Datenbank-Ansicht | Zeigen, Seite, Ansicht, bis zu zwei Eigenschaften |
| **Kennzahl** | Eine Zahl mit ihrem Trend – aus einer **Datenbank** (Anzahl, Summe, Durchschnitt, Verlauf der letzten 14 Tage) oder einer Kachel eines [Dashboards](/dashboards) | Quelle; Datenbank, Ansicht, Wert, Gruppe bzw. Dashboard und Kachel |
| **Tagebuch und Gewohnheiten** | Ob heute geschrieben ist, Serie; Gewohnheiten **zum Abhaken** | Journal, Gewohnheiten-Datenbank |
| **Zeit diese Woche** | Stunden der Woche und von heute; **Timer starten/stoppen** | welcher Timer „Starten“ startet |
| **Frist** | Countdown bis zum Fälligkeitsdatum eines Eintrags oder einer Aufgabe; überfällig in Rot | Datenbank und Eintrag oder eine deiner Aufgaben |
| **Schnellerfassung** | Knöpfe für Notiz, Aufgabe, Sprachnotiz, Foto | Ziel (Standard: dein Erfassungs-Eingang), welche Knöpfe |
| **Flowplan** | Fällige Aufgaben im Überblick | mit oder ohne Posteingang, laufende Zeiterfassung ein/aus |
| **Flowplan Posteingang** | Zahl der ungelesenen Mitteilungen | – |
| **Flowplan Admin-Status, Live, Speicher** | Nur für [Administratoren](#widgets-fuer-administratoren): Ampel mit Zustand, Fehlern, Sicherung und freiem Speicher, eine Live-Zahl, Speicher | was es zeigt bzw. welche Kennzahl |

„Meine Aufgaben“ zeigt auch offene Einträge aus Datenbanken, in denen du in einer Personen-Eigenschaft (z. B. „Verantwortlich“) stehst, mit Datenbank und [Fälligkeit](/projects-and-tickets#wann-ist-ein-eintrag-faellig), abhakbar, wenn du den Eintrag bearbeiten darfst. Dieselben Einträge erscheinen im Widget **Flowplan** (samt der Zahl am App-Symbol und den Erinnerungen ohne Push), in **Heute** und damit bei Siri „Was steht heute in Flowplan an“ sowie in Spotlight. Private Einträge anderer, Datenbanken hinter einer Journal-PIN, Ende-zu-Ende-verschlüsselte Bereiche und für dich ausgeblendete Eigenschaften bleiben überall draußen; einen Eintrag, den eine gewählte Kalender-Ansicht in **Heute** schon zeigt, gibt es dort nur einmal.

**Wozu eine Aufgabe gehört:** Unter jeder Aufgabe zeigt das Widget **Aufgaben** ihren Eintrag (aus dessen Dokument sie stammt oder bei einem Eintrag den ersten verknüpften, z. B. „Projekte › Website-Relaunch“) und bis zu zwei #Tags – nur, was du lesen darfst; *Tags und Relationen zeigen* schaltet es ab. {since=0.14.2}

Gut zu wissen:

- **Verlauf einer Kennzahl aus einer Datenbank:** Flowplan merkt sich den Wert jeden Tag. Tage, bevor das Widget eingerichtet war, werden geschätzt und heller/gestrichelt gezeichnet; der Trend vergleicht den letzten Tag mit dem ersten der 14.
- **Letzte Aktualisierung:** unten in jedem Widget mit Daten – „vor 12 Min.“ auf dem iPhone, „Aktualisiert 14:05“ auf Android; nach mehr als einer Stunde ein Warnzeichen und „Stand 01:10“ (kleine Widgets: nur die Warnung).
- **Daten:** „Überfällig · 10 T“, „Heute 14:00“, „Morgen“, innerhalb einer Woche der Wochentag, danach das Datum. Nichts mehr offen: *Alles erledigt* mit dem Knopf *Neue Aufgabe*.
- **Datenschutz:** Widgets zeigen nur, was du auch in Flowplan sehen darfst. Seiten hinter einer Journal-PIN oder mit Ende-zu-Ende-Verschlüsselung zeigen im Widget nur ihren Zustand, nie Inhalte.
- **Abgemeldet?** Endet deine Sitzung (z. B. bei kurzer SSO-Sitzung), zeigen alle Widgets *Flowplan öffnen und anmelden*; die Einstellungen bleiben, nach dem Anmelden füllen sie sich sofort.
- **Profil und Farbe:** Jedes Widget hat seine eigenen (siehe [Farbe und Profil pro Widget](#farbe-und-profil-pro-widget)); Rot, Gelb und Grün behalten ihre Bedeutung.
- **Heutige Aufgaben abhaken:** Widget **Mein Tag** hinzufügen oder **Aufgaben** mit *Heute fällig*.
- **Aktualisierung:** wenn du in Flowplan etwas änderst, wenn die App in den Vordergrund kommt, im Hintergrund etwa alle 30 Minuten (iOS entscheidet selbst, wie oft). Auf dem iPhone ab iOS 26 zusätzlich [sofort per Push](#sofort-aktuell-auf-dem-iphone).
- **Voraussetzung:** Die einstellbaren Widgets, Live-Aktivitäten außer der Zeiterfassung, Siri und Kurzbefehle brauchen Flowplan ab 0.7.0; *Flowplan*, *Flowplan Posteingang* und die laufende Zeiterfassung ab 0.4.0.

### Nächster Termin, Zuletzt geöffnet, Kennzahl eines Dashboards und Frist {since=0.11.0}

Diese brauchen Flowplan ab 0.11.0 – der nächste Termin im kleinen **Heute**, *Zuletzt geöffnet* in **Seiten** (mit Büchern der [Bibliothek](/library)), **Kennzahl** aus einem Dashboard und **Frist**; ältere Server zeigen *Dieses Widget braucht ein neueres Flowplan auf deiner Instanz*.

- **Beitreten** gibt es nur für Links bekannter Videodienste – Zoom, Microsoft Teams, Google Meet, Webex, Jitsi Meet und Whereby – im Ort, in einer Link- oder Text-Eigenschaft oder in der Beschreibung des Termins (dort landen sie bei synchronisierten Google- und Microsoft-Kalendern). Eigene Dienste (etwa BigBlueButton oder ein eigenes Jitsi) trägt die Administration als Hostnamen in `MEETING_HOSTS` ein, mehrere durch Kommas getrennt: `MEETING_HOSTS=bbb.example.org,meet.example.org`. Andere Links bekommen nie einen Beitreten-Knopf.
- **Lesefortschritt:** Bei Büchern der Bibliothek zählt die Seite, die du zuletzt gelesen hast, gemessen an allen Seiten des Buchs.
- **Kennzahl eines Dashboards:** Flowplan merkt sich den Wert jeden Tag; der Verlauf zeigt bis zu 30 Tage, ab dem Tag, an dem das Widget eingerichtet wurde.
- Für dich ausgeblendete Eigenschaften (etwa ein verborgenes Fälligkeitsdatum) bleiben leer.

### Weniger Widgets

**Datenbank-Zähler** ist jetzt eine Quelle der **Kennzahl**, **Weiterlesen** *Zuletzt geöffnet* in **Seiten**, **Nächster Termin** das kleine **Heute**; **Erwähnungen** und **Formular-Eingänge** gibt es nicht mehr (**Heute** zählt die ungelesenen Erwähnungen). Platzierte Widgets laufen weiter – auf dem iPhone als „(alt)“ (außer diesen beiden), auf Android ohne Eintrag in der Auswahl.

### Sperrbildschirm (iPhone und iPad)

Rund, rechteckig und als Zeile über der Uhr: **Aufgaben** (offen, überfällig), **Heute** (nächster Termin), **Flowplan Karten fällig** und für Administratoren **Flowplan Live** und **Flowplan Admin-Status**.

### Farbe und Profil pro Widget

In den Einstellungen jedes Widgets:

- **Profil:** welches Profil das Widget zeigt (Standard: das aktive) – etwa die Aufgaben der Arbeit, während in der App das private Profil offen ist. Ein inaktives Profil bleibt dafür angemeldet, bekommt aber keine Mitteilungen; seine Widgets verschwinden erst, wenn du es entfernst oder dich abmeldest.
- **Farbe:** *Akzentfarbe* (Standard: die Akzentfarbe des Arbeitsbereichs, aus dem der Inhalt kommt), *Profilfarbe* (der Farbpunkt des Profils), *System* (auf Android ab 12 Material You aus dem Hintergrundbild oder dem gewählten Design, auf dem iPhone die Systemfarbe) oder *Flowplan*. Die Profilfarbe wählst du in der App unter *Profile verwalten*; sie erscheint auch in der Profilliste und beim Wechseln.
- Auf dem iPhone sehen die Widgets auch getönt, eingefärbt und im klaren Liquid-Glass-Look von iOS 26 richtig aus.

### Akzentfarbe, „Nur Widgets“ und sofortige Aktualisierung {since=0.11.0}

- **Akzentfarbe:** Die Instanz liefert zu jedem Widget die Akzentfarbe seines Arbeitsbereichs (*Einstellungen → Arbeitsbereich → Erscheinungsbild*), hell und dunkel lesbar wie in der Web-App; ohne sie, bei Flowplans eigenem Aussehen und auf älteren Servern: Flowplans Farben.
- **„Nur Widgets“:** Unter *Einstellungen → Konto & Sicherheit → Angemeldete Geräte* steht ein Profil, das in der App gerade nicht aktiv ist, als *Nur Widgets*; die Testbenachrichtigung schickt ihm nichts.

#### Sofort aktuell auf dem iPhone

Ab iOS 26 lässt die Instanz deine iPhones die Widgets neu laden, sobald sich etwas ändert, das sie zeigen könnten – Mitteilungen, Aufgaben, Einträge, Seiten, Zeiterfassung, Fokus, Lernkarten, Dashboards. Sie sammelt Änderungen etwa 30 Sekunden und schickt **höchstens alle 5 Minuten einen Push pro Gerät**, ohne Änderung keinen. Der Push geht über das [Push-Relay](/configuration-ai-push) und enthält **keine Inhalte**, nur das Signal zum Neuladen; die Daten holt das Widget selbst. Ohne Push-Relay (`PUSH_RELAY=off`, `MOBILE_PUSH=off`) bleibt es bei der Aktualisierung im Hintergrund.

### Instanzfarbe, Posteingang und Instanzstatus {since=0.15.0}

- **Farbe:** Die Akzentfarbe des [Brandings der Instanz](/workspace-appearance#branding-der-instanz) (oder eines Domain-Profils) ist die Standardfarbe, auch abgemeldeter Widgets; ohne sie die des Arbeitsbereichs. Sonst überall ein Flowplan-Blau (#4146e6, dunkel #8f93ff).
- **Posteingang:** ungelesene Mitteilungen oder Erwähnungen, 1–10 Zeilen, einzeln oder alle als gelesen markierbar.
- **Instanzstatus:** die [Widgets für Administratoren](#widgets-fuer-administratoren) in einem.
- **Frist** hakt ihren Eintrag oder ihre Aufgabe ab. **Aufgaben** und **Seiten** zeigen 1–10 Zeilen.
- **Android** lädt Widgets nach Änderungen neu (höchstens alle 2 Minuten), per verschlüsseltem Signal ohne Inhalt über das [Push-Relay](/configuration-ai-push).

### Cockpit, Chat, Nächster Call, An diesem Tag und Fortschritt {since=0.15.0}

- **Cockpit** ([nur Administration](#widgets-fuer-administratoren)): der ganze Zustand der Instanz in Zahlen – Live, Speicher, S3, Sicherung, E-Mail, Push, KI, Sicherheit, CPU, Neustarts. Keine Namen.
- **Chat:** ungelesene Unterhaltungen, die dich benachrichtigen, mit Absender und Zeile (Ende-zu-Ende-verschlüsselt ohne Text).
- **Nächster Call:** der nächste Termin der nächsten 7 Tage mit *Beitreten*-Link oder [geplante Besprechung](/scheduled-meetings) mit Call.
- **An diesem Tag:** deine Journal-Tage und Seiten von vor 1, 2, 5 … Jahren – nur lesbare, nie geschützte oder verschlüsselte.
- **Fortschritt:** heute fällige und erledigte Aufgaben als „erledigt von geplant“; die **Serie** zählt Tage, an denen alles erledigt war.

## Widgets für Administratoren

Wer die Instanz administriert (Mitglied der Admin-Gruppe, `OIDC_ADMIN_GROUP`, Standard `flowplan-admins`), bekommt in der App für iPhone, iPad und Android drei weitere Widgets. *Flowplan Live* und *Flowplan Speicher* zeigen eine Sache groß; welche, wählst du auf dem iPhone in den Einstellungen des Widgets.

| Widget | Größen (iOS) | Einstellung (Standard zuerst) | Tippen öffnet |
| --- | --- | --- | --- |
| **Flowplan Admin-Status** (vorher *Flowplan Instanz*) | klein, mittel, groß, Sperrbildschirm | *Zeigen:* Zustand – eine **Ampel** (grün, gelb, rot: das Schlechteste der vier) mit **Zustand** der Instanz, **Fehlern der letzten Stunde**, **Alter der letzten Sicherung** und **freiem Speicher** auf der Festplatte (klein: was Aufmerksamkeit braucht); oder die letzte Sicherung oder die Version mit verfügbarem Update groß | Startseite der Einstellungen bei **Instanz auf einen Blick** (bei Hinweisen/Störungen die Überwachung) |
| **Flowplan Live** | klein, mittel, groß, Sperrbildschirm | *Kennzahl:* gerade aktiv, Anfragen/Min., Fehlerrate (1 Std.) oder Anmeldungen heute; ab mittel die übrigen Zahlen klein und die Anfragen der letzten 24 Stunden als Kurve | Einstellungen → Instanz → Überwachung |
| **Flowplan Speicher** | klein, mittel, Sperrbildschirm (Ring) | *Kennzahl:* Festplatte belegt, Datenbank und Dateien oder vollster Arbeitsbereich (Kontingent) | Einstellungen → Instanz → Speicher |

- Alle anderen sehen in diesen Widgets *Nur für Administratoren*; ohne Anmeldung steht dort *Flowplan öffnen und anmelden*.
- Die Daten kommen wie bei den anderen Widgets mit dem Geräte-Token der App (`GET /api/mobile/admin-summary`). Die Instanz prüft bei jedem Abruf, ob die Person der Sitzung, an die das Gerät gebunden ist, gerade Administrator ist – wer aus der Admin-Gruppe fällt, sich abmeldet oder das Gerät unter *Angemeldete Geräte* entfernt, bekommt nichts mehr. API-Tokens bekommen diese Daten nie.
- Übertragen werden nur Zahlen und Zustände – keine Namen, E-Mail-Adressen oder Namen von Arbeitsbereichen.
- Ist die Statistik ausgeschaltet (`FLOWPLAN_METRICS=off` oder unter *Einstellungen → Instanz → Überwachung → Statistik*), zeigt *Flowplan Live* „Statistik ausgeschaltet“ und *Admin-Status* bei den Fehlern „–“; Zustand, Sicherung und Speicher bleiben.
- **Ampel:** rot bei einer Störung, einer fehlgeschlagenen oder über zwei Tage alten Sicherung, 5 % Fehlern oder unter 5 % freiem Speicher; gelb bei Hinweisen, einer Sicherung älter als einen Tag oder ausgeschaltet, 1 % Fehlern oder unter 15 % freiem Speicher.
- Ältere Instanzen ohne diesen Endpunkt zeigen *Nur für Administratoren*.

## Knöpfe an Mitteilungen

Eine Mitteilung lange drücken (oder herunterziehen) zeigt ihre Knöpfe. Sie erledigen ihre Arbeit im Hintergrund; die App öffnet sich nicht.

| Mitteilung | Knöpfe |
| --- | --- |
| **Eine Aufgabe ist fällig oder dir gegeben** (heute fällig, eine [Datums-Erinnerung](/databases#datums-erinnerungen) eines Eintrags) {since=0.14.3} | **Erledigt** hakt sie ab; **Morgen** setzt ihr Datum auf morgen – die Uhrzeit bleibt, ein späteres Datum rückt einen Tag weiter |
| **Kommentar, Antwort, Erwähnung in einem Kommentar** | **Antworten** – die Antwort direkt in der Mitteilung tippen; sie landet in deinem Namen im Thread (bzw. als Kommentar an der Seite). **Als gelesen markieren** |
| **Alles andere** | **Als gelesen markieren** |

- Jeder Knopf markiert die Mitteilung auch als gelesen; die Zahl am App-Symbol folgt.
- **Erledigt**, **Morgen** und **Antworten** brauchen ein entsperrtes Telefon; **Als gelesen markieren** geht auf dem Sperrbildschirm.
- **Erledigt** bei einem Eintrag nutzt den „Erledigt“-Zustand der Datenbank (eine Status-Option wie *Erledigt* oder eine Checkbox *Erledigt*); Datenbanken ohne bieten nur **Als gelesen markieren**. Hat sich die Aufgabe inzwischen geändert, wird nichts abgehakt – eine Mitteilung sagt das, ein Tipp öffnet die Seite.
- Es gelten deine Rechte wie im Browser, und die Änderung erscheint in Aktivität, Versionen und Automationen wie jede andere.
- **Erledigt**, **Morgen** und **Antworten** erscheinen nur, wenn die Mitteilung ihren Text mitbringt – ohne ihn wüsste niemand, auf welche Aufgabe ein Knopf wirkt. Über das [Push-Relay](/configuration-ai-push#push-relay-und-ende-zu-ende-verschluesselung) ist das der Standard, weil der Text Ende-zu-Ende-verschlüsselt ist (Betreiber können es mit `MOBILE_PUSH_CONTENT=off` abschalten); ältere App-Versionen über Expo bekommen ihn nur mit `MOBILE_PUSH_CONTENT=on`. Sonst gibt es nur **Als gelesen markieren**.

**Erinnerungen ohne Push:** Schickt deine Instanz keine Mitteilungen an die App (von den Betreibern abgeschaltet oder eine Testversion ohne Push), erinnert die App selbst an deine Aufgaben – um 9:00 Uhr am Tag, an dem eine Aufgabe fällig ist, sofern Mitteilungen für Flowplan erlaubt sind. Sie nimmt die Aufgaben, die die App aus ihrer Übersicht kennt (die nächsten acht).

Apple Watch und Wear OS: [Uhren](/watches).

## Live-Aktivitäten und laufende Mitteilungen

Auf dem iPhone erscheinen laufende Vorgänge auf dem Sperrbildschirm und in der Dynamic Island, auf Android als Mitteilung (auf Android 16 als Live-Update):

| Vorgang | Zeigt | Knopf |
| --- | --- | --- |
| **Zeiterfassung** | laufende Uhr | – |
| **Fokus** | z. B. 25 Minuten Fokus, dann die Pause | *Beenden* |
| **Laufende Besprechung** | Restzeit; nicht, solange deine Zeiterfassung darauf läuft {since=0.15.0} | *Notizen öffnen* – legt die Besprechungsnotiz im Journal an, falls es sie noch nicht gibt |
| **Import und Export** | Fortschritt | – |
| **Sprachnotiz** | Aufnahme läuft | *Aufnahme beenden* |
| **Störung der Instanz** | nur für Administratoren, nur solange sie besteht | – |

Besprechungen, Import/Export und Störungen lassen sich in den App-Einstellungen unter *Live-Aktivitäten* ausschalten; Zeiterfassung, Fokus und Sprachnotizen erscheinen immer, solange sie laufen.

Startest oder stoppst du Zeiterfassung oder Fokus anderswo (Browser, anderes Gerät) oder geht der Fokus in die Pause über, aktualisiert die Instanz die Live-Aktivität auf dem iPhone per Push über das [Push-Relay](/configuration-ai-push#push-relay-und-ende-zu-ende-verschluesselung), auch wenn die App nicht offen ist. Dieser Push enthält standardmäßig nur Zeiten und die Phase; Titel und Link kennt die Live-Aktivität schon vom Start auf dem Gerät.

## Fokus-Filter

Auf iPhone und iPad kann ein Fokus (Einstellungen → Fokus → z. B. *Arbeiten* → **Filter hinzufügen** → **Flowplan**) festlegen:

- **Profil oder Arbeitsbereich:** ein Profil („Alle Arbeitsbereiche“) oder einen Arbeitsbereich eines Profils. Beginnt der Fokus, wechselt die App in dieses Profil und öffnet den Arbeitsbereich; endet er, geht sie zurück zum Profil von vorher – außer du hast inzwischen selbst gewechselt.
- **Mitteilungen anderer Arbeitsbereiche ausblenden:** Solange der Fokus läuft, schickt deine Instanz diesem Gerät keine Push-Mitteilungen aus anderen Arbeitsbereichen – oder gar keine, wenn der Fokus zu einem anderen Profil gehört. Im Posteingang kommen sie trotzdem an. Wird der Fokus nie beendet, endet die Regel nach einem Tag von selbst.

Arbeitsbereiche erscheinen in der Liste, sobald die App in diesem Profil angemeldet war; fehlt einer, öffne die App einmal in dem Profil.
