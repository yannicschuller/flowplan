---
keywords: Team-Buchungsseite, Terminbuchung im Team, reihum, Round Robin, gemeinsamer Termin, Termin mit mehreren, Vorrang, Termin übergeben, Gastgeber ändern, Vertretung, Support-Termin, Bewerbungsgespräch, Beratungstermin
---

# Terminbuchung im Team

Eine Buchungsseite für ein ganzes Team: Wer bucht, bekommt einen Termin bei einem Mitglied, das gerade frei ist, oder mit mehreren gemeinsam. Alles Weitere funktioniert wie bei der eigenen [Terminbuchung](/appointments).

## Teamseite anlegen {since=0.17.0}

Teamseiten legen die Eigentümer des Arbeitsbereichs an: unter **Einstellungen → Arbeitsbereich → Terminbuchung → Team-Buchungsseiten**. Die Seite ist zunächst aus.

1. Namen des Teams eingeben und **Teamseite anlegen**.
2. Unter **Mitglieder** jemanden auswählen und **Fragen**. Dich selbst nimmst du mit **Mitmachen** auf.
3. **Terminart hinzufügen** und im Reiter **Team** festlegen, mit wem der Termin ist.
4. **Buchungsseite einschalten** und die Adresse weitergeben.

Mit **Verwalten lassen** bestimmen die Eigentümer, wer die Seite sonst noch ändern darf. Wer verwaltet, ändert Seite, Terminarten, Mitglieder und Einmal-Links, sieht die Buchungen des Teams und kann sie übergeben. Anlegen, löschen und das Verwalten vergeben können nur die Eigentümer.

### Mitglieder stimmen selbst zu

Buchbar ist nur, wer zugestimmt hat. Das gefragte Mitglied bekommt eine Benachrichtigung und antwortet in den eigenen Einstellungen mit **Ich bin dabei** oder **Ablehnen**. Bis dahin steht **Gefragt** hinter dem Namen. Mit **Verlassen** steigt jedes Mitglied jederzeit wieder aus. Mitmachen können nur volle Mitglieder des Arbeitsbereichs, keine Gäste.

Im Team erfährt dabei niemand, wann oder warum jemand beschäftigt ist, auch wer die Seite verwaltet nicht.

## Reihum oder gemeinsam {since=0.17.0}

| Einstellung | Wann eine Zeit frei ist | Wer den Termin bekommt |
| --- | --- | --- |
| **Reihum** | Mindestens ein ausgewähltes Mitglied ist frei. | Ein freies Mitglied. Flowplan verteilt gleichmäßig. |
| **Gemeinsam** | Alle ausgewählten Mitglieder sind frei. | Alle zusammen. |

**Verteilung reihum:** Unter den freien Mitgliedern zählt zuerst der Vorrang: **Zuerst**, **Normal** oder **Nur wenn sonst niemand kann**. Danach bekommt den Termin, wer in den letzten 30 Tagen die wenigsten Buchungen dieser Terminart hatte. Ist das Mitglied beim Bestätigen nicht mehr frei, springt ein anderes ein.

**Gemeinsam** ist eine Terminart erst buchbar, wenn alle Ausgewählten zugestimmt haben, **Reihum** ab dem ersten.

Zeiten, Pausen und **Höchstens am Tag** gelten für die Terminart als Ganzes, nicht je Mitglied. Ob jemand frei ist, prüft Flowplan wie auf der eigenen Seite, samt den verbundenen [Kalendern](/appointments#deine-kalender) jedes Mitglieds. Antwortet der Kalender eines Mitglieds länger als eine Stunde nicht, fällt es reihum so lange weg. Gemeinsam kann dann niemand buchen. Den Hinweis bekommt nur das Mitglied selbst.

## Was andere sehen {since=0.17.0}

Die Seite nennt zunächst niemanden: Wer bucht, erfährt erst mit dem festen Termin, mit wem er ist. Schaltest du **Mitglieder zeigen** ein, stehen Namen und Bilder der Mitglieder auf der Seite.

Einmal-Links, **Nur mit Einmal-Link**, Feiertage und alles unter **Danach** gehen wie bei der [eigenen Seite](/appointments#einmal-links).

## Buchungen übergeben {since=0.17.0}

Einen kommenden Termin kann ein anderes Mitglied übernehmen: im Meeting unter **Buchung** oder für die Verwaltung unter **Kommende Buchungen**. **Übergeben** geht an ein bestimmtes Mitglied oder an **Wer frei und an der Reihe ist**. Bei gemeinsamen Terminen wählst du dazu, wer abgibt.

Übernehmen kann nur, wer zugestimmt hat und frei ist. Klappt es nicht, nennt Flowplan keinen Grund. Wer gebucht hat, bekommt eine geänderte Einladung: Zeit, Ort und Kalendereintrag bleiben, nur der Name ändert sich. Beide Mitglieder bekommen eine Nachricht, und der Eintrag wandert in den verbundenen Kalender des neuen.

Verschiebt die andere Person den Termin, bleibt er bei denselben Mitgliedern. Bei gemeinsamen Terminen trägt Flowplan ihn in den Kalender jedes Mitglieds ein. Löscht oder verschiebt ihn dort jemand, fragt Flowplan nur dieses Mitglied, wie es weitergeht.

## Wenn jemand geht {since=0.17.0}

- **Aus dem Team:** Neue Buchungen gehen an die anderen. Was schon gebucht ist, bleibt, bis es jemand übernimmt.
- **Aus dem Arbeitsbereich oder mit gelöschtem Konto:** Kommende Termine übergibt Flowplan an ein freies Mitglied. Gemeinsame behalten die übrigen. Kann niemand übernehmen, wird der Termin abgesagt, und die andere Person bekommt eine E-Mail.
- **Teamseite gelöscht:** Terminarten und Links gehen mit. Gebuchte Termine bleiben bei den Mitgliedern.

## Zahlen des Teams {since=0.17.0}

Wer die Seite verwaltet, sieht unter **Zahlen des Teams** Buchungen, Absagen, Verschiebungen und nicht Erschienene je Terminart und Monat, für alle zusammen und nicht je Mitglied. Sie bleiben, wenn ein Mitglied geht. Jedes Mitglied sieht unter **Deine Zahlen** die eigenen, samt den Terminen im Team.

Die Antworten auf eure Fragen sehen nur die Mitglieder, mit denen der Termin ist. In den Einstellungen der Teamseite steht nur der Name der Person, weder E-Mail-Adresse noch Antworten.

## Über die API {since=0.17.0}

`appointments.team` legt eine Teamseite an oder ändert sie, `appointments.teamDelete` löscht sie. `appointments.teamMember` fragt ein Mitglied oder lässt es verwalten, `appointments.teamAnswer` ist die eigene Antwort darauf. Terminarten entstehen mit `appointments.create` und `teamId`; `together` und `hosts` legen fest, mit wem. `appointments.host` übergibt eine Buchung. `GET /api/scheduling/appointments?team=…` liest eine Teamseite, die du verwaltest ([API](/api-and-webhooks)).
