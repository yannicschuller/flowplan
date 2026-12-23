---
keywords: Terminbuchung, Termin buchen, Buchungsseite, Terminart, Sprechstunde, Kennenlernen, Verfügbarkeit, freie Zeiten, Calendly, Cal.com, Termin verschieben, Termin absagen, Puffer, Vorlauf, Zeitzone, Erinnerung per E-Mail, Buchungslink, Google Kalender, Outlook, CalDAV, Kalender verbinden, belegte Zeiten, Einmal-Link, Feiertage, nicht erschienen, No-Show, Dankesseite, Formular vorausfüllen
---

# Terminbuchung

Gib anderen eine Seite, auf der sie selbst eine freie Zeit bei dir wählen. Sie brauchen kein Konto, sehen nur freie Zeiten und nie deine Termine. Aus jeder Buchung wird ein [Meeting](/scheduled-meetings). Für mehrere Mitglieder gibt es die [Terminbuchung im Team](/team-appointments).

## Einschalten {since=0.17.0}

Die **Terminbuchung** ist ein eigener Baustein und zunächst aus. Die Eigentümer des Arbeitsbereichs schalten sie unter **Einstellungen → Arbeitsbereich → Funktionen** ein ([Funktionen des Arbeitsbereichs](/workspace-appearance#funktionen-des-arbeitsbereichs)); sie braucht **Meetings planen**. Admins können sie für die ganze Instanz abschalten ([Funktionen dieser Instanz](/instance-features)).

Die Instanz muss E-Mails verschicken können ([E-Mail einrichten](/configuration-integrations#e-mail-smtp)). Sonst lässt sich keine Buchungsseite einschalten, und die Einstellungen sagen das.

## Deine Seite einrichten {since=0.17.0}

Jedes Mitglied hat je Arbeitsbereich eine eigene Seite unter **Einstellungen → Arbeitsbereich → Terminbuchung**. Dorthin führt auch der Knopf **Terminbuchung** in **Meetings**.

1. **Terminart hinzufügen** und festlegen, was man bei dir buchen kann.
2. **Buchungsseite einschalten**.
3. Mit **Kopieren** die Adresse weitergeben, zum Beispiel `https://flowplan.example.com/book/anna`. Jede Terminart hat ihre eigene Adresse dahinter, zum Beispiel `/book/anna/kennenlernen`.

Das Ende der Adresse, der Name auf der Seite und eine Begrüßung lassen sich ändern. Änderst du die Adresse, gelten Links mit der alten nicht mehr. Suchmaschinen nehmen die Seiten nicht auf. Gibt es eine zweite Adresse für öffentliche Seiten, liegen die Buchungsseiten dort ([Öffentliche Seiten](/configuration-storage#eigene-adresse-fuer-oeffentliche-seiten)).

### Terminarten

Ein Klick auf eine Terminart öffnet ihre Einstellungen. Alles gilt für neue Buchungen; was schon gebucht ist, behält Dauer und Ort.

| Reiter | Was du einstellst |
| --- | --- |
| **Allgemein** | Wer sie buchen kann, Name, Beschreibung, Dauer, Farbe und das Ende ihrer Adresse. |
| **Zeiten** | Je Wochentag beliebig viele Zeiten, zum Beispiel 9 bis 12 und 14 bis 17 Uhr, in einer eigenen Zeitzone. Unter **Einzelne Tage** gelten für ein Datum andere Zeiten oder gar keine, zum Beispiel im Urlaub. |
| **Ort** | Anruf in Flowplan, ein eigener Link, Telefon oder eine Adresse, dazu auf Wunsch ein [Raum](/rooms). |
| **Fragen** | Bis zu zehn eigene Fragen: kurzer Text, langer Text, Auswahl oder Telefonnummer, freiwillig oder Pflicht. Nach Name und E-Mail-Adresse fragt die Seite immer. |
| **Buchen** | Bestätigung per E-Mail, Pausen davor und danach, Vorlauf, wie weit im Voraus, wie viele Termine am Tag und Erinnerungen. |
| **Danach** | Was die Seite nach der Buchung zeigt und welche E-Mails nach dem Termin hinausgehen ([Nach dem Termin](#nach-dem-termin)). |

**Orte im Einzelnen:** Ein **Anruf in Flowplan** bekommt für jeden Termin einen eigenen Gastlink. Dafür müssen **Anrufe** und **Gastlinks** im Arbeitsbereich an sein, sonst fehlt die Terminart auf der Seite. Bei **Telefon** trägst du deine Nummer ein, oder du lässt das Feld leer: Dann rufst du an, und die Seite fragt nach der Nummer. Auf der Seite steht nur die Art des Ortes; Link, Nummer oder Adresse stehen erst in der E-Mail zum festen Termin.

### Feiertage

Unter **Zeiten → Feiertage** wählst du ein Land und, wo es sie gibt, eine Region wie ein Bundesland oder einen Kanton. An den Feiertagen kann dann niemand buchen. Die nächsten stehen darunter: Nimm den Haken weg, und der Tag ist wieder offen. Eine Angabe unter **Einzelne Tage** geht immer vor.

Flowplan rechnet die Feiertage selbst aus und fragt keinen Dienst. Es kennt 20 Länder: Deutschland, Österreich, Schweiz, Liechtenstein, Frankreich, Luxemburg, Belgien, Niederlande, Italien, Spanien, Portugal, Polen, Tschechien, Dänemark, Norwegen, Schweden, Finnland, Vereinigtes Königreich, Irland und die USA. Feiertage einzelner Gemeinden, halbe Tage und einmalig festgelegte Tage fehlen, in Spanien auch die der Regionen. Trag sie unter **Einzelne Tage** ein.

### Welche Zeiten frei sind

Eine Zeit wird angeboten, wenn sie in deinen Zeiten liegt, Vorlauf und Pausen passen und du nicht beschäftigt bist. Gezählt wird dasselbe wie bei [Eine Zeit finden](/scheduled-meetings#eine-zeit-finden): deine Meetings, die mit Datenbankansichten synchronisierten Kalender und Einträge in Kalenderansichten, die dich nennen, dazu schon gebuchte und gerade reservierte Termine und die Kalender, die du unter [Deine Kalender](#deine-kalender) anhakst. Der Schalter **In der Terminsuche zeigen, wann ich beschäftigt bin** ändert daran nichts. Bei einer Terminart mit Raum muss auch der Raum frei sein.

Termine beginnen jede halbe Stunde, kürzere direkt hintereinander. Deine Zeiten gelten in der Zeitzone der Terminart, auch über die Zeitumstellung hinweg.

## Einmal-Links {since=0.17.0}

Ein Einmal-Link gilt für genau eine Buchung, zum Beispiel für ein Bewerbungsgespräch. Du erstellst ihn in den Einstellungen unter **Einmal-Links**, wählst Terminart und Gültigkeit (voreingestellt 30 Tage, höchstens ein Jahr) und notierst auf Wunsch, für wen er ist. Kopiere ihn gleich: Flowplan speichert nur einen Fingerabdruck davon und kann ihn später nicht mehr anzeigen.

| Zustand | Was gilt |
| --- | --- |
| **Offen** | Der Link lässt sich benutzen. |
| **Wird gerade gebucht** | Jemand hat eine Zeit reserviert, aber noch nicht bestätigt. So lange kann niemand sonst buchen. |
| **Benutzt** | Der Termin ist fest. Wird er abgesagt, ist der Link bis zu seinem Ende wieder offen. |
| **Abgelaufen** | Er gilt nicht mehr und verschwindet 30 Tage später aus der Liste. |

Mit **Zurückziehen** gilt ein Link sofort nicht mehr; ein schon fester Termin bleibt. Wer einen benutzten, abgelaufenen oder zurückgezogenen Link öffnet, sieht dasselbe wie bei einer Adresse, die es nie gab. Deine Buchungsseite muss an sein, und die Terminart darf nicht aus sein.

**Nur für Eingeladene:** Unter **Allgemein → Wer sie buchen kann** wählst du **Nur mit Einmal-Link**. Die Terminart steht dann nicht auf deiner Seite, und ihre eigene Adresse antwortet wie eine, die es nie gab. Verschieben und absagen lässt sich ein Termin über seinen Link wie sonst. In den E-Mails fehlt nur der Knopf, um neu zu buchen; gib dafür einen neuen Einmal-Link weiter.

## Im Link schon ausfüllen {since=0.17.0}

Weißt du schon etwas über die Person, häng es an die Adresse an, auch an einen Einmal-Link:

```text
https://flowplan.example.com/book/anna/kennenlernen#name=Eva%20Gast&email=eva@example.com&q1=Website
```

Es gibt `name`, `email`, `phone` (wenn die Seite nach der Nummer fragt) und `q1`, `q2` … für deine Fragen in ihrer Reihenfolge. Bei einer Auswahl muss die Antwort genau so heißen wie dort. Alles steht sichtbar im Formular, lässt sich ändern und wird geprüft wie Getipptes; was nicht passt, bleibt weg. Die Angaben stehen hinter einem `#`: Den Teil schickt der Browser nicht mit, er landet also in keinem Protokoll.

## Deine Kalender {since=0.17.0}

Damit niemand eine Zeit bucht, die in deinem Google-, Outlook- oder CalDAV-Kalender schon belegt ist, verbindest du ihn in den Einstellungen unter **Deine Kalender**. Eine Datenbankansicht brauchst du dafür nicht. Ein schon verbundenes Konto steht dort ebenfalls. Die Auswahl gilt in allen Arbeitsbereichen.

1. **Konto verbinden:** Bei Google und Microsoft meldest du dich beim Anbieter an, bei CalDAV (Nextcloud, iCloud, Fastmail …) mit Server-Adresse, Benutzername und App-Passwort. Fehlt ein Anbieter, hat ihn die Administration noch nicht [eingerichtet](/configuration-integrations#kalender-sync).
2. **Kalender anhaken**, die als belegt zählen. Auch Kalender, die du nur lesen darfst, lassen sich wählen.
3. Auf Wunsch unter **Buchungen eintragen in** einen Kalender wählen.

**Was zählt:** Termine, die als beschäftigt eingetragen sind, auch ganztägige und Serien. Als frei markierte, abgesagte und von dir abgelehnte Termine zählen nicht. Die Pausen davor und danach bleiben ebenfalls frei. Ganze Tage gelten in der Zeitzone deiner ersten Terminart.

**Wann gefragt wird:** Die Übersicht der freien Zeiten ist bis zu zwei Minuten alt. Wählt jemand eine Zeit und noch einmal beim Bestätigen, fragt Flowplan jeden angehakten Kalender live nach genau dieser Zeit.

**Nicht erreichbar:** Antwortet ein Kalender nicht, gilt sein letzter bekannter Stand höchstens eine Stunde. Danach kann niemand mehr bei dir buchen, bis er wieder antwortet. Die Seite bittet freundlich um etwas Geduld und nennt keinen Grund; du bekommst eine Benachrichtigung. Verbinde das Konto dann neu oder nimm den Haken weg.

### Buchungen eintragen

Mit einem Kalender unter **Buchungen eintragen in** trägt Flowplan feste Termine direkt dort ein, verschiebt und löscht sie mit dem Meeting. Deine E-Mail zur Buchung hat dann keine Kalenderdatei, damit nichts doppelt im Kalender steht. Google und Microsoft fragen dafür einmal nach einer weiteren Erlaubnis. Die Auswahl gilt für neue Buchungen; frühere bleiben, wo sie sind. Klappt das Eintragen nicht, versucht Flowplan es weiter und sagt dir nach etwa einer Stunde Bescheid.

**Löschst oder verschiebst du den Termin in deinem Kalender**, ändert sich an der Buchung nichts von selbst. Flowplan bemerkt es nach einigen Minuten, bei Terminen in mehr als einer Woche nach bis zu einer Stunde, und fragt dich im Meeting und unter **Kommende Buchungen**:

| Antwort | Was geschieht |
| --- | --- |
| **Buchung verschieben** | Die Buchung bekommt die Zeit aus deinem Kalender, die andere Person eine E-Mail. |
| **Zur alten Zeit lassen** oder **Wieder eintragen** | Die Buchung bleibt, dein Kalender wird angepasst. |
| **Buchung absagen** | Der Termin wird abgesagt, die andere Person bekommt eine E-Mail. |

## So buchen andere {since=0.17.0}

1. **Zeit wählen:** Tage mit freien Zeiten sind im Kalender hervorgehoben. Die Zeiten erscheinen in der Zeitzone des Geräts, eine andere lässt sich auswählen.
2. **Angaben machen:** Name, E-Mail-Adresse und deine Fragen.
3. **Bestätigen:** Es kommt eine E-Mail mit einem Link. Die Zeit ist 15 Minuten reserviert; fest wird der Termin erst mit einem Klick auf **Termin bestätigen**. Ein Mailprogramm, das Links vorab öffnet, bestätigt also nichts. Danach ist die Zeit wieder für alle frei.

Zum festen Termin kommt eine E-Mail mit Zeit, Ort und Kalenderdatei. Schaltest du **Erst nach einem Klick in der E-Mail fest** aus, entfällt der dritte Schritt. Dann kann aber jemand Zeiten mit fremden oder erfundenen Adressen belegen.

Eine Zeit wird nie doppelt vergeben: Wählen zwei Personen dieselbe, bekommt sie eine, die andere sucht eine neue aus. Was sie eingetippt hat, bleibt stehen.

### Verschieben und absagen

Jede E-Mail enthält einen persönlichen Link. Darüber lässt sich der Termin verschieben oder absagen, auf Wunsch mit einem Grund. Der Link gilt bis eine Woche nach dem Termin.

Du selbst verschiebst und sagst ab wie bei jedem [Meeting](/scheduled-meetings#aendern-und-absagen); die andere Person bekommt eine E-Mail mit der neuen Zeit oder der Absage.

## Nach dem Termin {since=0.17.0}

Im Reiter **Danach** einer Terminart legst du fest, was nach der Buchung geschieht.

**Wenn der Termin fest ist**, zeigt die Seite die Bestätigung, auf Wunsch mit eigenem Text darunter. Links schreibst du als Adresse oder als `[Text](https://…)`. Mit **Eigene Seite** geht es nach ein paar Sekunden auf einer eigenen `https://`-Adresse weiter. Flowplan gibt dorthin nichts weiter, weder Name noch Zeit noch die Seite, von der jemand kommt.

**Danke sagen** schickt nach dem Termin eine E-Mail mit deinem Text, gleich nach dem Ende oder bis zu zwei Wochen später. Das gilt für Termine, die nach dem Einschalten gebucht werden.

**Wer nicht erschienen ist:** In den Einstellungen unter **Vergangene Buchungen** markierst du einen Termin als **Nicht erschienen**. Mit **Rückgängig** nimmst du das zurück. Auf Wunsch bekommt die Person dann eine E-Mail mit deinem Text und einem Link, um neu zu buchen. Sie geht erst nach zehn Minuten hinaus, damit du dich umentscheiden kannst.

Beide E-Mails sind zunächst aus. Jede geht höchstens einmal hinaus, nie zu einem abgesagten Termin und nie, nachdem die Angaben der Person gelöscht sind. Wer nicht erschienen ist, bekommt keinen Dank.

### Deine Zahlen

Unter **Deine Zahlen** stehen je Terminart und Monat Buchungen, Absagen, Verschiebungen und nicht Erschienene des letzten Jahres. Sie bleiben, wenn die Angaben der Personen gelöscht sind. Nur du siehst sie. Aufrufe deiner Seite zählt Flowplan nicht.

## Was du siehst {since=0.17.0}

Du bekommst eine Benachrichtigung, wenn jemand bucht, verschiebt oder absagt. Kommende Buchungen stehen in den Einstellungen unter **Kommende Buchungen** und als Meeting unter **Meetings**. Im Meeting zeigt **Buchung**, wer gebucht hat, die Antworten auf deine Fragen und den Grund einer Änderung. Die Antworten siehst nur du. Name und E-Mail-Adresse sehen wie bei jedem Meeting auch die Eigentümer und Bearbeiter des Arbeitsbereichs.

## Berechtigungen bei Google und Microsoft {since=0.17.0}

Für die Administration: Trag im Zustimmungsbildschirm (Google) oder in der App-Registrierung (Microsoft) ein, was ihr nutzt ([Kalender-Sync einrichten](/configuration-integrations#kalender-sync)). Flowplan fragt jede Person nur nach dem, was sie gerade verwendet, und nach mehr erst, wenn es gebraucht wird.

| Wofür | Google (`https://www.googleapis.com/auth/…`) | Microsoft Graph (delegiert) |
| --- | --- | --- |
| Datenbankansichten synchronisieren | `calendar` | `Calendars.ReadWrite` |
| Terminbuchung: belegte Zeiten lesen | `calendar.calendarlist.readonly`, `calendar.events.freebusy` | `Calendars.ReadBasic` |
| Terminbuchung: Buchungen eintragen | zusätzlich `calendar.events.owned` | `Calendars.ReadWrite` |

Fehlt ein Bereich im Zustimmungsbildschirm, warnt Google die Person oder lehnt die Anmeldung ab. In Microsoft-Mandanten, die Zustimmungen einschränken, muss eine Administration die Berechtigungen einmal für alle erteilen. Schon verbundene Konten gelten weiter und brauchen keine neue Anmeldung.

## Datenschutz {since=0.17.0}

- **Keine Cookies, kein Tracking.** Die Seite lädt nichts von fremden Servern.
- **Nur freie Zeiten.** Warum eine Zeit fehlt, verrät die Seite nicht. Eine ausgeschaltete Seite antwortet wie eine, die es nie gab.
- **Aus deinen Kalendern nur Zeiten.** Flowplan liest und speichert nur, von wann bis wann du belegt bist, nie Titel, Orte oder Teilnehmende. Google gibt nur diese Zeiten heraus; manche CalDAV-Server schicken ganze Termine, davon behält Flowplan nur die Zeiten. **Trennen** löscht sie sofort.
- **Eingetragene Buchungen.** In deinem Kalender steht der Titel des Meetings mit dem Namen der Person, der Ort und ein Link zu Flowplan. Diese Einträge gehören dir: Die Löschung nach 30 Tagen, das Trennen und das Löschen deines Kontos entfernen sie dort nicht.
- **Gelöscht nach 30 Tagen.** Name, E-Mail-Adresse, Antworten und Grund werden 30 Tage nach dem Termin gelöscht, bei einer Absage 30 Tage nach der Absage. Nicht bestätigte Anfragen verschwinden nach einem Tag. Zeit, Terminart und ob jemand erschienen ist bleiben für deine Zahlen, ohne Bezug zur Person.
- **Beim Verlassen.** Verlässt du den Arbeitsbereich oder löschst du dein Konto, werden kommende Termine abgesagt und deine Seite samt Buchungen gelöscht. [Termine im Team](/team-appointments#wenn-jemand-geht) gehen an andere.
- **Einmal-Links.** Gespeichert ist nur ein Fingerabdruck (SHA-256) des Links, dazu deine Notiz.
- **Schutz vor Spam.** Eine unsichtbare Rechenaufgabe und Grenzen je Adresse und Terminart bremsen automatische Anfragen. IP-Adressen werden dafür nur gehasht im Arbeitsspeicher gezählt.

Deine Buchungsseite, die Terminarten, Einmal-Links, gewählten Kalender und Buchungen sind Teil deines Datenexports.

## Über die API {since=0.17.0}

Mit den Befehlen `appointments.page`, `appointments.create`, `appointments.update` und `appointments.delete` richtest du deine eigene Seite über die [API](/api-and-webhooks) ein, mit `appointments.calendars` und `appointments.calendarAnswer` wählst du Kalender und beantwortest Änderungen darin; Konten verbindest du nur im Browser. `appointments.link` erstellt einen Einmal-Link und nennt seine Adresse in der Antwort, `appointments.linkDelete` zieht ihn zurück, `appointments.noShow` markiert, wer nicht erschienen ist. `GET /api/scheduling/appointments?workspace=…` liest alles mit den kommenden und vergangenen Buchungen und deinen Zahlen. Buchen können nur Menschen auf der Seite selbst.
