---
keywords: Funktionen, Module, ausschalten, abschalten, Instanz, Workflows, KI, Lernkarten, Formulare, Hintergrundjobs, Admin, Kommentare ausschalten, Kommentare deaktivieren, Kommentarfunktion abschalten, keine Kommentare
---

# Funktionen dieser Instanz

Unter **Einstellungen → Instanz → Name & Version → Funktionen → Funktionen dieser Instanz** schaltest du Funktionen für die ganze Instanz aus – dieselbe Liste wie bei [Funktionen ein- und ausblenden](/settings#funktionen-ein-und-ausblenden). Anders als dort ist die Funktion dann nicht nur ausgeblendet, sondern aus: Vor dem Ausschalten fragt Flowplan nach.

## Ausschalten und wieder einschalten {since=0.11.0}

- **Für alle ausgeblendet**, egal was jemand selbst gewählt hat. In den eigenen Einstellungen steht der Schalter auf aus, ist gesperrt und trägt den Hinweis **Von der Administration ausgeschaltet**; bei **Funktionen für neue Konten** ebenso.
- **Der Server lehnt sie ab:** Neue Seiten dieser Art, ihre Befehle, die zugehörigen API-Routen und MCP-Werkzeuge antworten mit 403 und „… auf dieser Instanz ausgeschaltet“. MCP-Clients bekommen die Werkzeuge der Funktion gar nicht erst angezeigt.
- **Keine Hintergrundarbeit:** Was für die Funktion im Hintergrund läuft, pausiert – jede Runde prüft die Einstellung neu, im Cluster-Betrieb auf jeder Instanz.
- **Vorhandenes bleibt unverändert:** Seiten dieser Art stehen weiter in der Seitenleiste, in der Suche und im Papierkorb und öffnen sich nur zum Lesen, mit dem Hinweis **Auf dieser Instanz ausgeschaltet**. Umbenennen, Verschieben, Löschen, Wiederherstellen, Exporte und Sicherungen funktionieren wie immer.
- **Öffentliche Links** zu solchen Seiten zeigen „nicht verfügbar“.

Schaltest du die Funktion wieder ein, ist alles wie vorher: Es wurde nichts gelöscht oder umgebaut. Jede Änderung steht im [Aktivitätsprotokoll](/administration#aktivitaetsprotokoll) (`admin.modulesOff`, etwa „off: workflows“).

| Funktion | Ausgeschaltet |
| --- | --- |
| Lernkarten | Keine Lernkarten-Befehle und kein Lernen (auch nicht über geteilte Links); vorhandene Ansichten **Lernen** zeigen einen Hinweis, Karten und Lernstand bleiben. Die tägliche Lernerinnerung pausiert. |
| Whiteboards, Notizbücher, Dashboards | Keine neuen Seiten dieser Art, vorhandene nur zum Lesen; Whiteboard-Vorlagen, Racks und Moderation sowie die Live-Bearbeitung über Links sind gesperrt. |
| Journal | Keine neuen Journale und keine Journal-Befehle; Journal und Tagesseiten nur zum Lesen. |
| Workflows | Keine neuen Workflows und keine Läufe. Die Warteschlange und die Zeitpläne laufen nicht, Ereignisse werden nicht aufgezeichnet (es staut sich nichts für später) und Webhooks antworten mit 403. Was schon in der Warteschlange stand, läuft nach dem Einschalten weiter; von einem verpassten Zeitplan läuft dann höchstens der letzte Termin, wie nach einem Neustart. |
| draw.io | Der draw.io-Editor öffnet sich nicht mehr; vorhandene Diagramme bleiben als Bild in den Seiten. |
| KI | Wie der Hauptschalter unter **Einstellungen → Instanz → KI**: keine KI-Funktion, auch nicht auf dem Gerät. KI-Eigenschaften, die Warteschlange und der semantische Index pausieren und werden nach dem Einschalten abgearbeitet. |
| Weitere Ansichten | Keine neuen Ansichten dieser Arten; vorhandene bleiben, wie sie sind. |
| Formulare | Alle Formulare sind geschlossen – auch öffentliche – mit dem Hinweis, dass Formulare auf dieser Instanz ausgeschaltet sind; die Ansicht **Formular** zeigt einen Hinweis, Antworten bleiben. |
| Besprechungen | Nichts wird aufgenommen, transkribiert oder zusammengefasst, Erinnerungen an Besprechungen pausieren. Aufbewahrtes Audio lässt sich weiter löschen und wird nach Ablauf der Aufbewahrung weiter entfernt. |
| PDF-Anmerkungen | Keine neuen Anmerkungen in PDFs; vorhandene bleiben sichtbar und werden mit exportiert. {since=0.13.0} |
| Kalender-Abgleich | Keine Kalender-Abos, kein CalDAV und kein Kalender-Sync; Abo-Links und CalDAV antworten mit „nicht gefunden“, der Abgleich pausiert. Geht mit **Weitere Ansichten** aus. {since=0.13.0} |
| Zeiterfassung | Keine Zeiteinträge und keine Auswertungen; vorhandene Zeiten bleiben in den Einträgen. {since=0.13.0} |
| Veröffentlichen & öffentliche Links | Nichts Neues wird veröffentlicht oder per Link geteilt; veröffentlichte Seiten, geschützte Links und öffentliche Formulare sind nicht erreichbar, bis du es wieder einschaltest. Interne Formulare bleiben. {since=0.13.0} |
| Marketplace & Erweiterungen | Kein Marketplace und keine neuen Block-Erweiterungen; vorhandene Erweiterungen werden nicht geladen. {since=0.13.0} |
| Chat | Keine Nachrichten, Kanäle und Direktnachrichten mehr, auch nicht über die API und MCP; Vorhandenes bleibt lesbar. {since=0.14.0} |
| Anrufe | Niemand startet einen Anruf oder tritt einem bei – der Server lehnt jeden Beitritt ab. Gastlinks gehen mit aus. {since=0.14.0} |
| Meetings planen | Es werden keine Meetings geplant oder geändert, auch nicht über die API und MCP; die Antwortlinks in Einladungen gelten nicht mehr. Gastlinks gehen mit aus. {since=0.14.0} |
| Gastlinks | Keine Gastlinks; vorhandene führen nicht mehr in einen Anruf. {since=0.14.0} |
| Terminbuchung | Alle Buchungsseiten antworten wie eine unbekannte Adresse, neue Termine sind nicht möglich; gebuchte bleiben als Meeting. {since=0.17.0} |
| E-Mail | Der Mail-Client ist aus wie mit seinem eigenen Schalter unter **Mail**: kein Tab **Mail**, der Server antwortet mit „nicht gefunden“ ([Mail-Client](/mail-client)). Die Mails bleiben beim Mailanbieter, die Tresore bleiben gespeichert. {since=0.16.0} |

Die Karten gibt es für die Instanz wie in den eigenen Einstellungen ([Bausteine als Karten](/settings#bausteine-als-karten)); gibt es auf der Instanz schon etwas davon, nennt die Nachfrage die Zahl. {since=0.13.0}

## Chat in neuen Arbeitsbereichen {since=0.14.0}

Chat, Anrufe, Meetings planen und Gastlinks sind in jedem Arbeitsbereich aus, bis dessen Eigentümer sie einschalten ([Funktionen des Arbeitsbereichs](/workspace-appearance#funktionen-des-arbeitsbereichs)), die Terminbuchung ebenso {since=0.17.0}. Für den Chat gibt es unter der Liste zwei Abkürzungen:

- **Chat in neuen Arbeitsbereichen:** Neue Arbeitsbereiche haben den Chat gleich eingeschaltet.
- **Chat überall einschalten → Jetzt einschalten** schaltet ihn in allen bestehenden Arbeitsbereichen ein. Die Eigentümer können ihn danach wieder ausschalten.

Für Anrufe mit mehr als zwölf Personen, Aufzeichnungen und Webinare braucht die Instanz einen [Medienserver](/media-server); STUN und TURN für Anrufe hinter strengen Firewalls stehen dort unter [Für Admins: STUN und TURN](/media-server#fuer-admins-stun-und-turn).

## Mit dem Assistenten {since=0.13.0}

**Assistent öffnen …** über der Liste fragt, wofür die Instanz da ist, wer sich registrieren kann und wie viele sie nutzen, und schlägt eine Auswahl vor – mit **Für alle abschalten** gilt sie hier, mit **Nur für neue Konten ausblenden** bei den Funktionen für neue Konten. Dazu kommen Schutz-Einstellungen zum Anhaken; geändert wird erst mit **Übernehmen** ([Funktionen auswählen](/feature-assistant#fuer-die-ganze-instanz)).

## Kommentare ausschalten {since=0.12.4}

In derselben Liste steht **Kommentare**. Anders als bei den übrigen Funktionen bleibt Vorhandenes dann nicht zum Lesen sichtbar, sondern verschwindet für alle aus dem Blick:

- Niemand sieht die Leiste **Textkommentare (n)** unter Dokumenten, das Sprechblasen-Symbol mit den Kommentaren der Seite, markierte Textstellen, Kommentare am Rand, den Abschnitt **Kommentare** in Einträgen und Kommentare auf Whiteboards; **Kommentieren** fehlt in allen Menüs und in der Werkzeugleiste.
- **Der Server nimmt nichts Neues an:** Neue Kommentare, Antworten, Bearbeitungen, Reaktionen und **Erledigen** antworten mit 403 und „Kommentare sind auf dieser Instanz ausgeschaltet.“ – auch über die API. Antworten aus Slack und Kommentare aus der Issue-Synchronisierung werden nicht übernommen, und die Suche findet keine Kommentare.
- **Freigabelinks:** **Lesen und kommentieren** wird nicht mehr angeboten. Bestehende Links dieser Art erlauben nur noch das Lesen, Gastkommentare sind ausgeblendet; Links zum Bearbeiten bleiben, nur ohne Kommentare.
- **Gespeichert bleibt alles:** Kommentare, Antworten, Reaktionen und Anhänge erscheinen wieder, sobald du Kommentare einschaltest; bestehende Links erlauben dann wieder das Kommentieren.

Einzelne Personen können Kommentare auch nur für sich ausblenden ([Kommentare ausblenden](/collaboration#kommentare-ausblenden)).
