---
keywords: Chat, Kanal, Kanäle, Kanaleinstellungen, Kanal-Admin, Ankündigungskanal, langsamer Modus, Threads erzwingen, Export, Direktnachricht, DM, Thread, Erwähnung, @channel, Reaktion, Emoji, angeheftet, später senden, erinnern, Lesebestätigung, Datei hochladen, Anwesenheit, online, abwesend, Status, nicht stören, Ruhezeit, Anruf, Sprachraum, Sprachkanal, Video-Clip, Clip, Videonachricht, Aufbewahrung, schreibt, tippt, Teams, Slack, Slack-Import, Slack-Export, Nachricht, Nachrichten, Messenger, Mattermost, Rocket.Chat, eingehender Webhook, Slack-Webhook, Alertmanager, Uptime Kuma
---

# Chat

Kanäle in Bereichen, Direktnachrichten und Threads – mit den Rechten des Bereichs, ohne eigenes Berechtigungsmodell.

{{screenshot:chat-general-desktop}}

## Chat einschalten {since=0.14.0}

Der Chat ist ein optionaler Baustein und in jedem Arbeitsbereich zunächst aus. Eigentümer schalten ihn unter **Einstellungen → Arbeitsbereich → Funktionen** ein. Danach erscheint in der Seitenleiste **Chat** – mit [Tabs](/pages-and-spaces#tabs-in-der-seitenleiste) als Tab mit Filter und **Ungelesene zuerst** {since=0.14.3}.

- Den Chat sehen nur Mitglieder des Arbeitsbereichs. Gäste, Personen mit einem Freigabelink und Seitengäste haben keinen Chat.
- Administratoren legen unter **Einstellungen → Instanz → Funktionen** fest, ob neue Arbeitsbereiche den Chat gleich eingeschaltet haben, und schalten ihn mit **Jetzt einschalten** in allen bestehenden Arbeitsbereichen ein. Eigentümer können ihn danach wieder ausschalten.

## Kanäle {since=0.14.0}

Jeder Bereich hat seinen Kanal **Allgemein**. Wer den Bereich bearbeiten darf, legt weitere Kanäle an: in der Seitenleiste über **+ → Neuer Kanal** oder auf der Übersicht **Chat**.

- **Öffentliche Kanäle** liest jede Person, die den Bereich lesen darf. Schreiben darf, wer kommentieren darf – in Flowplan sind das alle, die den Bereich lesen.
- **Private Kanäle** sehen nur ihre Mitglieder. Mitglieder fügen weitere Personen hinzu, die den Bereich lesen dürfen; wer den Bereich bearbeiten darf, entfernt Personen. Jede Person kann einen privaten Kanal verlassen.
- Das Zahnrad im Kopf des Kanals öffnet seine [Einstellungen](#kanaleinstellungen). Löschen – mit allen Nachrichten – darf, wer den Bereich verwaltet. **Allgemein** lässt sich weder umbenennen noch archivieren, privat machen, verlassen oder löschen.

Ein Kanal öffnet sich wie eine Seite: im Hauptbereich oder mit ⌘/Strg+Umschalt-Klick in der geteilten Ansicht, mit der mittleren Maustaste in einem neuen Tab.

## Kanaleinstellungen {since=0.14.0}

Das Zahnrad im Kopf einer Unterhaltung öffnet ihre Einstellungen in fünf Abschnitten; auf dem Telefon stehen sie als Reiter oben. Was du nicht ändern darfst, siehst du nur. Einzelne Einstellungen speichern sofort („Gespeichert“), Name, Thema und Beschreibung gemeinsam mit **Speichern**.

{{screenshot:chat-channel-settings-desktop}}

**Kanal-Admins** sind, wer den Bereich verwaltet, wer den Kanal angelegt hat, und wen ein Kanal-Admin unter **Mitglieder → Zum Admin machen** dazu macht. Sie legen die Rechte, die Sichtbarkeit und die Aufbewahrung fest und schreiben immer.

| Abschnitt | Was du dort einstellst |
|---|---|
| **Allgemein** | Name, Symbol (ein Emoji statt #), Thema und eine längere Beschreibung – wer den Bereich bearbeiten darf und Kanal-Admins. **Öffentlich** oder **Privat** (Kanal-Admins): Wird ein Kanal privat, werden alle Mitglied, die ihn schon geöffnet haben. Eine **verknüpfte Seite** erscheint als Lesezeichen im Kopf des Kanals – nur für alle, die die Seite lesen dürfen. Unten die Gefahrenzone mit **Archivieren** und **Löschen**. |
| **Mitglieder** | Wer im Kanal ist und wer Kanal-Admin ist. In privaten Kanälen Personen hinzufügen und entfernen. Einen öffentlichen Kanal **verlassen**: Er verschwindet aus deiner Seitenleiste und meldet nur noch persönliche Erwähnungen; auf der Übersicht **Chat** trittst du ihm wieder bei. |
| **Rechte** | Wer neue Beiträge schreibt: **Alle mit Zugriff**, **Nur Bearbeiter** oder **Nur Kanal-Admins** (ein Ankündigungskanal – die anderen lesen und reagieren). **Threads erzwingen**: Antworten nur in Threads, nie zusätzlich im Kanal; in Threads antworten dann alle, auch wenn neue Beiträge eingeschränkt sind. **Langsamer Modus**: höchstens eine Nachricht pro Person in 10 Sekunden bis einer Stunde. Wer **@channel** verwendet und wer **Anrufe startet** (alle, Bearbeiter oder niemand) – an einem laufenden Anruf nimmt trotzdem teil, wer den Kanal liest. **Sprachraum** macht den Kanal zum [Sprachraum](#sprachraeume). {since=0.14.0} |
| **Benachrichtigungen** | Deine Stufe (siehe [Benachrichtigungen](#benachrichtigungen)), **1 Stunde** oder **Bis morgen 8:00** stumm, **Anzeigen, wenn ich schreibe** und in Direktnachrichten die Lesebestätigungen. |
| **Verlauf** | Die [Aufbewahrung](#aufbewahrung) des Kanals und der **Export** des Verlaufs als Markdown oder JSON. |

Das Eingabefeld sagt, wenn du keine neuen Beiträge schreiben darfst oder der langsame Modus gilt. Dieselben Regeln gelten für die API, für MCP und für später gesendete Nachrichten.

## Direktnachrichten {since=0.14.0}

**+ → Neue Direktnachricht** öffnet eine Unterhaltung mit bis zu acht anderen Mitgliedern des Arbeitsbereichs. Mit denselben Personen landest du immer in derselben Unterhaltung. Direktnachrichten gehören zum Arbeitsbereich, in dem du sie öffnest.

## Schreiben {since=0.14.0}

Das Eingabefeld versteht Markdown wie der Editor: `**fett**`, `_kursiv_`, `` `Code` ``, Listen, Zitate, Codeblöcke und Links. **Enter** sendet, **Umschalt+Enter** beginnt eine neue Zeile, ⌘/Strg+B und ⌘/Strg+I formatieren die Auswahl.

- **@** öffnet die Liste der Personen der Unterhaltung; **@channel** erreicht alle, die den Kanal lesen.
- **#** verlinkt eine Seite oder einen Eintrag. Wer die Seite nicht lesen darf, sieht statt des Titels nur „Kein Zugriff“ – ein Link verrät nie den Titel einer Seite, die jemand nicht öffnen darf.
- Die Büroklammer hängt Dateien aus der Mediathek an. Die Datei wird nicht kopiert: Wer die Unterhaltung lesen darf, sieht sie darin.
- **Hochladen** im selben Fenster lädt Dateien von deinem Gerät direkt in die Unterhaltung. Sie gehören zur Unterhaltung: Bis du die Nachricht sendest, siehst nur du sie, danach alle, die die Unterhaltung lesen dürfen – sonst niemand. Löschst du die Nachricht, ist auch die Datei gelöscht. Hochgeladene Dateien zählen zum Speicher des Arbeitsbereichs und erscheinen in der [Mediathek](/media-library) mit dem Namen ihrer Unterhaltung; ein Klick führt zur Nachricht.
- Dateien und Bildschirmfotos kannst du auch in das Feld einfügen oder darauf ziehen, außer in verschlüsselten Bereichen. Angehängte Bilder zeigen vor dem Senden eine kleine Vorschau; ein Klick darauf öffnet sie groß. {since=0.17.0}
- Die Kamera **Clip aufnehmen** nimmt ein kurzes Video auf – deine Kamera, deinen Bildschirm oder beides – und hängt es an, siehe [Video-Clips](#video-clips). {since=0.14.0}
- Die Uhr neben **Senden** schickt die Nachricht später: Wähle einen Zeitpunkt bis zu einem Jahr voraus. Geplante Nachrichten stehen über dem Eingabefeld und lassen sich bis dahin zurücknehmen. Sie gehen in deinem Namen und nur, wenn du dann noch schreiben darfst.

Der Entwurf einer Unterhaltung bleibt im Tab erhalten, wenn du zwischendurch woanders hinwechselst. Text ohne Anhänge bleibt auch auf dem Gerät, wenn du die App schließt: bis du ihn sendest oder leerst, höchstens 30 Tage, je Thread getrennt und nur für dein Konto. Beim Abmelden wird er gelöscht, in verschlüsselten Bereichen nie gespeichert. {since=0.17.1}

## Lesen und ungelesen {since=0.14.0}

Ältere Nachrichten laden beim Hochscrollen nach. Beim Öffnen steht eine Linie **Neu** über der ersten ungelesenen Nachricht; gelesen ist, was du bis zum Ende gesehen hast. Neue Nachrichten, Änderungen und Reaktionen erscheinen sofort. Weiter oben führt **Zur neuesten Nachricht** zurück {since=0.18.0}.

Die Seitenleiste zeigt pro Unterhaltung eine Zahl für Erwähnungen (in Direktnachrichten und Kanälen auf **Alle Nachrichten** für jede neue Nachricht), einen Punkt für andere neue Nachrichten. Ist der Abschnitt **Chat** eingeklappt, steht die Summe an seinem Titel, bei Tabs am Tab **Chat** {since=0.14.3}.

Während jemand schreibt, steht unter der Unterhaltung (und im Thread) „Olga schreibt …“ – nur die Namen, nie Text; wer das nicht möchte, schaltet im Zahnrad einer Unterhaltung **Anzeigen, wenn ich schreibe** aus. {since=0.14.0}

## Nachrichten bearbeiten {since=0.14.0}

Über einer Nachricht erscheinen beim Darüberfahren oder mit der Tastatur (<kbd>↑</kbd>/<kbd>↓</kbd>, <kbd>Enter</kbd>) {since=0.18.0} ihre Werkzeuge: **Reagieren**, **Im Thread antworten** und **⋯**.

| Im Menü **⋯** | Was passiert |
|---|---|
| **Bearbeiten** | Eigene Nachrichten bleiben für immer bearbeitbar; sie zeigen dann „(bearbeitet)“. |
| **Als Aufgabe** | Ein Eintrag in deiner Erfassungsdatenbank mit dem Text und einem Link zurück zur Nachricht – ohne eine solche fragt Flowplan nach der Datenbank. |
| **Als Seite** | Ein Dokument im Bereich des Kanals mit dem Text und einem Link zurück. |
| **Später erinnern** | In einer Stunde, in drei Stunden, morgen oder nächsten Montag um 9 Uhr kommt eine Erinnerung in deinen Posteingang. |
| **Anheften** | Die Nachricht erscheint in der Liste der angehefteten Nachrichten (die Nadel im Kopf der Unterhaltung). |
| **Link kopieren** | Ein Link, der genau diese Nachricht öffnet. |
| **Löschen** | Eigene Nachrichten; wer den Bereich verwaltet, löscht auch die anderer. Der Platz bleibt als „Diese Nachricht wurde gelöscht“, der Thread bleibt. |

Was aus einer Nachricht entstanden ist, steht als Verweis unter ihr.

## Threads {since=0.14.0}

**Im Thread antworten** öffnet den Thread neben der Unterhaltung, auf dem Telefon an ihrer Stelle; <kbd>Esc</kbd> schließt ihn {since=0.18.0}. Antworten erscheinen nur dort, außer du setzt **Auch in den Kanal senden**. Wer in einem Thread geschrieben hat, wird über neue Antworten benachrichtigt.

## Benachrichtigungen {since=0.14.0}

Direktnachrichten und Erwähnungen melden sich; Kanäle sind standardmäßig still. Die Glocke im Kopf einer Unterhaltung stellt sie für dich ein:

- **Alle Nachrichten** – jede neue Nachricht meldet sich.
- **Nur Erwähnungen** – der Standard für Kanäle.
- **Stumm** – gar nichts, auch keine Erwähnungen.

In den [Kanaleinstellungen](#kanaleinstellungen) schaltest du eine Unterhaltung außerdem für eine Stunde oder bis morgen 8:00 stumm; danach gilt wieder deine Stufe.

Wie Benachrichtigungen dich erreichen (Posteingang, Push, E-Mail), stellst du wie gewohnt unter [Benachrichtigungen](/notifications) ein. Chatnachrichten kommen standardmäßig nur per Push, Erwähnungen auch in den Posteingang.

In den [Apps für iPhone, iPad und Android](/mobile-apps) beantwortet **Antworten** eine Nachricht direkt aus ihrer Mitteilung – in ihren Thread, wenn sie dort eine Antwort war. Auf Android bietet **Teilen** in einer anderen App auch deine Unterhaltungen an: Text, Links und Dateien werden dort zu einer Nachricht. Die [Desktop-App](/desktop-app#anrufe-in-der-desktop-app) zeigt Chatnachrichten und Erwähnungen als Mitteilung, außer bei Nicht stören und in Ruhezeiten.

## Anwesenheit und Status {since=0.14.0}

Ein Punkt neben dem Namen zeigt, wer gerade da ist – in den Direktnachrichten der Seitenleiste, im Kopf einer Direktnachricht, in den Personenlisten und in der Auswahl nach **@**:

| Punkt | Bedeutung |
|---|---|
| grün | **Online** – Flowplan ist offen und die Person arbeitet gerade darin. |
| orange Ring | **Abwesend** – Flowplan ist offen, aber seit ein paar Minuten unberührt, oder die Person war vor Kurzem da. |
| rot | **Im Anruf** (oder im Meeting). |
| leerer Ring | **Offline**. |
| roter Rand | **Bitte nicht stören**. |

Das sehen nur Mitglieder desselben Arbeitsbereichs, und nur den Zustand – keine Seiten, keine Anrufe. Gespeichert wird die Anwesenheit nicht.

**Aus Kalendern** {since=0.16.0}: Wer in einem Meeting, einem verbundenen Kalender oder einem Kalendereintrag, der die Person nennt, belegt ist, erscheint mit **Im Termin bis 15:00**, wer abwesend ist, mit **Abwesend bis …** (ein orange gefüllter Punkt). Zu sehen sind nur der Zustand und sein Ende, nie ein Titel. Ein selbst gesetzter Status geht vor; ist **In der Terminsuche zeigen, wann ich beschäftigt bin** aus, erscheint nichts davon.

**Dein Status** (das Smiley im Abschnitt **Chat** oder **Status** auf der Übersicht) setzt ein Emoji mit kurzem Text, etwa „🌴 Im Urlaub“, auf Wunsch mit einem Ende. Dort stellst du auch ein:

- **Bitte nicht stören** für 30 Minuten bis morgen früh: Keine Push-Benachrichtigungen, Anrufe klingeln ohne Ton und ohne Push. Der Posteingang sammelt weiter alles.
- **Ruhezeit jeden Tag**, etwa von 22 bis 7 Uhr in deiner Zeitzone – solange gilt „Bitte nicht stören“ von selbst.

## Anrufe in Unterhaltungen {since=0.14.0}

Ist auch der Baustein [Anrufe](/calls) eingeschaltet, startet das Telefon im Kopf eines Kanals oder einer Direktnachricht einen Anruf ([Anrufe im Chat](/calls#anrufe-im-chat)). In einer Direktnachricht klingelt es bei allen anderen; in einem Kanal steht nur ein Hinweis, und es klingelt bei den Personen, die du in der Ankündigung mit **@** erwähnst. Solange der Anruf läuft, steht über den Nachrichten **Anruf läuft** mit **Beitreten**. Der Chat des Anrufs schreibt in die Unterhaltung.

Das Telefon neben **Dein Status** in der Seitenleiste öffnet die **Anrufliste** mit vergangenen und verpassten Anrufen; ein verpasster Anruf kommt auch als Benachrichtigung ([Wer war dabei](/call-features#wer-war-dabei)). {since=0.14.0}

Einen Termin mit Einladung, Agenda und Protokoll planst du mit [Meetings planen](/scheduled-meetings); Anrufe mit mehr als zwölf Personen, Aufzeichnungen und Webinare brauchen einen [Medienserver](/media-server). {since=0.14.0}

## Sprachräume {since=0.14.0}

Ein Sprachraum ist ein Kanal, dessen Anruf immer offen ist – wie ein Sprachkanal bei Discord. Schalte **Sprachraum** beim Anlegen des Kanals ein oder später unter **Rechte** (Kanal-Admins).

- Das Telefon neben dem Kanal in der Seitenleiste oder **Beitreten** über seinen Nachrichten bringt dich direkt in den Anruf – es klingelt nirgends, nichts wird angekündigt.
- Wer drin ist, steht live unter dem Kanal in der Seitenleiste. Der Chat des Kanals bleibt.
- Wer den Anruf startet, regelt **Anrufe starten**; sind schon Leute drin, kommt jede Person dazu, die den Kanal liest. Geht die letzte Person, endet der Anruf, und der Raum bleibt.

## Video-Clips {since=0.14.0}

**Clip aufnehmen** im Eingabefeld nimmt deine Kamera, deinen Bildschirm oder beides auf, bis zu fünf Minuten. Nach der Vorschau wählst du **Neu aufnehmen** oder **Clip anhängen**. Ein Clip ist eine Datei der Unterhaltung – dieselben Rechte, derselbe Speicher wie bei jedem Hochladen – und spielt mit 1× bis 2×. Mit einem lokalen Transkriptionsdienst bekommt er ein Transkript unter dem Player, und die [Suche](#suchen) findet ihn an seinen Worten. Mehr unter [Anrufe](/calls#video-clips).

## Lesebestätigungen {since=0.14.0}

In Direktnachrichten steht unter deiner letzten Nachricht **Gesehen**, sobald die anderen sie gelesen haben. Im Zahnrad einer Direktnachricht schaltest du **Lesebestätigungen** aus – für alle deine Direktnachrichten und in beide Richtungen: Dann sehen die anderen nicht, was du gelesen hast, und du siehst es von ihnen auch nicht.

## Suchen {since=0.14.0}

Die Schnellsuche (⌘/Strg+K) zeigt Treffer in Chatnachrichten als eigene Gruppe **Chat** unter den Seiten – mit Kanal, Person und Zeit. Ein Klick springt zur Nachricht. Gefunden wird nur, was du lesen darfst. Nachrichten mit einem [Video-Clip](#video-clips) findet sie auch an den Worten seines Transkripts. {since=0.14.0}

## Verschlüsselte Bereiche {since=0.14.0}

In [Ende-zu-Ende verschlüsselten Bereichen](/encrypted-spaces) verschlüsselt dein Browser Nachrichten und Kanalnamen mit dem Schlüssel des Bereichs; der Server sieht nur Chiffretext. Entsperre den Bereich, um zu lesen und zu schreiben. Dort gilt:

- keine Suche, keine Aufgaben oder Seiten aus Nachrichten, kein Zugriff über MCP;
- keine Dateien aus der Mediathek, kein Hochladen in den Chat, kein Thema, keine Beschreibung und kein Symbol des Kanals, kein Export;
- der Chat eines Anrufs bleibt dort flüchtig, wie auf Seiten;
- Benachrichtigungen sagen nur „Neue Nachricht“.

## Eingehende Webhooks (Slack-kompatibel) {since=0.15.0}

Monitoring-, CI- und Backup-Werkzeuge posten über einen **eingehenden Webhook** in einen Kanal – jedes Werkzeug, das Slack benachrichtigen kann. Kanal-Admins legen ihn unter dem Zahnrad → **Webhooks** mit einem Namen an und kopieren seine Adresse; sie wird nur einmal gezeigt. **Neu erzeugen** gibt eine neue Adresse (die alte hört auf), **Widerrufen** beendet ihn; die Liste zeigt die letzte Nutzung. Seine Nachrichten tragen den Namen des Webhooks und ein Abzeichen **Webhook**; Erwähnungen und @channel bleiben bloßer Text und benachrichtigen niemanden. Nicht in verschlüsselten Bereichen. Format, Grenzen und Beispiele: [Eingehende Chat-Webhooks](/api-and-webhooks#eingehende-chat-webhooks).

## Aufbewahrung {since=0.14.0}

Eigentümer legen unter **Einstellungen → Arbeitsbereich → Funktionen** bei **Chatnachrichten aufbewahren** fest, wie lange der Arbeitsbereich Chatnachrichten behält: unbegrenzt (Standard), 30 oder 90 Tage, ein halbes Jahr, ein, zwei oder fünf Jahre – über die API auch jede andere Zahl von Tagen (Befehl `chat.retention`). Die anderen Mitglieder sehen die Einstellung. Kanal-Admins stellen einen einzelnen Kanal unter **Verlauf** kürzer ein, nie länger als den Arbeitsbereich. Ältere Nachrichten werden automatisch gelöscht, mit den in sie hochgeladenen Dateien; ein Thread erst, wenn auch seine letzte Antwort so alt ist. Der Archivexport des Arbeitsbereichs enthält die lesbaren Kanäle samt ihrer hochgeladenen Dateien, nicht die Direktnachrichten und nichts aus verschlüsselten Bereichen.

**Verlauf → Exportieren** lädt den Verlauf einer Unterhaltung herunter – als Markdown zum Lesen (Antworten als Zitat unter ihrer Nachricht) oder als JSON mit Personen, Zeiten, Threads, Dateinamen und Reaktionen. Das darf jede Person, die die Unterhaltung lesen darf; Erwähnungen und Seitenlinks erscheinen so, wie sie sie sehen darf. Unterhaltungen verschlüsselter Bereiche lassen sich nicht exportieren, weil der Server ihre Nachrichten nicht lesen kann.

## Aus Slack importieren {since=0.14.0}

Eigentümer übernehmen einen Slack-Workspace unter **Einstellungen → Arbeitsbereich → Import & Export → Slack-Export importieren**. Den Export erstellst du in Slack unter **Workspace-Einstellungen → Daten importieren/exportieren → Exportieren**. Der ZIP darf höchstens 500 MB groß sein; der Betreiber ändert das mit `FLOWPLAN_SLACK_IMPORT_MAX_MB`.

1. **ZIP auswählen**: Flowplan prüft den Export und zeigt seine Unterhaltungen und Personen.
2. Wähle den **Zielbereich** (keinen verschlüsselten) und hake die Unterhaltungen ab, die mitkommen sollen.
3. Unter **Personen zuordnen** ordnet Flowplan Slack-Personen über ihre E-Mail-Adresse Mitgliedern zu. Du kannst ein anderes Mitglied wählen oder **Ohne Konto**.
4. **Importieren**: Der Import läuft im Hintergrund und endet mit einer Zusammenfassung.

Was daraus wird:

- Öffentliche Kanäle werden Kanäle im Zielbereich, private Kanäle private Kanäle mit ihren zugeordneten Mitgliedern. Gibt es den Namen dort schon, heißt der Kanal „Name (Slack)“.
- Direkt- und Gruppennachrichten (nur in einem Export aller Unterhaltungen) werden Direktnachrichten, wenn alle Beteiligten zugeordnet sind – sonst werden sie übersprungen.
- Nachrichten behalten Zeit und Reihenfolge, Threads bleiben Threads, Reaktionen zugeordneter Personen bleiben Reaktionen. Formatierung, Erwähnungen, Links und Emoji werden übernommen.
- Wer kein Konto hat, erscheint als „Name (Slack)“ – Flowplan legt keine Konten an.
- Dateien liegen bei Slack hinter einer Anmeldung und kommen als Links. Enthält der ZIP die Dateien, werden sie Dateien der Unterhaltung.
- Niemand wird benachrichtigt, der importierte Verlauf gilt als gelesen. Was die [Aufbewahrung](#aufbewahrung) sofort löschen würde, wird nicht importiert.
- Ein zweiter Import desselben oder eines neueren Exports bringt nur, was neu ist.
