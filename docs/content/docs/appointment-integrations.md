---
keywords: Buchungsseite einbetten, iframe, Website, Homepage, Workflow bei Terminbuchung, Termin gebucht, Besucher als Kontakt, CRM, Webhook, Buchungen API, MCP, Buchungen auflisten, Buchung absagen, frame-ancestors
---

# Website, Kontakte und Workflows für Termine

Zeig deine Buchungsseite auf deiner eigenen Website, trag Besucher als Kontakte ein und lass Buchungen Workflows, Webhooks oder eigene Skripte starten. Alles davon ist aus, bis du es einrichtest. Die Grundlagen stehen unter [Terminbuchung](/appointments) und [Terminbuchung im Team](/team-appointments).

## Auf deiner Website {since=0.17.0}

Unter **Einstellungen → Arbeitsbereich → Terminbuchung → Auf deiner Website** legst du fest, welche Websites deine Buchungsseite in sich zeigen dürfen. Eine Teamseite hat in ihren Einstellungen eine eigene Liste.

1. Gib die Adresse der Website ein, zum Beispiel `https://www.example.com`, und wähle **Erlauben**.
2. Öffne **Code anzeigen** und wähle, worum es geht: **Die ganze Buchungsseite** oder eine einzelne Terminart.
3. **Code kopieren** und in den HTML-Code deiner Website einfügen.

```html
<iframe src="https://flowplan.example.com/book/anna/introduction?embed=type" title="Kennenlernen" width="100%" height="720" style="border:0" loading="lazy" referrerpolicy="strict-origin"></iframe>
```

So sieht der Code im Prinzip aus; kopiere deinen immer aus dem Dialog.

| Option | Was sie macht |
| --- | --- |
| **Farben** | **Wie das Gerät**, **Hell** oder **Dunkel**. |
| **Ohne eigenen Hintergrund** | Der Hintergrund deiner Website scheint durch. Wähle dazu helle oder dunkle Farben passend zu ihr. |
| **Höhe** | Die Höhe des Rahmens in Pixeln. Was nicht hineinpasst, lässt sich darin scrollen. |

**Welche Adressen gehen:** nur die Website selbst, mit `https://` und ohne Pfad. Mit und ohne `www` sind zwei Websites, trag beide ein, wenn du beide nutzt. `http://` geht nur für `localhost`, zum Ausprobieren. Höchstens 20 Websites passen auf die Liste.

Ohne Eintrag kann keine Website die Seite zeigen. Entfernst du eine, bleibt der Rahmen dort ab dem nächsten Besuch leer. Der Rahmen enthält kein Skript, setzt keine Cookies und verfolgt niemanden. Die Liste ist nicht geheim: Der Browser braucht sie, deshalb kann jeder, der die Seite öffnet, die erlaubten Websites in den technischen Angaben der Antwort finden.

