---
keywords: Raum, Räume, Besprechungsraum, Meetingraum, Konferenzraum, Raum buchen, Raumbuchung, Ausstattung, belegt, frei, Einchecken, Check-in, Raum-Display, Türschild
---

# Räume buchen

Besprechungsräume gehören zur Instanz: Die Administration legt sie an, Mitglieder buchen sie für Meetings und Kalendereinträge, und jeder Raum ist zur selben Zeit nur einmal vergeben.

## Räume anlegen {since=0.16.0}

Admins legen Räume unter **Einstellungen → Instanz → Räume** an. Solange es keinen Raum gibt, sieht niemand etwas davon.

| Feld | Was es bewirkt |
| --- | --- |
| **Name**, **Plätze**, **Gebäude**, **Stockwerk**, **Ausstattung** | Woran Mitglieder den passenden Raum erkennen. Unter **Weiteres** trägst du eigene Ausstattung ein, mit Komma getrennt. |
| **Zeitzone** | Wo der Raum ist. Danach richtet sich sein Tag am Raum-Display. |
| **Alle Arbeitsbereiche dürfen buchen** | Ausgeschaltet wählst du die Arbeitsbereiche, die den Raum sehen und buchen. |
| **Einchecken nötig** | Checkt in der eingestellten Zeit niemand ein (Standard 10 Minuten), wird der Raum wieder frei ([unten](#einchecken)). |
| **Spontan am Display buchen** | Wie lange eine Buchung direkt am Raum-Display höchstens dauert, oder **Nicht erlaubt**. |
| **QR-Codes am Raum-Display** | Codes, die Gäste dort scannen, etwa für das WLAN (`WIFI:T:WPA;S:Name;P:Passwort;;`), je höchstens 213 Zeichen. Mitglieder sehen sie bei der Auswahl nicht. |

Mit den Pfeilen änderst du die Reihenfolge in der Auswahl. Löschst du einen Raum, bleiben die Termine ohne Raum bestehen; wer sie organisiert, bekommt eine Nachricht.

## Einen Raum buchen {since=0.16.0}

- **Für ein Meeting:** beim [Planen](/scheduled-meetings#ein-meeting-planen) im Schritt **Wann** oder später unter **Bearbeiten**. Der Raum steht dann auch in der Einladung und als Ort in der Kalenderdatei.
- **Für einen Kalendereintrag:** Öffne den Eintrag und wähle **Raum** unter seinem Datum. Dafür braucht die Datenbank eine [Kalenderansicht](/views#kalender) und der Eintrag eine Uhrzeit. Ganztägige Einträge bekommen keinen Raum.

Die Auswahl zeigt alle Räume mit **frei** oder **belegt** für genau diese Zeit und nennt die belegten Zeiten, aber nie, wer den Raum hat oder wofür. Bei einer Serie zählt jeder Termin: Ist der Raum nur manchmal belegt, buchst du ihn für die freien Termine.

**Räume** auf der Seite **Meetings** zeigt für einen Tag, wann welcher Raum belegt ist.

### Die Buchung folgt dem Termin

Wird ein Termin verschoben, gekürzt oder gelöscht, zieht die Buchung mit; ein Eintrag im Papierkorb gibt den Raum frei. Ist der Raum zur neuen Zeit schon belegt, sagt der Meeting-Dialog es dir, bevor er speichert. Ein Kalendereintrag, den du ziehst oder der aus einem verbundenen Kalender kommt, wird trotzdem verschoben. Er hat dann keinen Raum mehr, und wer ihn gebucht hat, bekommt eine Nachricht. Serien ohne Ende sind ein Jahr im Voraus gebucht und laufen von selbst weiter.

## Was im Raum zu sehen ist {since=0.16.0}

Ein Raum-Display ist ein Fernseher oder Tablet, das du unter [Displays](/displays#ein-display-koppeln) koppelst und dem Raum zuordnest. Dort steht zu einer Buchung nur **Belegt** und die Zeit. Titel und Name erscheinen erst, wenn du als Organisatorin oder Organisator **Titel und Organisator am Raum-Display zeigen** einschaltest. Termine in verschlüsselten Bereichen, hinter einer Journal-PIN oder dem Seitenschutz und Einträge, die nur bestimmte Personen sehen, bleiben immer privat.

### Notizen live im Raum {since=0.16.0}

Schaltest du beim Raum **Notizen im Raum zeigen** ein, stehen Agenda, Notizen, Aufgaben, Entscheidungen und Zusammenfassung während des Termins auf dem Raum-Display. Was ihr am Laptop oder Handy schreibt, erscheint dort nach wenigen Sekunden. Einschalten kann das nur, wer den Termin organisiert; am Anfang ist es aus.

Die Notizen kommen von der Protokollseite des Meetings und aus dem [Besprechungsblock](/meetings) dort oder im Kalendereintrag. Das **Transkript** erscheint nie im Raum, ebenso wenig die Liste der Eingeladenen.

Läuft eine Aufnahme, steht auf dem Raum-Display **Dieses Meeting wird transkribiert**, auch wenn die Notizen nicht gezeigt werden.

## Einchecken {since=0.16.0}

Verlangt ein Raum das Einchecken, tippt jemand ab 10 Minuten vor Beginn am Raum-Display auf **Einchecken** – oder im Meeting oder Kalendereintrag in Flowplan, wenn der Raum kein Display hat. Kommt niemand, wird der Raum frei. Der Termin selbst bleibt, und wer ihn organisiert, bekommt eine Nachricht.
