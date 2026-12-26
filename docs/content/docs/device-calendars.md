---
keywords: Alle Kalender, gemeinsamer Kalender, Kalender ausblenden, Gerätekalender, Kalender, Farbe, Kalenderfarbe, Kalender-Apps, Ort, Teilnehmer, iPhone, iPad, Android, Mac, Auf meinem iPhone, Exchange, lokaler Kalender, EventKit, nur lesen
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

Danach gleicht die App den Kalender regelmäßig ab: Neue Termine kommen dazu, geänderte werden aktualisiert, und Termine, die es auf dem Gerät nicht mehr gibt, wandern in den Papierkorb.

## Nur lesend {since=0.16.0}

Über der Datenbank steht, woher sie kommt: „Aus dem Kalender „Privat“ auf „Annas iPhone“ – Änderungen bitte dort.“ Titel, Datum, Ende, Ort, Notizen und URL der übernommenen Termine lassen sich in Flowplan nicht ändern, auch nicht durch Ziehen im Kalender; ändere den Termin auf dem Gerät. Eigene Eigenschaften, die du hinzufügst, und die Seite jedes Eintrags bleiben frei bearbeitbar.

## Farbe {since=0.17.0}

Die Termine zeigen sich in der Farbe, die ihr Kalender auf dem Gerät hat: in der Kalenderansicht der Datenbank, im Tab **Kalender** der Seitenleiste und im Kalender-Widget der Startseite. Eine andere Farbe wählst du unter **Einstellungen → Kalender & Issues → Verbundene Kalender** im Farbfeld des Kalenders. Sie bleibt, auch wenn die App weiter abgleicht oder sich die Farbe auf dem Gerät ändert; **Farbe des Geräts verwenden** im Menü `⋯` nimmt sie zurück. Teilst du die Datenbank, sehen alle dieselbe Farbe, ändern kannst sie nur du.

## Alle Kalender in einer Ansicht {since=0.17.0}

**Alle Kalender** unten im Tab **Kalender** der [Seitenleiste](/pages-and-spaces#tabs-in-der-seitenleiste) zeigt die Termine aller Kalender des Arbeitsbereichs zusammen, als Monat oder Woche: die Kalender- und Timeline-Ansichten der Datenbanken, die du öffnen darfst, abgeglichene Kalender, Gerätekalender und [geplante Meetings](/scheduled-meetings). Jeder Eintrag hat die Farbe seines Kalenders; Kalender ohne eigene Farbe bekommen eine feste.

In der Liste daneben (auf dem Handy darüber, unter **Kalender**) blendest du einzelne Kalender aus und wieder ein. Flowplan merkt sich das und die Wahl zwischen Monat und Woche auf diesem Gerät. Ein Klick öffnet den Termin; anlegen und verschieben kannst du Termine in ihrer Datenbank. Auf dem Handy stehen die Termine des gewählten Tages unter dem Monat. Sind es sehr viele, zeigt Flowplan einen Teil und weist darauf hin.

## Derselbe Kalender auf mehreren Geräten {since=0.17.0}

Hast du denselben Kalender auf zwei Geräten verbunden, etwa auf iPhone und Mac, erscheinen seine Termine doppelt. Unter **Einstellungen → Kalender & Issues → Verbundene Kalender** führst du sie zusammen: Wähle im `⋯`-Menü des einen **Zusammenführen mit …** und den anderen Kalender. Dessen Datenbank bleibt, die andere kommt in den Papierkorb, auch eigene Eigenschaften und Inhalte darin.

Danach bringt ein Gerät die Termine, und das andere ändert nichts. Hat das erste einen Tag lang nicht abgeglichen oder trennst du es, übernimmt das andere. Um die Kalender wieder zu trennen, wähle bei einem **Trennen** und verbinde ihn in der App neu.

## Übersicht und Trennen {since=0.16.0}

**Einstellungen → Kalender & Issues → Verbundene Kalender** listet deine übernommenen Kalender neben Google, Outlook und CalDAV, mit Gerät, Datenbank, letztem Abgleich und Zahl der Termine. **Trennen** im Menü `⋯` beendet die Übernahme: Die Datenbank bleibt als normale Datenbank stehen, ihre Einträge sind dann bearbeitbar. Löschst du die Datenbank, ist der Kalender ebenfalls getrennt. In beiden Fällen übernimmt die App nichts mehr, bis du den Kalender in der App neu verbindest – dann entsteht eine neue Datenbank.

Für Admins: Der Gerätekalender gehört zum Kalender-Abgleich; ist der für die Instanz ausgeschaltet, nimmt der Server keine Gerätekalender an. Die Schnittstelle der Apps steht in der [OpenAPI-Beschreibung](/openapi) (`/api/device-calendars`).

## Eigenschaften in Kalender-Terminen {since=0.13.0}

Was Termine in Kalender-Apps neben dem Titel zeigen – im [Abo, über CalDAV](/views#kalender-abonnieren) und im [Kalender-Sync](/views#mit-google-kalender-oder-outlook-synchronisieren) –, legst du unter **Ansicht konfigurieren → Termine in Kalender-Apps** einer Kalender- oder Timeline-Ansicht fest:

- **Im Termin-Titel**: Eigenschaften antippen, mit den Pfeilen oder per Ziehen ordnen und die Darstellung wählen: `[POST] Titel`, `#POST Titel` oder `Titel (POST)`. Mehrere Werte stehen zusammen (`[POST, Review]`), leere fallen weg.
- **In der Beschreibung**: eine Zeile je Eigenschaft (`Status: In Arbeit`), auf Wunsch der Text des Eintrags (gekürzt; der Kalender-Sync bringt ihn ohnehin), dann der Link.

Jede Person sieht nur Eigenschaften, die sie lesen darf. Benennst du einen Termin im Kalender um, bekommt der Eintrag nur den neuen Titel ohne den Zusatz; die Zeilen der Beschreibung landen nie im Dokument. Ändert sich eine Eigenschaft, wird der Termin aktualisiert.

{since=0.14.2} **Ort und Teilnehmer** gelten nur für den [Kalender-Sync](/views#mit-google-kalender-oder-outlook-synchronisieren) mit einem CalDAV-Kalender: Eine Text- oder URL-Eigenschaft wird zum Ort des Termins, in beide Richtungen. **Teilnehmer eintragen** ist aus, bis du es einschaltest; dann kommen die Adressen von E-Mail-, Personen- oder Relations-Eigenschaften als Teilnehmer in den Termin und dein Kalender-Konto als Organisator – **der Kalender-Server kann ihnen Einladungen schicken**. Personen zählen nur, wenn du die Adressen der Mitglieder sehen darfst; höchstens 100, ungültige fallen weg. Antworten ändern die Liste nicht; aus dem Termin fällt nur, wen du in Flowplan entfernst.