**Was sich nicht einbetten lässt:** [Einmal-Links](/appointments#einmal-links) und die Links aus den E-Mails zum Bestätigen, Verschieben oder Absagen. Sie gehören einer Person und öffnen sich immer in einem eigenen Tab. Hast du für nach der Buchung **Eigene Seite** gewählt, öffnet sie sich im ganzen Fenster statt im Rahmen.

Steht ein eigener Proxy vor Flowplan, darf er für `/book` keinen Header `X-Frame-Options` oder `frame-ancestors` ergänzen.

## Besucher als Kontakte {since=0.17.0}

Flowplan kann, wer bucht, als Eintrag in eine Datenbank aufnehmen, zum Beispiel in die Kontakte deines [CRM](/crm). Die Datenbank wählst du in der Terminart unter **Buchen → Besucher eintragen in**. Voreingestellt ist **Nicht eintragen**.

Zur Wahl stehen Datenbanken mit einer E-Mail-Eigenschaft, in die du schreiben darfst. Verschlüsselte und gesperrte Datenbanken gehören nicht dazu; passt keine, fehlt die Einstellung.

**Was eingetragen wird:** Name, E-Mail-Adresse und Telefonnummer, soweit die Datenbank Eigenschaften dafür hat. Die Antworten auf deine Fragen werden nicht übernommen.

**Niemand steht doppelt da:** Flowplan sucht zuerst nach der E-Mail-Adresse. Gibt es sie schon, werden nur leere Felder ergänzt; was du eingetragen hast, bleibt. Hast du **Erst nach einem Klick in der E-Mail fest** ausgeschaltet, ist die Adresse ungeprüft. Dann kommen nur neue Besucher dazu, und vorhandene Einträge ändern sich gar nicht.

**Wessen Rechte zählen:** die des Mitglieds, das den Termin hat, und zwar in dem Moment, in dem er fest wird. Wer dann nicht in die Datenbank schreiben darf, trägt niemanden ein. Bei mehreren Mitgliedern zählt das erste, das schreiben darf.

Der Besucher sieht keinen Unterschied, ob er schon da war oder nicht. Auf der Seite steht nur vorher, dass Name, E-Mail-Adresse und Telefonnummer als Kontakt gespeichert werden. Ein Kontakt **bleibt**, wenn die Angaben der Buchung nach 30 Tagen gelöscht werden; bittet dich jemand, seine Daten zu löschen, lösch auch den Eintrag.

## Workflows starten {since=0.17.0}

Drei [Auslöser](/workflow-nodes#ausloeser) starten einen [Workflow](/workflows):

| Auslöser | Wann |
| --- | --- |
| **Termin gebucht** | Der Termin ist fest, nicht schon, wenn er nur reserviert ist. |
| **Buchung verschoben** | Er bekommt eine andere Zeit, durch den Besucher oder durch euch. |
| **Buchung abgesagt** | Er fällt aus, durch den Besucher oder durch euch. |

Im Auslöser wählst du **Meine Buchungsseite** oder eine Teamseite und auf Wunsch nur bestimmte Terminarten. Spätere Knoten bekommen Zeit, Terminart, Besucher und die Antwort auf jede deiner Fragen als Platzhalter, bei einem verschobenen auch die bisherige Zeit, und den Grund, wenn einer angegeben wurde.

**Wer darf:** Ein Workflow läuft für die Person, die ihn aktiviert hat. Mit **Meine Buchungsseite** sieht er nur deren Buchungen, nie die anderer Mitglieder. Bei einer Teamseite muss die Person sie verwalten, und Flowplan prüft das bei jeder Buchung neu. Solche Workflows bekommen auch die Antworten des Besuchers; die Buchungsseite sagt ihm das.

Übergibt ein Team einen Termin an ein anderes Mitglied, startet kein Workflow: Für den Besucher ändert sich nichts. Spätere Workflows nennen das neue Mitglied.

Die Läufe eines Workflows zeigen die Werte, mit denen sie gearbeitet haben, nur der Person, für die er läuft. Läufe werden von selbst gelöscht, voreingestellt nach 30 Tagen. Was ein Workflow woanders hinschreibt, etwa in einen Eintrag oder eine Nachricht, bleibt dort.

## Webhooks {since=0.17.0}

Ein [Webhook](/api-and-webhooks#webhooks) kann `booking.created`, `booking.moved` und `booking.cancelled` melden. Er bekommt nur, was die Person sehen darf, die ihn angelegt hat:

| Wessen Buchung | Was der Webhook bekommt |
| --- | --- |
| Die eigene, auch auf einer Teamseite | Zeit, Terminart, Name, E-Mail-Adresse, Zeitzone, Telefonnummer, Antworten, Grund |
| Die anderer auf einer Teamseite, die sie verwaltet | Zeit, Terminart, Mitglieder und den Namen des Besuchers |
| Alle übrigen | Nichts |

Deshalb kann diese Ereignisse nur einschalten, wer den Webhook angelegt hat. Solange sie an sind, kann ihn kein anderer Eigentümer ändern, wohl aber die Ereignisse ausschalten oder den Webhook löschen. Ein Webhook für eine einzelne Datenbank bekommt keine Buchungen. [Chat-Nachrichten](/chat-notifications) nennen nur Terminart, Name des Besuchers und Zeit, weil viele sie lesen.

## API und MCP {since=0.17.0}

Alles geht mit deinen eigenen Rechten, wie in der Oberfläche. Lesen braucht ein Token mit Leserecht, Ändern eines mit Schreibrecht ([API](/api-and-webhooks)).

| Wofür | Über die API |
| --- | --- |
| Deine Seite, Terminarten, Zahlen | `GET /api/scheduling/appointments?workspace=…`, für eine Teamseite, die du verwaltest, `?team=…` |
| Buchungen eines Zeitraums | `GET /api/scheduling/bookings?workspace=…&from=…&to=…`, Zeiten in Millisekunden |
| Eine Buchung absagen | `appointments.cancel` mit `bookingId`; der Besucher bekommt eine E-Mail |
| Deine Seite einrichten | `appointments.page` (mit `websites`), `appointments.create`, `appointments.update`, `appointments.delete` |
| Einmal-Links | `appointments.link` liefert die Adresse in der Antwort, `appointments.linkDelete` zieht ihn zurück |
| Kalender | `appointments.calendars`, `appointments.calendarAnswer`; Konten verbindest du nur im Browser |
| Wer nicht erschienen ist | `appointments.noShow` |
| Teamseiten | `appointments.team`, `appointments.teamDelete`, `appointments.teamMember`, `appointments.teamAnswer` |
| Eine Buchung übergeben | `appointments.host` |

Für eine Terminart im Team nimmt `appointments.create` `teamId`, `together` und `hosts`. Eine Buchung verschiebst du wie ein Meeting. Buchen kann nur, wer auf der Seite selbst ist.

Über [MCP](/mcp) listet ein KI-Assistent mit `list_appointment_types` und `list_bookings` Terminarten und Buchungen auf und sagt mit `cancel_booking` eine ab.
