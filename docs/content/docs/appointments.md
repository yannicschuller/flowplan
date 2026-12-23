---
keywords: Terminbuchung, Termin buchen, Buchungsseite, Terminart, Sprechstunde, Kennenlernen, Verfügbarkeit, freie Zeiten, Calendly, Cal.com, Termin verschieben, Termin absagen, Puffer, Vorlauf, Zeitzone, Erinnerung per E-Mail, Buchungslink
---

# Terminbuchung

Gib anderen eine Seite, auf der sie selbst eine freie Zeit bei dir wählen. Sie brauchen kein Konto, sehen nur freie Zeiten und nie deine Termine. Aus jeder Buchung wird ein [Meeting](/scheduled-meetings).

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
| **Allgemein** | Ob sie buchbar ist, Name, Beschreibung, Dauer, Farbe und das Ende ihrer Adresse. |
| **Zeiten** | Je Wochentag beliebig viele Zeiten, zum Beispiel 9 bis 12 und 14 bis 17 Uhr, in einer eigenen Zeitzone. Unter **Einzelne Tage** gelten für ein Datum andere Zeiten oder gar keine, zum Beispiel im Urlaub. |
| **Ort** | Anruf in Flowplan, ein eigener Link, Telefon oder eine Adresse, dazu auf Wunsch ein [Raum](/rooms). |
| **Fragen** | Bis zu zehn eigene Fragen: kurzer Text, langer Text, Auswahl oder Telefonnummer, freiwillig oder Pflicht. Nach Name und E-Mail-Adresse fragt die Seite immer. |
| **Buchen** | Bestätigung per E-Mail, Pausen davor und danach, Vorlauf, wie weit im Voraus, wie viele Termine am Tag und Erinnerungen. |

**Orte im Einzelnen:** Ein **Anruf in Flowplan** bekommt für jeden Termin einen eigenen Gastlink. Dafür müssen **Anrufe** und **Gastlinks** im Arbeitsbereich an sein, sonst fehlt die Terminart auf der Seite. Bei **Telefon** trägst du deine Nummer ein, oder du lässt das Feld leer: Dann rufst du an, und die Seite fragt nach der Nummer. Auf der Seite steht nur die Art des Ortes; Link, Nummer oder Adresse stehen erst in der E-Mail zum festen Termin.

### Welche Zeiten frei sind

Eine Zeit wird angeboten, wenn sie in deinen Zeiten liegt, Vorlauf und Pausen passen und du nicht beschäftigt bist. Gezählt wird dasselbe wie bei [Eine Zeit finden](/scheduled-meetings#eine-zeit-finden): deine Meetings, deine verbundenen Kalender und Einträge in Kalenderansichten, die dich nennen, dazu schon gebuchte und gerade reservierte Termine. Der Schalter **In der Terminsuche zeigen, wann ich beschäftigt bin** ändert daran nichts. Bei einer Terminart mit Raum muss auch der Raum frei sein.

Termine beginnen jede halbe Stunde, kürzere direkt hintereinander. Deine Zeiten gelten in der Zeitzone der Terminart, auch über die Zeitumstellung hinweg.

## So buchen andere {since=0.17.0}

1. **Zeit wählen:** Tage mit freien Zeiten sind im Kalender hervorgehoben. Die Zeiten erscheinen in der Zeitzone des Geräts, eine andere lässt sich auswählen.
2. **Angaben machen:** Name, E-Mail-Adresse und deine Fragen.
3. **Bestätigen:** Es kommt eine E-Mail mit einem Link. Die Zeit ist 15 Minuten reserviert; fest wird der Termin erst mit einem Klick auf **Termin bestätigen**. Ein Mailprogramm, das Links vorab öffnet, bestätigt also nichts. Danach ist die Zeit wieder für alle frei.

Zum festen Termin kommt eine E-Mail mit Zeit, Ort und Kalenderdatei. Schaltest du **Erst nach einem Klick in der E-Mail fest** aus, entfällt der dritte Schritt. Dann kann aber jemand Zeiten mit fremden oder erfundenen Adressen belegen.

Eine Zeit wird nie doppelt vergeben: Wählen zwei Personen dieselbe, bekommt sie eine, die andere sucht eine neue aus. Was sie eingetippt hat, bleibt stehen.

### Verschieben und absagen

Jede E-Mail enthält einen persönlichen Link. Darüber lässt sich der Termin verschieben oder absagen, auf Wunsch mit einem Grund. Der Link gilt bis eine Woche nach dem Termin.

Du selbst verschiebst und sagst ab wie bei jedem [Meeting](/scheduled-meetings#aendern-und-absagen); die andere Person bekommt eine E-Mail mit der neuen Zeit oder der Absage.

## Was du siehst {since=0.17.0}

Du bekommst eine Benachrichtigung, wenn jemand bucht, verschiebt oder absagt. Kommende Buchungen stehen in den Einstellungen unter **Kommende Buchungen** und als Meeting unter **Meetings**. Im Meeting zeigt **Buchung**, wer gebucht hat, die Antworten auf deine Fragen und den Grund einer Änderung. Die Antworten siehst nur du. Name und E-Mail-Adresse sehen wie bei jedem Meeting auch die Eigentümer und Bearbeiter des Arbeitsbereichs.

## Datenschutz {since=0.17.0}

- **Keine Cookies, kein Tracking.** Die Seite lädt nichts von fremden Servern.
- **Nur freie Zeiten.** Warum eine Zeit fehlt, verrät die Seite nicht. Eine ausgeschaltete Seite antwortet wie eine, die es nie gab.
- **Gelöscht nach 30 Tagen.** Name, E-Mail-Adresse, Antworten und Grund werden 30 Tage nach dem Termin gelöscht, bei einer Absage 30 Tage nach der Absage. Nicht bestätigte Anfragen verschwinden nach einem Tag.
- **Beim Verlassen.** Verlässt du den Arbeitsbereich oder löschst du dein Konto, werden kommende Termine abgesagt und deine Seite samt Buchungen gelöscht.
- **Schutz vor Spam.** Eine unsichtbare Rechenaufgabe und Grenzen je Adresse und Terminart bremsen automatische Anfragen. IP-Adressen werden dafür nur gehasht im Arbeitsspeicher gezählt.

Deine Buchungsseite, die Terminarten und Buchungen sind Teil deines Datenexports.

## Über die API {since=0.17.0}

Mit den Befehlen `appointments.page`, `appointments.create`, `appointments.update` und `appointments.delete` richtest du deine eigene Seite über die [API](/api-and-webhooks) ein; `GET /api/scheduling/appointments?workspace=…` liest sie mit den kommenden Buchungen. Buchen können nur Menschen auf der Seite selbst.
