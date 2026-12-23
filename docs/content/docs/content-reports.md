---
keywords: Inhalt melden, Meldung, Meldungen, Missbrauch, rechtswidrig, Urheberrecht, Phishing, Spam, DSA, Digital Services Act, Notice and Action, Begründung, Konto sperren
---

# Meldungen zu öffentlichen Inhalten

Wie Besucher veröffentlichte und geteilte Seiten und öffentliche Formulare melden, wie die Administration darüber entscheidet und wer davon erfährt.

**Mehr zum Thema:** [Im Web veröffentlichen](/publishing) · [Teilen](/sharing) · [Formulare](/forms#formular-teilen) · [Die Instanz verwalten](/administration)

## Hintergrund {since=0.12.4}

Wer Inhalte anderer im Web zugänglich macht, ist ein Hosting-Anbieter. Der Digital Services Act der EU (DSA, Verordnung (EU) 2022/2065) verlangt von Hosting-Anbietern unter anderem ein leicht zugängliches elektronisches Verfahren, mit dem jeder rechtswidrige Inhalte melden kann (Art. 16), eine Eingangsbestätigung, eine zügige und sorgfältige Entscheidung, die Information der meldenden Person über die Entscheidung und eine Begründung an die betroffene Person, wenn ihr Inhalt eingeschränkt wird (Art. 17).

Flowplan bringt dafür auf jeder Instanz – auch selbst betrieben – ein solches Verfahren mit: den Link **Inhalt melden** unter öffentlichen Seiten, eine Liste der Meldungen für die Admins, die Entscheidung mit einem Klick und die Benachrichtigungen an alle Beteiligten. Ob, wann und wie ein Inhalt eingeschränkt wird, entscheiden die Admins der Instanz, nie Flowplan selbst – es gibt keine automatische Prüfung und keine automatische Sperre.

> [!IMPORTANT]
> Diese Seite beschreibt die Funktion, sie ist keine Rechtsberatung. Ob und welche Pflichten des DSA oder anderer Gesetze für deine Instanz gelten – etwa eine Kontaktstelle (Art. 11, 12), Transparenzberichte (Art. 15, 24) oder die Meldung des Verdachts auf schwere Straftaten an Behörden (Art. 18) –, hängt davon ab, wer die Instanz betreibt und für wen. Kläre das im Zweifel mit einer Rechtsberatung.

Bei Darstellungen sexuellen Missbrauchs von Kindern: Lade nichts herunter und leite nichts weiter, beende die Veröffentlichung und wende dich an die zuständige Stelle – in Deutschland etwa die Polizei oder eine Internet-Beschwerdestelle.

## Wo Besucher melden {since=0.12.4}

Unter jeder öffentlich erreichbaren Seite steht in der Fußzeile – neben **Impressum** und **Datenschutz**, falls die Instanz sie hat – ein unauffälliger Link **Inhalt melden**:

- unter [veröffentlichten Seiten](/publishing) und ihren Unterseiten, auch mit Passwort oder abgelaufen,
- unter Seiten, die über einen [Link mit eigenen Berechtigungen](/sharing#links-mit-eigenen-berechtigungen) geteilt sind,
- unter [einzeln geteilten oder veröffentlichten Einträgen](/sharing#einzelne-eintraege-teilen),
- unter [öffentlichen Formularen](/forms#formular-teilen) – nicht unter Formularen **Nur für Mitglieder**,
- auf der Seite eines [Links zum Sammeln von Dateien](/folders#dateien-sammeln), {since=0.17.0}
- unter Veröffentlichungen auf einer [eigenen Domain](/publishing#eigene-domain): Dort führt der Link zur Adresse der Instanz, weil die eigene Domain nur die Veröffentlichung zeigt.

Nicht gemeldet werden können die [öffentliche Vorlagen-Galerie](/templates) (sie füllen die Admins selbst) und Dateien, die jemand direkt verlinkt hat – dafür meldet man die Seite, in der sie stehen.

## Das Meldeformular {since=0.12.4}

Der Link öffnet eine eigene Seite unter `/report`. Welche Seite gemeldet wird, steht in ihrer Adresse und wird oben angezeigt; ändern lässt sie sich nicht. Das Formular braucht kein Konto, funktioniert auf dem Smartphone und auch ohne JavaScript.

| Feld | |
| --- | --- |
| **Grund** | Rechtswidriger Inhalt · Darstellung sexuellen Missbrauchs von Kindern · Urheberrechtsverletzung · Betrug oder Phishing · Persönliche Daten ohne Einwilligung · Spam · Sonstiges |
| **Was ist an dem Inhalt nicht in Ordnung?** | Pflicht, höchstens 5000 Zeichen: welcher Teil der Seite betroffen ist und warum |
| **Name** und **E-Mail-Adresse** | Pflicht – außer beim Grund **Darstellung sexuellen Missbrauchs von Kindern**: Dafür darf man ohne beides melden (DSA Art. 16 Abs. 2 c). Die Adresse dient nur der Eingangsbestätigung und der Entscheidung. |
| **Ich bin in gutem Glauben überzeugt, dass die Angaben richtig und vollständig sind.** | Pflicht |

Nach **Meldung senden** zeigt die Seite eine Bestätigung mit der **Nummer der Meldung** (etwa `R-7K3M-PX2D`). Mit E-Mail-Adresse kommt dieselbe Nummer als Eingangsbestätigung per E-Mail – sofern die Instanz [E-Mail verschickt](/administration#e-mail). Wer veröffentlicht hat, erfährt nie, wer gemeldet hat.

Ist unter **Kontakt für Meldungen** etwas eingetragen (siehe [Meldungen ausschalten](#meldungen-ausschalten)), steht es unter dem Formular.

### Schutz vor Missbrauch

Damit niemand mit Meldungen die Administration überflutet, gelten Grenzen; darüber hinaus antwortet das Formular „Zu viele Meldungen in kurzer Zeit“:

- je Besucher 5 Meldungen pro Stunde und 20 pro Tag – gezählt nach einem Hash der Adresse, nur im Arbeitsspeicher, nie gespeichert,
- je E-Mail-Adresse 10 pro Tag,
- je Seite 30 pro Tag,
- für die ganze Instanz 300 pro Stunde.

Ein für Menschen unsichtbares Feld fängt Skripte ab: Meldungen, in denen es ausgefüllt ist, werden wie angenommen beantwortet und verworfen. Ein Captcha gibt es nicht, Cookies setzt das Formular keine.

## Benachrichtigung der Admins {since=0.12.4}

Jede neue Meldung geht als Benachrichtigung der Art **Meldungen zu öffentlichen Inhalten** an alle Admins der Instanz – in den Posteingang, als Push und mit der E-Mail-Zusammenfassung; Chat-Apps sind aus. Jeder Admin ändert das für sich unter **Einstellungen → Benachrichtigungen** ([Benachrichtigungen](/notifications)). Meldungen mit dem Grund Missbrauchsdarstellung sind als kritisch markiert. Ein Tipp auf die Benachrichtigung öffnet die Meldung.

Solange Meldungen offen sind, stehen sie unter [Instanz auf einen Blick](/administration#instanz-auf-einen-blick) im Live-Streifen bei den Hinweisen (mit Missbrauchsdarstellung bei den Störungen), der Abschnitt **Meldungen** zeigt ihre Zahl, und ein Punkt markiert ihn in der Seitenleiste der Einstellungen.

## Meldungen bearbeiten {since=0.12.4}

Die Meldungen stehen unter **Einstellungen → Instanz → Meldungen** in der Gruppe **Sicherheit** (`/#settings/instance/reports`). Nur Admins der Instanz sehen sie – angemeldet im Browser, nie mit einem API-Token.

### Die Liste

Oben wählst du **Status** (**Offen**, **Entschieden**, **Alle**) und **Grund** und suchst nach Nummer, Titel, Adresse oder Text der Meldung. Offene Meldungen stehen zuerst, die älteste oben; entschiedene folgen, die neueste Entscheidung zuerst. Jede Zeile zeigt Zustand, Grund, Nummer, den Titel der Seite, die Art der Adresse und wann gemeldet wurde – und „nicht mehr öffentlich“, wenn die Adresse inzwischen nicht mehr funktioniert, etwa weil die Veröffentlichung schon beendet ist. **Weitere laden** holt die nächsten 30.

### Eine Meldung

Ein Klick öffnet die Meldung auf einer eigenen Seite (`/#settings/instance/reports/report/<id>`):

- **Gemeldete Adresse** – als Link, solange sie öffentlich ist; so prüfst du den Inhalt so, wie Besucher ihn sehen.
- **Art:** Veröffentlichung, Freigabelink, geteilter Eintrag oder öffentliches Formular.
- **Seite** mit Arbeitsbereich. Der Link öffnet sie in der App – nur, wenn du dort Zugriff hast; Admin-Rechte allein geben keinen ([Was Admins sehen](/user-management#was-admins-sehen)).
- **Öffentlich gemacht von:** wer veröffentlicht, den Link erstellt oder (bei Formularen) die Seite verantwortet – und, wenn es jemand anderes ist, der **Eigentümer der Seite**.
- **Meldende Person:** Name und E-Mail-Adresse, bis entschieden ist.
- **Weitere Meldungen** zur selben Seite und die **Begründung der meldenden Person**.

### Entscheiden

Unter **Entscheiden** schreibst du auf Wunsch eine **Anmerkung**; sie geht mit der Begründung an die Person, die veröffentlicht hat, und an die meldende Person. Dann eine der drei Entscheidungen:

| Entscheidung | Was passiert |
| --- | --- |
| **Veröffentlichung beenden** / **Freigabe deaktivieren** / **Formular schließen** | Dasselbe wie der Schalter der Person selbst: Eine Veröffentlichung endet ganz, mit allen Unterseiten und einer eigenen Domain; ein Freigabelink oder ein geteilter Eintrag wird widerrufen; ein öffentliches Formular wird ausgeschaltet. Die Adresse antwortet danach mit „nicht gefunden“. |
| **Konto sperren** | Zusätzlich wird das Konto gesperrt, das den Inhalt öffentlich gemacht hat: Es wird abgemeldet und kann sich nicht mehr anmelden, bis du es unter [Benutzer](/user-management) wieder entsperrst. Das eigene Konto lässt sich nicht sperren. |
| **Abweisen** | Nichts ändert sich; der Inhalt bleibt erreichbar. |

Vor den ersten beiden fragt Flowplan nach. Über jede Meldung wird genau einmal entschieden – entscheiden zwei Admins gleichzeitig, gilt die erste Entscheidung. Jede Entscheidung steht im [Aktivitätsprotokoll](/administration#aktivitaetsprotokoll) (`report.restricted`, `report.suspended`, `report.dismissed`, mit Nummer und Anmerkung); eine Sperre zusätzlich als Sicherheitsereignis ([Sicherheit](/security-monitoring#sicherheit)).

> [!NOTE]
> Wer veröffentlicht hat, kann eine Seite danach erneut veröffentlichen oder einen neuen Link erstellen – Flowplan merkt sich keine gesperrten Inhalte. Wiederholt sich das, bleibt **Konto sperren**.

## Automatische Benachrichtigungen {since=0.12.4}

Nach der Entscheidung verschickt Flowplan von selbst, jeweils in der Sprache der Empfänger:

**An die Person, die den Inhalt öffentlich gemacht hat** – und an den Eigentümer der Seite, wenn das jemand anderes ist –, bei **Veröffentlichung beenden** und **Konto sperren** eine Begründung per E-Mail und im Posteingang (Art **Sicherheitshinweise**). Sie nennt:

- was eingeschränkt wurde, etwa „Die Veröffentlichung von „Leitfaden“ wurde beendet.“, und ob das Konto gesperrt wurde,
- die betroffene Adresse und den Grund der Meldung,
- dass die Entscheidung auf einer Meldung beruht – ohne zu sagen, von wem – und dass eine Person entschieden hat, kein automatisches Verfahren,
- die Anmerkung der Administration, falls es eine gibt,
- wohin man sich wenden kann, wenn man die Entscheidung für falsch hält, mit der Nummer der Meldung.

Die E-Mail geht auch dann, wenn die Person E-Mails für Sicherheitshinweise ausgeschaltet hat; ohne E-Mail-Versand der Instanz bleibt nur der Posteingang. Beim Abweisen bekommt sie keine Nachricht.

**An die meldende Person**, wenn sie eine E-Mail-Adresse angegeben hat, das Ergebnis: dass der Inhalt eingeschränkt wurde und unter der Adresse nicht mehr öffentlich ist, oder dass die Administration keinen Grund dafür gefunden hat – mit der Anmerkung, wohin sie sich bei Widerspruch wenden kann, und dem Hinweis, dass ihr Name und ihre Adresse nun gelöscht sind. Eine Sperre des Kontos erfährt sie nicht. Die Sprache ist die, in der sie das Formular ausgefüllt hat.

## Was gespeichert wird und wie lange {since=0.12.4}

Zu jeder Meldung speichert Flowplan die Nummer, die Art und die Adresse des gemeldeten Inhalts samt Seite (und Eintrag), wer ihn öffentlich gemacht hat, Grund, Begründung, die Sprache des Formulars, den Zeitpunkt und später die Entscheidung mit Anmerkung, wer entschieden hat und wann.

- **Name und E-Mail-Adresse der meldenden Person** werden gelöscht, sobald entschieden ist. Offene Meldungen behalten sie bis dahin.
- **Entschiedene Meldungen** werden zwei Jahre nach der Entscheidung gelöscht; bis dahin bleiben sie ohne Daten der meldenden Person als Nachweis, was entschieden wurde.
- **Keine IP-Adresse**, keine Cookies, kein Tracking. Die Grenzen je Besucher zählen nur im Arbeitsspeicher.
- Verschickte E-Mails liegen wie alle E-Mails sieben Tage in der Warteschlange der Instanz; [Sicherungen](/storage-and-backups) enthalten die Meldungen, bis sie ersetzt werden.

## Meldungen ausschalten {since=0.12.4}

Unter **Einstellungen → Instanz → Meldungen → Meldungen auf öffentlichen Seiten** steht der Schalter – eingeschaltet, wenn du nichts änderst. Ausgeschaltet verschwindet der Link **Inhalt melden** von allen öffentlichen Seiten, und das Formular und seine Schnittstelle antworten mit „nicht gefunden“. Vorhandene Meldungen bleiben in der Liste und lassen sich weiter entscheiden. Das Umschalten steht im Aktivitätsprotokoll.

Darunter trägst du unter **Kontakt für Meldungen** auf Wunsch eine Kontaktangabe ein – etwa `abuse@example.org` oder die Adresse einer Seite, höchstens 300 Zeichen. Sie steht unter dem Meldeformular und in allen Benachrichtigungen als Ansprechpartner für Rückfragen und Widerspruch. Leer heißt es dort „die Administration dieser Instanz“.

Beide Einstellungen gehören zu den Instanz-Einstellungen, die [Einstellungen exportieren / importieren](/administration#instanz) mitnimmt (`contentReports`, `contentReportsContact`).
