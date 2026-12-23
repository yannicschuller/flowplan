---
keywords: Display, Fernseher, TV, Apple TV, eigener Fernseher, zu Hause, Raumdisplay, Türschild, Signage, Koppeln, Code, QR-Code, Playlist, Zeitplan
---

# Displays: Fernseher und Tablets

Zeig Dashboards, Ankündigungen und Willkommensseiten auf den Bildschirmen im Büro oder auf dem [Fernseher zu Hause](#eigene-displays), ohne dass sich dort jemand anmeldet.

## Was ein Display ist {since=0.16.0}

Ein Display ist ein **Gerät, keine Person**. Es hat einen eigenen Zugang, der nur die Displays-Schnittstelle erreicht: keine Suche, keine Einstellungen, kein Postfach, keine Verwaltung. Es zeigt genau das, was ihm zugewiesen ist.

Displays sind ausgeschaltet, bis eine Administratorin oder ein Administrator unter **Einstellungen → Instanz → Displays** die Option **Displays erlauben** einschaltet. Ausgeschaltet lässt sich nichts koppeln, und gekoppelte Displays bekommen keine Inhalte mehr; ihre Einträge bleiben erhalten.

## Eigene Displays {since=0.16.0}

Jedes Mitglied koppelt eigene Displays unter **Einstellungen → Offline & Geräte → Displays**, etwa den Fernseher oder das Apple TV zu Hause. Du gibst dort den Code ein, den der Bildschirm zeigt, oder scannst seinen QR-Code, und wählst Arbeitsbereich und Name. Danach legst du [Inhalte](#inhalte-und-leserechte) und [Zeiten](#zeiten) fest und schickst [Nachrichten](#nachricht-identifizieren-entfernen) wie auf jedem anderen Display.

- Du siehst und änderst nur Displays, die du selbst gekoppelt hast, höchstens zehn. Gäste können keine koppeln.
- Verlässt du den Arbeitsbereich oder wird dein Konto deaktiviert, zeigt das Display deine Inhalte und Nachrichten nicht mehr. Entfernen kannst du es trotzdem.
- Auf deinen Displays kannst du sofort [Dokumente und Whiteboards präsentieren](/reading-and-presenting#auf-bildschirm-zeigen) und [Anrufe dorthin senden](#einen-anruf-an-ein-display-senden), in dem Arbeitsbereich, in dem du sie gekoppelt hast. Andere können das nicht.
- Displays für Räume und Türen, die Raumübersicht und die Freigabe zum Präsentieren für alle bleiben der Administration vorbehalten.

**Für Admins:** Die Liste unter **Einstellungen → Instanz → Displays** enthält auch die Displays der Mitglieder und nennt, wer sie gekoppelt hat; du kannst jedes entfernen. Mit **Mitglieder dürfen eigene Displays koppeln** (Standard: an) schaltest du das Koppeln für Mitglieder aus. Was sie schon gekoppelt haben, läuft weiter, lässt sich aber nur noch entfernen. Koppelst du den Eintrag eines Mitglieds neu, gehört er danach dir.

## Ein Display koppeln {since=0.16.0}

So koppelst du als Admin die Bildschirme im Büro:

1. Öffne Flowplan auf dem Bildschirm, zum Beispiel [im Browser](#im-browser). Er zeigt einen Code aus acht Zeichen und einen QR-Code, zehn Minuten lang gültig.
2. Gib den Code unter **Einstellungen → Instanz → Displays** ein oder scanne den QR-Code mit dem Handy. Er führt Admins hierher und alle anderen zu ihren [eigenen Displays](#eigene-displays).
3. Prüfe das angezeigte Gerät. **Koppel es nur, wenn du genau diesen Code auf dem Bildschirm vor dir siehst**; sonst **Ablehnen**.
4. Wähle Arbeitsbereich, Name und Art (**Anzeige im Büro**, **Im Besprechungsraum**, **An der Tür**), bei Bedarf den [Raum](/rooms), dessen Buchungen es zeigt. War das Gerät schon einmal gekoppelt, ist sein bisheriger Eintrag vorausgewählt. Danach öffnet sich das Display, und du legst die Inhalte fest.

Du koppelst nur in Arbeitsbereiche, in denen du selbst Mitglied bist. Ein Display, das sich abgemeldet hat, bleibt in der Liste; beim nächsten Koppeln übernimmst du unter **Eintrag** seine Playlist und seinen Zeitplan.

## Im Browser {since=0.16.0}

Jedes Gerät mit einem aktuellen Browser kann ein Display sein: ein Fernseher, ein Fire TV, ein Raspberry Pi oder ein Tablet neben der Tür.

1. Öffne auf dem Gerät `https://<deine-instanz>/display`. Eine Anmeldung ist nicht nötig.
2. Kopple es mit dem angezeigten Code, wie oben beschrieben.
3. Leg fest, was es zeigt. Änderungen erscheinen sofort.

Das Gerät bleibt gekoppelt, auch nach einem Neustart. Für den Dauerbetrieb richtest du den Browser so ein, dass er die Adresse beim Einschalten im Vollbild öffnet (Kioskmodus). Sonst hilft die Schaltfläche **Vollbild** neben dem Code.

- **Bedienung:** Pfeiltasten und Enter der Fernbedienung oder Touch. Bei einem Display mit Raum zeigt eine Berührung den Raum für eine Minute.
- **Browser:** Chrome ab 68, Safari ab 12, Firefox ab 78. Bei Fernsehern sind das LG ab webOS 5 und Samsung ab Tizen 5.5, beide von 2020. Ist dein Fernseher älter, schließ ein kleines Gerät an.
- **HTTPS:** Nur über HTTPS kann die Seite das Gerät wach halten und auch dann starten, wenn der Server gerade nicht erreichbar ist.
- **Ohne Verbindung** laufen die zuletzt geladenen Inhalte weiter. Nach 2 Minuten erscheint ein Hinweis, nach 15 Minuten gelten Buchungen nicht mehr als aktuell. Antwortet der Server wieder, geht es von selbst weiter.
- **Dauerbetrieb:** Gegen Einbrennen verschiebt sich das Bild alle 3 Minuten leicht. Läuft die Seite länger als 20 Stunden, lädt sie sich nachts zwischen 2 und 5 Uhr neu.

## Inhalte und Leserechte {since=0.16.0}

Unter **Bearbeiten → Inhalte** stellst du die Playlist zusammen: Dashboards, Ankündigungen (eine Datenbankansicht), Kalender, Boards, Dokumente, Whiteboards als Bild, die Raumübersicht, eine Willkommensseite mit Gästen und einem Bild aus der Mediathek, und QR-Codes. Jeder Inhalt kann eine eigene Dauer haben, sonst gilt der **Wechsel**.

- Du gibst Inhalte **mit deinen Leserechten** frei. Eigenschaften, die nur bestimmte Personen lesen dürfen, und private Einträge erscheinen nie, auch wenn du sie selbst siehst. Verlierst du den Zugriff, verlässt du den Arbeitsbereich oder wird dein Konto deaktiviert, verschwindet der Inhalt vom Display. Die Liste nennt, mit wessen Rechten ein Display zeigt.
- **Mit meinen Rechten zeigen** übernimmt einen Inhalt, den jemand anderes zugewiesen hat.
- Seiten aus Ende-zu-Ende-verschlüsselten Bereichen, hinter einer Journal-PIN oder mit Seitenschutz lassen sich nicht zeigen, auch nicht nachträglich.
- Titel von Seiten, die du nicht lesen darfst, siehst du auch in der Verwaltung nicht.

## Auf einem Display präsentieren {since=0.16.0}

Dokumente und Whiteboards lassen sich [auf einem Display zeigen](/reading-and-presenting#auf-bildschirm-zeigen), gesteuert vom Laptop oder Handy. Auf deinen [eigenen Displays](#eigene-displays) geht das ohne weitere Einstellung. Damit alle Mitglieder ein Display nutzen können, schaltest du es als Admin unter **Bearbeiten → Allgemein** mit **Zum Präsentieren freigeben** ein. Ausgeschaltet ist es, bis du das tust.

Dann dürfen dort alle Mitglieder des Arbeitsbereichs präsentieren, Gäste nicht. Gezeigt wird **mit den Leserechten der präsentierenden Person**, nie mit deinen. Eine laufende Präsentation liegt über der Playlist, der Raumansicht und auch über einem schwarzen Bildschirm; nur eine dringende Nachricht und ein Anruf, dem der Raum beigetreten ist, gehen vor. Startet währenddessen der Anruf, steht **Am Meeting teilnehmen** in der Ecke. Schaltest du die Freigabe aus oder entfernst das Display, endet sie sofort. Der Beginn jeder Präsentation steht im [Aktivitätsprotokoll](/administration).

## Zeiten {since=0.16.0}

Unter **Zeiten** legst du je Wochentag fest, wann das Display **an** ist; außerhalb wird der Bildschirm schwarz. Den Fernseher selbst schaltet Flowplan nicht aus. Ein Zeitfenster wie 22:00–06:00 läuft in den nächsten Tag.

**Playlists nach Tageszeit** zeigen zu bestimmten Zeiten andere Inhalte, etwa morgens Ankündigungen und sonst ein Dashboard. Es gilt die erste passende Playlist mit Inhalten. Alle Zeiten gelten in der Zeitzone des Displays (**Allgemein**).

## Im Meeting: Anruf und Laptop-Bildschirm {since=0.16.0}

Beides braucht einen [Medienserver](/media-server) und ein Display der Art **Im Besprechungsraum** mit zugeordnetem [Raum](/rooms).

**Anruf:** Läuft im Raum eine Buchung mit einem Flowplan-Meeting, tritt der Raum dessen Anruf am Display bei. Er erscheint für alle als eigener Teilnehmer mit dem Namen des Raums und der Kennzeichnung **Raum**.

- Der Raum spricht, zeigt seine Kamera und hört zu. Moderieren, schreiben, anklingeln oder aufzeichnen kann er nicht.
- Wer moderiert, schaltet ihn stumm oder entfernt ihn. Mikrofon und Kamera sind nach dem Beitritt aus, einschalten lassen sie sich nur im Raum. Ein Display an der Tür bietet den Beitritt nicht an.
- Eine Aufzeichnung beginnt erst, wenn auch am Display zugestimmt wurde.
- Der Raum verlässt den Anruf mit dem Ende der Buchung. Dauert das Meeting länger, bleibt er bis zu zehn Minuten, solange niemand den Raum als Nächstes hat.
- Anrufen in Ende-zu-Ende-verschlüsselten Bereichen treten Räume nicht bei.

**Laptop-Bildschirm:** Schalte unter **Bearbeiten → Allgemein** die Option **Laptops dürfen auf dieses Display teilen** ein (Standard: aus). Das Display zeigt dann einen Code:

1. Öffne auf dem Laptop die Adresse vom Display (`…/share-screen`) und gib den Code ein. Ein Konto ist nicht nötig.
2. Gib deinen Namen an und wähle **Bildschirm auswählen**. Lass die Seite offen, solange du teilst.

Das Display nennt, wer teilt, und beendet es mit der Fernbedienung. Ist der Raum in einem Anruf, sehen auch alle dort den Bildschirm. Übertragen wird nur das Bild, kein Ton. Der Code gilt einmal und höchstens 15 Minuten, und nur, solange das Display an ist.

## Einen Anruf an ein Display senden {since=0.16.0}

Läuft ein Meeting schon und du brauchst einen Raum dazu, hol ihn direkt aus dem Anruf: **Mehr → An Display senden**. Zur Wahl stehen

- **freie Räume** mit einem Display, das gerade an ist und das du buchen darfst. Ein Klick bucht den Raum bis zum Ende des Meetings, höchstens bis zur nächsten Buchung, und der Raum tritt von selbst bei. Hat das Meeting kein geplantes Ende, hältst du den Raum eine Stunde; solange der Anruf läuft und niemand anderes ihn gebucht hat, verlängert sich das.
- **deine eigenen Displays**, etwa der Fernseher zu Hause. Sie schauen und hören nur zu, ohne Mikrofon und Kamera.

Niemand hört aus der Ferne in einen Raum hinein: Mikrofon und Kamera bleiben aus, bis sie jemand am Display einschaltet; vorher nimmt der Server nichts aus dem Raum an. Das Display zeigt, wer den Anruf gesendet hat, und beendet ihn mit **Hier beenden**. Du und alle, die moderieren, nehmen es über **An Display senden** oder die Personenliste wieder heraus. Der Raum ist danach sofort frei.

- Nimmt im selben Moment jemand anderes den Raum, bekommt ihn einer von beiden; der andere sieht, dass er vergeben ist.
- Kommt das Display nicht innerhalb von drei Minuten dazu, wird der Raum wieder frei.
- Gäste können nicht senden. Anrufe in Ende-zu-Ende-verschlüsselten Bereichen und Anrufe ohne [Medienserver](/media-server) lassen sich nicht senden.
- Eine laufende Aufzeichnung braucht zuerst die Zustimmung im Raum.

**Für Admins:** Unter **Bearbeiten → Allgemein** schaltest du für ein Raum-Display **Anrufe dürfen an dieses Display gesendet werden** aus (Standard: an).

## Nachricht, Identifizieren, Entfernen {since=0.16.0}

Unter **Aktionen**:

- **Nachricht:** ein Hinweis oder eine dringende Meldung für 10 Minuten bis 24 Stunden. *Dringend* liegt über allem.
- **Identifizieren** zeigt zehn Sekunden lang den Namen des Displays, **Neu laden** verwirft alles Zwischengespeicherte.
- **Entfernen** beendet den Zugang sofort, etwa wenn ein Gerät verloren geht.

Ein Display ohne Kontakt seit drei Minuten steht als **Offline** in der Liste; nach 90 Tagen ohne Kontakt endet sein Zugang. Koppeln, Zuweisen und Entfernen stehen im [Aktivitätsprotokoll](/administration) und unter den [Sicherheitsereignissen](/security-monitoring).

## Für Entwickler {since=0.16.0}

Die Schnittstelle der Displays (`/api/display/…`) steht in der [API-Beschreibung](/openapi); API-Tokens von Personen erreichen sie nicht.
