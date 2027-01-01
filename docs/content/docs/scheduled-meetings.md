---
keywords: Meeting, Meetings planen, Termin, Einladung, Kalendereinladung, ICS, iCalendar, Zusagen, Absagen, Erinnerung, Beitrittslink, Agenda, Protokoll, Protokollseite, Serie, wiederkehrend, Terminsuche, frei/belegt, Free/Busy, Terminabstimmung, Umfrage, Doodle, Gastlink, Gast, Warteraum, im Meeting, Zoom, Teams, Videokonferenz, Google Meet, Calendly, Terminplanung, Meeting-Link
---

# Meetings planen

Plane Termine mit Einladung, Agenda und Protokollseite, finde eine Zeit, die allen passt, und lass Gäste ohne Konto über einen Link in den Anruf. Für Besprechungs-Aufnahmen und Transkripte gibt es den Block [Besprechungen](/meetings).

## Meetings einschalten {since=0.14.0}

**Meetings planen** und **Gastlinks** sind zwei eigene Bausteine und in jedem Arbeitsbereich zunächst aus. Die Eigentümer schalten sie unter **Einstellungen → Arbeitsbereich → Funktionen** ein ([Funktionen des Arbeitsbereichs](/workspace-appearance#funktionen-des-arbeitsbereichs)). Gastlinks brauchen außerdem [Anrufe](/calls); ohne Anrufe ist ein Meeting eine Einladung mit Protokollseite, ohne Beitrittslink. Admins können beide für die ganze Instanz abschalten ([Funktionen dieser Instanz](/instance-features)).

Meetings sind für Mitglieder des Arbeitsbereichs; Gäste des Arbeitsbereichs können nicht eingeladen werden. Wer im Arbeitsbereich nur liest, beantwortet Einladungen und tritt bei, plant aber keine eigenen Meetings. {since=0.17.1} Personen ohne Konto lädst du per E-Mail ein.

## Ein Meeting planen {since=0.14.0}

Die nächsten Meetings stehen auch im Tab **Kalender** der [Seitenleiste](/pages-and-spaces#tabs-in-der-seitenleiste), ein laufendes mit **Jetzt beitreten** {since=0.14.3}. Dort stehen sie mit den Terminen deiner Kalender in einer Agenda für heute, morgen und die nächsten Tage; oben die Woche, ein Tipp auf den Monatsnamen zeigt den ganzen Monat. {since=0.16.0} **Alle Kalender** darunter öffnet sie [in einer Ansicht](/device-calendars#alle-kalender-in-einer-ansicht). {since=0.17.0} Öffne **Meetings** in der Seitenleiste und klicke **Planen** – oder **Meeting planen** in der Werkzeugleiste einer Kalenderansicht. Dann bekommt das Meeting dort auch einen Eintrag, der sich mit dem Meeting verschiebt.

Geplant wird in Schritten: **Was** (Titel, fester Termin oder Terminabstimmung), **Wann**, **Wer**, **Extras** und **Übersicht**, auf breiten Bildschirmen mit einer Vorschau daneben. Ein Titel genügt: **Planen** legt das Meeting gleich zur nächsten halben Stunde an, 30 Minuten lang; bei einer Terminabstimmung schlägt **Abstimmung starten** drei Zeiten an den nächsten Werktagen vor. **Weiter einrichten** führt durch die übrigen Schritte, **Wer** und **Extras** lassen sich überspringen. **Jetzt planen** legt alles in einem Zug an – schlägt etwas fehl, bleibt nichts davon gespeichert. {since=0.14.1}

| Feld | Was es bewirkt |
| --- | --- |
| **Titel**, **Beginn**, **Dauer**, **Zeitzone** | Wann das Meeting stattfindet. Die Zeit gilt in der gewählten Zeitzone; jede Person sieht sie in ihrer eigenen. |
| **Wiederholen** | Täglich, wöchentlich, monatlich oder jährlich, mit Intervall, bis zu einem Datum oder eine Anzahl lang. Eine Serie bleibt bei ihrer Uhrzeit, auch über die Zeitumstellung. |
| **Raum** | Ein Besprechungsraum für diese Zeit, sobald die Administration Räume angelegt hat ([Räume buchen](/rooms)). {since=0.16.0} |
| **Eingeladen** | Mitglieder des Arbeitsbereichs. **Weitere Personen per E-Mail** lädt Adressen ohne Konto ein (eine pro Zeile, `Name <adresse@example.org>` geht auch) – nur wenn die Instanz E-Mails verschicken kann. |
| **Agenda- und Protokollseite in** | Ein Bereich, in dem du Seiten erstellen darfst. Dort entsteht die Protokollseite ([unten](#agenda-und-protokoll)). |
| **Agenda** | Ein Punkt pro Zeile; er erscheint in der Einladung und auf der Protokollseite. |
| **Erinnerung** | Wie lange vor dem Beginn alle eine Benachrichtigung bekommen (Standard 10 Minuten). |
| **Gastlink erstellen** | Mit dem Baustein Gastlinks: ein Link, über den Menschen ohne Konto teilnehmen ([unten](#gastlinks-und-warteraum)). |

**Planen** schickt allen Eingeladenen eine Benachrichtigung und eine E-Mail mit einer Kalenderdatei (`.ics`), die Kalender-Apps als Einladung erkennen. Als Absender steht die Adresse der Instanz mit deinem Namen – deine eigene Adresse geht an niemanden, und jede Person sieht in ihrer Datei nur sich selbst.

### Ganztägige Meetings {since=0.17.1}

Mit **Ganztägig** im Schritt **Wann** (oder beim Bearbeiten) belegt ein Meeting einen Tag ohne Uhrzeit, etwa einen Teamtag. Es steht für alle an diesem Tag, gleich in welcher Zeitzone, und die Kalenderdatei der Einladung enthält nur das Datum. Einen Anruf und einen Gastlink hat es nicht, und es belegt niemandes Zeit: **Zeit finden** und dein Status übergehen es. Ein Raum ist dagegen den ganzen Tag gebucht. Wiederholen lässt es sich; Terminabstimmungen und gebuchte Termine haben immer eine Uhrzeit.

Als **Erinnerung** wählst du **Am Morgen des Tages** (9 Uhr) oder **Am Abend davor** (18 Uhr). Sie kommt um diese Uhrzeit dort, wo jede Person gerade ist: Es gilt die Zeitzone des Geräts, auf dem sie Flowplan zuletzt geöffnet hat, sonst die des Meetings. {since=0.18.0}

Am schnellsten planst du es [aus „Alle Kalender“](/device-calendars#ein-meeting-vom-kalender-aus-planen). Machst du aus einem Meeting mit Uhrzeit ein ganztägiges, gilt sein Gastlink nicht mehr.

### Ändern und absagen

Organisatorin oder Organisator und alle, die den Bereich des Meetings bearbeiten dürfen, ändern und sagen ab (ohne Bereich: Eigentümer und Bearbeiter des Arbeitsbereichs). Eine neue Zeit, ein neuer Titel oder eine neue Agenda gehen als Änderung derselben Einladung hinaus – Kalender-Apps ersetzen den Termin, statt einen zweiten anzulegen; bei einer neuen Zeit fragt Flowplan alle noch einmal nach ihrer Antwort. Wer von der Liste genommen wird, bekommt eine Absage.

**Meeting absagen** schickt allen eine Absage und löscht das Meeting mit allen eingeladenen Adressen; die Protokollseiten bleiben. In einer Serie sagt **Nächsten Termin absagen** nur diesen einen Termin ab.

## Das Meeting im Überblick {since=0.14.0}

Ein geöffnetes Meeting zeigt oben eine Karte mit Titel, Zeit, Zeitzone und Stand (**Geplant**, **Läuft gerade**, **Termin wird abgestimmt**) und den beiden wichtigsten Knöpfen **Beitreten** und **Protokoll**. Darunter folgen Gruppen: deine Antwort, die Agenda, **Teilnehmende** mit ihren Rollen und Antworten, der **Gastlink** und **Aufgaben übernehmen**. **Bearbeiten** und **Meeting absagen** stehen in einer Leiste, die beim Scrollen unten bleibt. Auf dem Handy passt alles in die Breite; die Knöpfe teilen sich die Zeile. {since=0.14.0}

## Zusagen, absagen, beitreten {since=0.14.0}

- **Mitglieder** antworten im Meeting mit **Zusagen**, **Vielleicht** oder **Absagen**. Die Erinnerung kommt als Benachrichtigung; ein Klick öffnet das Meeting.
- **Eingeladene ohne Konto** öffnen den Knopf **Antworten** in ihrer E-Mail. Die Seite zeigt Titel, Zeit, Agenda und den Namen der Organisatorin – nichts über die anderen Eingeladenen – und nimmt die Antwort erst mit einem Klick an; ein Mailprogramm, das Links vorab öffnet, antwortet also nicht. Der Link ist signiert, gilt bis eine Woche nach dem Meeting und hört auf zu gelten, sobald die Person ausgeladen oder das Meeting gelöscht wird.
- **Beitreten** öffnet den Anruf des Meetings ([Anrufe](/calls)) – zuerst mit dem [Gerätetest](/calls#vor-dem-beitreten-geraetetest). {since=0.14.0} Organisatorin, Eingeladene, die nicht abgesagt haben, und wer das Meeting verwaltet, sprechen mit Audio, Video und Bildschirm.
- **Länger als geplant:** Läuft der Anruf über das geplante Ende hinaus, bleibt das Meeting unter **Meetings** und im Tab **Kalender** mit **Läuft** und **Beitreten** stehen, bis der Anruf endet. {since=0.15.0}
- **Auf einem anderen Gerät:** Bist du schon auf einem Gerät im Anruf, zeigen deine anderen Geräte oben **Du bist in einem Anruf auf einem anderen Gerät** mit **Hier beitreten** – dann wählst du wie gewohnt, ob das Gerät dazukommt oder übernimmt ([Auf mehreren Geräten](/calls#auf-mehreren-geraeten)). {since=0.15.0}

Läuft ein Meeting, dem du zugesagt hast (oder das du organisierst), zeigt Flowplan dich als **im Meeting** ([Anwesenheit](/chat#anwesenheit-und-status)) – nur das, nie welches Meeting. Teilst du deine belegten Zeiten, steht dabei, bis wann, und belegte Zeiten deiner verbundenen Kalender zählen mit. {since=0.16.0}

## Agenda und Protokoll {since=0.14.0}

Mit einem Bereich entsteht beim Planen eine Seite aus einer Vorlage: ein Link zum Meeting, die **Agenda**, die **Teilnehmenden**, **Notizen**, **Beschlüsse** und **Aufgaben** als Aufgabenliste. Das Meeting verlinkt die Seite (**Protokoll**), die Seite das Meeting. Eingeladene, die den Bereich nicht lesen dürfen, bekommen die Seite zum Bearbeiten geteilt.

- **Serien:** Die Serie bekommt eine Übersichtsseite, und jeder Termin eine eigene Protokollseite darunter – angelegt, sobald der Termin beginnt oder jemand sein **Protokoll** öffnet.
- **Aufgaben übernehmen:** Offene Aufgaben der Protokollseite werden mit einem Klick Einträge einer Datenbank, in die du Einträge erstellen darfst – jede Aufgabe einmal, mit einem Link zurück zum Meeting.
- **Umfragen und Anwesenheit:** Das Ergebnis einer [Umfrage im Anruf](/call-features#umfragen) kommt am Ende ins Protokoll; unter **Anwesenheit** sehen Organisation und wer das Meeting bearbeiten darf, wer wann dabei war ([Wer war dabei](/call-features#wer-war-dabei)). {since=0.14.0}

## Eine Zeit finden {since=0.14.0}

**Zeit finden** im Planungsdialog fragt für dich und alle Eingeladenen ab, wann sie in den nächsten zwei Wochen beschäftigt sind, und schlägt freie Zeiten an Werktagen zwischen 8 und 18 Uhr vor. Gezählt werden:

- Meetings, die jemand organisiert oder zu denen er eingeladen ist und nicht abgesagt hat,
- Einträge der Kalender, die jemand verbunden hat (Google, Microsoft 365, CalDAV – über den [Kalender-Abgleich](/views#kalender)),
- Einträge mit Uhrzeit in Kalenderansichten des Arbeitsbereichs, deren Personen-Eigenschaft die Person nennt.

Sichtbar sind nur **belegte Zeiten** – nie Titel, Inhalte, Kalender oder Datenbanken. Ganztägige Einträge zählen nicht als belegt. Termine, die in einem verbundenen Kalender als **frei** markiert sind, zählen nicht; Termine als **abwesend** zählen, auch ganztägige. {since=0.16.0} Wer das nicht möchte, schaltet unter **Einstellungen → Benachrichtigungen → Kanäle → Meetings** {since=0.14.1} den Schalter **In der Terminsuche zeigen, wann ich beschäftigt bin** aus; dann sieht niemand etwas, nicht einmal, ob die Person frei ist.

### Das Terminplanungs-Raster {since=0.16.0}

Mit **Zeit finden** zeigt der Dialog ein Raster für den Tag des Meetings, wie in Outlook: eine Zeile pro Person und **Alle** für alle zusammen, die Stunden von 7 bis 20 Uhr (der Rest per Scrollen), belegte Zeiten als graue Blöcke ohne Titel. Wer seine Zeiten nicht teilt, erscheint gestreift mit **Keine Angabe**.

- **Das Meeting** ist ein Rahmen über allen Zeilen. Ziehen verschiebt es, Ziehen an den Kanten ändert die Dauer, in 15-Minuten-Schritten. Mit der Tastatur verschieben die Pfeiltasten, **Umschalt** + Pfeiltasten ändern die Dauer.
- **Überschneidungen** färben den Rahmen rot, darunter steht, wer belegt ist.
- **←** und **→** oder das Datum wechseln den Tag; **Nächste freie Zeit** springt zur nächsten Zeit, zu der alle frei sind (werktags 8 bis 18 Uhr).
- Rahmen und die Felder für Tag, Beginn und Ende sind dieselbe Zeit: Eine Änderung an einem zeigt sich am anderen.

Auf dem Telefon scrollen die Zeilen seitwärts und sind groß genug zum Tippen; Tippen auf eine freie Stelle setzt das Meeting dorthin.

### Andere buchen lassen {since=0.17.0}

Mit der [Terminbuchung](/appointments) wählen andere selbst eine freie Zeit bei dir, ohne Konto, auf einer Seite mit eigener Adresse. Aus jeder Buchung wird ein Meeting.

### Termin abstimmen lassen

Statt einer Zeit schlägst du mit der Art **Terminabstimmung** mehrere Zeiten vor (bis zu 20). Alle Eingeladenen stimmen mit **Ja**, **Vielleicht** oder **Nein** ab – Mitglieder im Meeting, Eingeladene ohne Konto über den Link in ihrer E-Mail, ohne die Stimmen der anderen zu sehen. Wer das Meeting verwaltet, sieht die Summen und klickt **Diese Zeit nehmen**: Dann gehen die Einladungen mit Kalenderdatei hinaus.

## Gastlinks und Warteraum {since=0.14.0}

Mit dem Baustein **Gastlinks** erstellen Organisatorin und wer das Meeting verwaltet im Meeting einen **Gastlink**. Eingeladene ohne Konto bekommen ihn in der E-Mail.

- **Die Startseite für Gäste:** Wer den Link öffnet, sieht Titel, Zeit und wer das Meeting organisiert, gibt einen Namen ein und prüft Kamera, Mikrofon und Lautsprecher ([Gerätetest](/calls#vor-dem-beitreten-geraetetest)) – mit Mikrofon oder stumm, mit oder ohne Kamera. **In den Warteraum** klopft an. Im Warteraum zeigt die Seite in Ruhe, wer als Nächstes dran ist; wird jemand abgelehnt oder ist das Meeting vorbei, sagt sie das klar. {since=0.14.0}
- **Warteraum:** Wer wartet, erscheint oben im Meeting und im Anruf in einem farbigen Banner (**2 warten im Warteraum**), alle, die moderieren, bekommen im Anruf einen kurzen Hinweis mit leisem Ton, und die Organisatorin eine Benachrichtigung. **Hereinlassen** lässt eine Person herein, **Alle hereinlassen** alle, **Ablehnen** schickt sie weg, **Entfernen** nimmt sie auch mitten im Anruf heraus. {since=0.14.0}
- **Nur der Anruf:** Gäste sprechen, zeigen ihre Kamera und teilen ihren Bildschirm, sobald jemand aus dem Meeting den Anruf gestartet hat. Sie schreiben nicht im Chat des Anrufs, zeigen nicht auf geteilte Bildschirme und sehen nichts sonst aus dem Arbeitsbereich.
- **Aufzeichnung nur mit Zustimmung:** Möchte jemand, der moderiert, den Anruf [aufzeichnen](/media-server#aufzeichnen), fragt die Gastseite auch Gäste; aufgezeichnet wird erst, wenn alle zugestimmt haben. Läuft eine Aufzeichnung, kommen Gäste nur mit ihrer Zustimmung in den Anruf. {since=0.14.0}
- **Eine geteilte Seite:** Ist eine Seite über einen [Freigabelink](/sharing) geteilt, kann sie unter **Für Gäste zeigen** neben dem Anruf erscheinen – mit den Regeln dieses Links (Passwort, Ablauf, Rolle).
- **Ohne Spuren:** Gäste haben kein Konto und bekommen kein Cookie. Gespeichert wird nur der eingegebene Name, solange das Meeting besteht; Anfragen sind je Adresse und Meeting begrenzt, Adressen werden dafür nur im Speicher und nur verschlüsselt verwendet.
- **Der Link im Meeting:** eine Zeile mit **Kopieren**; unter **⋯** macht **Neuer Link** alle bisherigen Links ungültig, **Link aufheben** schließt den Warteraum. **Eine Seite für Gäste zeigen** klappt das Feld für den Freigabelink auf. {since=0.14.0}

## Über die API und MCP {since=0.14.0}

Über die [API](/api-and-webhooks) planst und änderst du Meetings mit den Befehlen `scheduling.*`; `GET /api/scheduling/meetings`, `/meeting` und `/freebusy` lesen. Ein KI-Assistent liest mit `list_scheduled_meetings` deine Meetings und plant mit `create_scheduled_meeting` eines ([MCP-Werkzeuge](/mcp-tools)).
