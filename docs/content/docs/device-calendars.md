---
keywords: iCal, iCal-Link abonnieren, ICS, webcal, Proton, Feiertage, Aufgaben im Kalender, Alle Kalender, gemeinsamer Kalender, Kalender ausblenden, Gerätekalender, Kalender, Farbe, Kalenderfarbe, iPhone, iPad, Android, Mac, Auf meinem iPhone, Exchange, lokaler Kalender, EventKit, nur lesen
---

# Gerätekalender

Die App für iPhone, iPad und Android und die Mac-App übernehmen Kalender deines Geräts in eine Kalender-Datenbank – nur lesend, und sie halten sie aktuell.

**Mehr zum Thema:** [Apps für iPhone, iPad und Android](/mobile-apps) · [Desktop-App](/desktop-app) · [Ansichten](/views#kalender) · [Datenbanken](/databases)

## Was übernommen wird {since=0.16.0}

Die Apps lesen jeden Kalender, den das Gerät kennt: iCloud, Google und Exchange ebenso wie **Auf meinem iPhone**, lokale Android-Kalender und Firmenkonten, die nur auf dem Gerät eingerichtet sind. Das ist der Unterschied zum [Kalender-Sync](/views#mit-google-kalender-oder-outlook-synchronisieren), der sich selbst beim Anbieter anmeldet und in beide Richtungen arbeitet.

Übernommen werden die Termine von etwa 30 Tagen zurück bis ein Jahr voraus, jeder Termin einer Serie als eigener Eintrag, mit **Titel**, **Datum** (Beginn) und **Ende** – ganztägig oder mit Uhrzeit –, **Ort**, **Notizen** und **URL**.

## Einen Kalender verbinden {since=0.16.0}

Du wählst die Kalender in den App-Einstellungen unter **Kalender** (bis App 1.6.1: **Gerätekalender**) aus und erlaubst der App beim ersten Mal den Zugriff. Auf iPhone, iPad und Android öffnest du sie über **Einstellungen → Offline & Geräte → App-Einstellungen öffnen** {since=0.17.0}, über **Einstellungen → Benachrichtigungen → App-Einstellungen öffnen** oder über **Einstellungen → Kalender & Issues → Kalender verbinden → Kalender auf diesem Gerät** {since=0.17.0}.

Bei der ersten Übernahme legt Flowplan die Datenbank **„Kalender (Gerät)“** an, etwa „Privat (Annas iPhone)“ – in deinem ersten privaten Bereich des Arbeitsbereichs, nie in einem verschlüsselten; ohne privaten Bereich entsteht einer namens „Privat“. Die Datenbank öffnet in der Kalenderansicht.

Flowplan kann die Datenbank auch in einem anderen Bereich anlegen {since=0.17.1}. In den Apps nach Version 1.6.2 wählst du den Bereich vor der ersten Übernahme aus, aus allen Bereichen, in denen du schreiben darfst, außer verschlüsselten. In einem geteilten Bereich sehen alle mit Zugriff die Termine. Ein Kalender, den du schon übernimmst, behält seine Datenbank; soll sie woanders liegen, verschieb sie wie jede andere Seite. Auch bei Kalendern, die du über CalDAV, Google oder Microsoft unter **Einstellungen → Kalender & Issues → Kalender verbinden** verbindest, wählst du für eine neue Datenbank den Bereich.

Danach gleicht die App den Kalender regelmäßig ab: Neue Termine kommen dazu, geänderte werden aktualisiert, und Termine, die es auf dem Gerät nicht mehr gibt, wandern in den Papierkorb.

## Nur lesend {since=0.16.0}

Über der Datenbank steht, woher sie kommt: „Aus dem Kalender „Privat“ auf „Annas iPhone“ – Änderungen bitte dort.“ Titel, Datum, Ende, Ort, Notizen und URL der übernommenen Termine lassen sich in Flowplan nicht ändern, auch nicht durch Ziehen im Kalender; ändere den Termin auf dem Gerät. Eigene Eigenschaften, die du hinzufügst, und die Seite jedes Eintrags bleiben frei bearbeitbar.

## Farbe {since=0.17.0}

Die Termine zeigen sich in der Farbe, die ihr Kalender auf dem Gerät hat: in der Kalenderansicht der Datenbank, im Tab **Kalender** der Seitenleiste und im Kalender-Widget der Startseite. Eine andere Farbe wählst du unter **Einstellungen → Kalender & Issues → Verbundene Kalender** im Farbfeld des Kalenders. Sie bleibt, auch wenn die App weiter abgleicht oder sich die Farbe auf dem Gerät ändert; **Farbe des Geräts verwenden** im Menü `⋯` nimmt sie zurück. Teilst du die Datenbank, sehen alle dieselbe Farbe, ändern kannst sie nur du.

## Alle Kalender in einer Ansicht {since=0.17.0}

**Alle Kalender** unten im Tab **Kalender** der [Seitenleiste](/pages-and-spaces#tabs-in-der-seitenleiste) zeigt die Termine aller Kalender des Arbeitsbereichs zusammen, als Monat, Woche oder Wochenübersicht: die Kalender- und Timeline-Ansichten der Datenbanken, die du öffnen darfst, abgeglichene Kalender, Gerätekalender und [geplante Meetings](/scheduled-meetings). Jeder Eintrag hat die Farbe seines Kalenders; Kalender ohne eigene Farbe bekommen eine feste.

In der Liste daneben (auf dem Handy darüber, unter **Kalender**) blendest du einzelne Kalender aus und wieder ein. Flowplan merkt sich das und die gewählte Ansicht auf diesem Gerät. Ein Klick öffnet den Termin; verschieben kannst du Termine in ihrer Datenbank. Auf dem Handy stehen die Termine des gewählten Tages unter dem Monat. Sind es sehr viele, zeigt Flowplan einen Teil und weist darauf hin.

### Kalender per iCal-Link {since=0.17.1}

Kalender, die einen iCal-Link anbieten (Proton, Google, Outlook, Nextcloud, Feiertage, Müllabfuhr …), abonnierst du unter **Einstellungen → Kalender & Issues → Kalender verbinden**: Link einfügen, **Verbinden**. Mit **Weiter einrichten** wählst du vorher Name und Farbe. Die Termine stehen dann in **Alle Kalender**, in der Agenda der [Startseite](/home-widgets) und im Tab **Kalender** der Seitenleiste.

- **Nur für dich:** Niemand sonst sieht deine iCal-Kalender. Sie gelten in dem Arbeitsbereich, in dem du sie hinzufügst; bis zu 20 je Person. Der Link wird verschlüsselt gespeichert und nirgends wieder angezeigt.
- **Nur lesend:** Ein Klick auf einen Termin zeigt Zeit, Ort und Beschreibung. Ändern kannst du ihn dort, wo er herkommt.
- **Aktualität:** Flowplan holt einen Kalender höchstens alle zehn Minuten neu, wenn du eine der Ansichten öffnest. Antwortet er nicht, bleiben die zuletzt geladenen Termine stehen, und neben dem Namen steht **Antwortet gerade nicht**. Abgesagte Termine erscheinen nicht.
- **Umbenennen, Farbe, Entfernen:** unter **Einstellungen → Kalender & Issues → Verbundene Kalender**.

Der iCal-Link eines [Journals](/journal) erscheint hier ebenfalls, für alle, die das Journal bearbeiten dürfen. Er fehlt, solange die PIN-Sperre zu ist, und in verschlüsselten Bereichen. Hast du denselben Link selbst abonniert, steht er nur einmal da.

### Meine Aufgaben {since=0.17.1}

Der Eintrag **Meine Aufgaben** in der Liste zeigt deine offenen Aufgaben mit Datum aus Dokumenten an ihrem Tag, dieselben wie in [Meine Aufgaben](/tasks-in-documents#aufgaben-mit-person-und-datum). Ein Häkchen erledigt die Aufgabe, **Rückgängig** nimmt es zurück; ein Klick auf den Text öffnet ihre Stelle. Eine wiederkehrende Aufgabe steht an ihrem nächsten Tag. Einträge aus Datenbanken stehen in ihrem eigenen Kalender.

### Ein Meeting vom Kalender aus planen {since=0.17.1}

Sind [geplante Meetings](/scheduled-meetings) eingeschaltet und darfst du im Arbeitsbereich bearbeiten, planst du sie hier direkt:

- **Doppelklick** auf eine freie Uhrzeit in der Woche öffnet **Meeting planen** mit Tag und Beginn, auf die halbe Stunde genau. Mit der Tastatur wählst du die Stunde und drückst ++Enter++.
- **+** an einem Tag (Monat, Wochenübersicht) und **Ganztägig +** (Woche) öffnen den Dialog für ein [ganztägiges Meeting](/scheduled-meetings#ganztaegige-meetings) an diesem Tag. Auf dem Handy steht **+ Meeting** im Monat über der Tagesliste.

Danach bleibst du im Kalender, und das Meeting steht am gewählten Tag. Eine Terminabstimmung öffnet sich stattdessen, denn sie hat noch keine Zeit.

### Kalenderwochen {since=0.17.1}

**Kalenderwochen** neben der Wahl der Ansicht zeigt die Wochennummern, im Monat vor jeder Zeile, in Woche und Wochenübersicht neben dem Monatsnamen. In der Kalenderansicht einer Datenbank gibt es denselben Schalter; er gilt dort für die Ansicht. Welche Woche die erste ist, folgt dem Wochenbeginn:

| Woche beginnt am | Woche 1 |
| --- | --- |
| Montag | nach ISO 8601: die Woche mit dem ersten Donnerstag des Jahres |
| Sonntag | wie in den USA: die Woche mit dem 1. Januar |

In den kleinen Kalendern schaltest du die Wochennummern für dich ein, auf allen Geräten: **Einstellungen → Darstellung & Sprache → Kalenderwochen**. Sie stehen dann im Tab **Kalender** der Seitenleiste (vor der Woche und im ausgeklappten Monat), im Monat der Startseite und in jeder Datumsauswahl. Der Schalter ist zuerst aus; Kalenderansichten und **Alle Kalender** behalten ihren eigenen. {since=0.18.0}

## Derselbe Kalender auf mehreren Geräten {since=0.17.0}

Hast du denselben Kalender auf zwei Geräten verbunden, etwa auf iPhone und Mac, erscheinen seine Termine doppelt. Unter **Einstellungen → Kalender & Issues → Verbundene Kalender** führst du sie zusammen: Wähle im `⋯`-Menü des einen **Zusammenführen mit …** und den anderen Kalender. Dessen Datenbank bleibt, die andere kommt in den Papierkorb, auch eigene Eigenschaften und Inhalte darin.

Danach bringt ein Gerät die Termine, und das andere ändert nichts. Hat das erste einen Tag lang nicht abgeglichen oder trennst du es, übernimmt das andere. Um die Kalender wieder zu trennen, wähle bei einem **Trennen** und verbinde ihn in der App neu.

## Übersicht und Trennen {since=0.16.0}

**Einstellungen → Kalender & Issues → Verbundene Kalender** listet deine übernommenen Kalender neben iCal-Links, Google, Outlook und CalDAV, mit Gerät, Datenbank, letztem Abgleich und Zahl der Termine. **Trennen** im Menü `⋯` beendet die Übernahme: Die Datenbank bleibt als normale Datenbank stehen, ihre Einträge sind dann bearbeitbar. Löschst du die Datenbank, ist der Kalender ebenfalls getrennt. In beiden Fällen übernimmt die App nichts mehr, bis du den Kalender in der App neu verbindest – dann entsteht eine neue Datenbank.

Für Admins: Der Gerätekalender gehört zum Kalender-Abgleich; ist der für die Instanz ausgeschaltet, nimmt der Server keine Gerätekalender an. Die Schnittstelle der Apps steht in der [OpenAPI-Beschreibung](/openapi) (`/api/device-calendars`).
