---
keywords: Anruf, Untertitel, Live-Untertitel, Whisper, Spracherkennung, Umfrage, Abstimmung, anonym, Mehrfachauswahl, Ergebnis, Protokoll, Co-Moderation, Moderation, Mikrofon einschalten, Kamera einschalten, stummschalten, Anwesenheit, Anwesenheitsliste, Anrufliste, verpasster Anruf, abgelehnt, Seite freigeben, Folge mir, Gäste, Rechte, Lesen, Kommentieren, Bearbeiten
---

# Im Anruf: Untertitel, Umfragen und Freigaben

Was ihr in einem [Anruf](/calls) gemeinsam tun könnt: Untertitel einschalten, abstimmen, eine Seite für alle freigeben und Rollen verteilen – und wer danach sieht, wer dabei war.

Die Werkzeuge stehen im Anruf im Tab **Werkzeuge** unter den Kacheln (auch über **Mehr → Werkzeuge**); was eine Person betrifft, im Tab **Personen**. {since=0.14.1} Gäste ohne Konto sehen davon, was sie tun dürfen: Untertitel ein- und ausschalten, abstimmen, eine Bitte annehmen.

## Live-Untertitel {since=0.14.0}

Unter **Untertitel** → **Live-Untertitel für alle** schaltet jede Person im Anruf die Untertitel ein oder aus – auch Gäste. Alle sehen dann oben im Anruf **Untertitel an** und wer sie eingeschaltet hat; darunter erscheint, was gesprochen wird, mit dem Namen der Person. **Für mich ausblenden** blendet sie nur auf deinem Gerät aus.

- **Nur auf dem eigenen Server:** Die Spracherkennung läuft über den Whisper-Dienst deiner Instanz (`CALLS_WHISPER_URL`, oder die eigene `WHISPER_URL` ohne Schlüssel). Ist für Anrufe ein externer Dienst gewählt oder gar keiner eingerichtet, gibt es keine Untertitel – sie gehen nie an einen fremden Dienst.
- **Nichts wird gespeichert:** Dein Browser schickt kurze Abschnitte deines Mikrofons an den Server, nur wenn du etwas sagst und dein Mikrofon an ist. Weder der Ton noch der Text wird gespeichert; mit dem Anruf sind die Untertitel weg.
- **Nicht überall:** Untertitel gibt es nicht in verschlüsselten Bereichen, nicht, wo die KI im Arbeitsbereich aus ist, und nicht, wenn die Administration die Live-Transkription abgeschaltet hat. Sie zählen zu deinen Transkriptionsminuten (die eines Gastes zu denen der Person, die sie eingeschaltet hat).

## Umfragen {since=0.14.0}

Wer den Anruf moderiert, startet unter **Umfrage** eine Frage mit zwei bis zehn Antworten – mit **Mehrfachauswahl** oder einer Antwort, auf Wunsch **anonym**. Alle im Anruf stimmen ab, auch Gäste und Zuhörende, und sehen nach ihrer Stimme das Ergebnis live; bis zum Ende lässt sich die Stimme ändern. **Umfrage beenden** schließt sie.

- **Anonym** heißt: Es werden keine Namen gespeichert, und das Ergebnis nennt niemanden. Sonst steht bei jeder Antwort, wer sie gewählt hat.
- **Am Ende** – wenn jemand die Umfrage beendet oder der Anruf aufhört – landet das Ergebnis im Protokoll des Meetings (bei einer Serie in dem des Termins) oder als Nachricht in der Unterhaltung eines Kanals oder einer Direktnachricht. Im Anruf auf einer Seite bleibt es im Anruf.
- Bis zu drei Umfragen laufen gleichzeitig; mit dem Anruf werden sie gelöscht.

## Seite im Anruf freigeben {since=0.14.0}

Mit **Seite freigeben** zeigst du allen im Anruf eine Seite – ein Dokument, eine Datenbank, ein Whiteboard, jede Art von Seite. Freigeben kann, wer die Seite bearbeiten darf; du suchst sie aus (die gerade offene steht oben) und wählst, was alle im Anruf damit dürfen: **Lesen**, **Kommentieren** oder **Bearbeiten**.

- Das Recht gilt für alle im Anruf, auch für Gäste und für Leute, die die Seite sonst nicht sehen – **solange sie im Anruf sind und die Freigabe läuft**. Wer auflegt, verliert es sofort; mit **Freigabe beenden** oder dem Ende des Anrufs ist es für alle weg. Der Server prüft das bei jedem Zugriff.
- Die Seite öffnet sich bei allen neben dem Anruf. Mit **Folge mir** (voreingestellt an) springst du mit, wenn eine neue Seite freigegeben wird; **Öffnen** bringt dich zurück.
- Gäste sehen die Seite auf ihrer Gastseite neben dem Anruf. Dafür braucht es **Veröffentlichen & öffentliche Links** – ist das aus, bekommen nur die Mitglieder die Seite.
- Nicht freigeben lassen sich Seiten aus verschlüsselten Bereichen, Journale mit PIN und geschützte Seiten.
- Beginn und Ende einer Freigabe stehen im Audit-Protokoll. Beenden kann, wer freigegeben hat, oder wer den Anruf moderiert.

## Rollen im Anruf {since=0.14.0}

Im Tab **Personen** hat, wer moderiert, bei jeder anderen Person diese Knöpfe: {since=0.14.1}

- **Co-Moderation** (Krone): Macht jemanden für diesen Anruf zur Co-Moderation – mit allen Werkzeugen der Moderation (alle stummschalten, Umfragen, Breakout-Räume …). Ein zweiter Klick nimmt es zurück; mit dem Anruf endet es. Gäste und Zuhörende können nicht mitmoderieren.
- **Bitte Mikrofon einschalten** / **Bitte Kamera einschalten**: Die Person sieht die Bitte mit **Einschalten** und **Nicht jetzt**. Eingeschaltet wird nur, wenn sie zustimmt – niemand schaltet ein fremdes Mikrofon oder eine fremde Kamera ein.
- **Alle stummschalten** bleibt, wie es war: Alle Mikrofone gehen aus, jede Person kann ihres wieder einschalten.

## Wer war dabei {since=0.14.0}

- **Anwesenheit nach einem Meeting:** Auf der Seite eines [Meetings](/scheduled-meetings) steht unter **Anwesenheit** für jeden Anruf, wer dabei war – mit Beitritt, Verlassen und Dauer, Gäste mit dem Namen, den sie eingegeben haben. Das sehen nur die Organisation und wer das Meeting bearbeiten darf.
- **Anrufliste im Chat:** Das Telefon neben **Dein Status** in der Seitenleiste des [Chats](/chat) öffnet die Anrufliste: vergangene Anrufe in Kanälen und Direktnachrichten mit Zeit, Dauer und wer dabei war, und für dich **Ausgehend**, **Teilgenommen**, **Abgelehnt** oder **Verpasst**. Eine Zahl am Telefon zeigt verpasste Anrufe, die du noch nicht angesehen hast. Einträge sieht nur, wer im Anruf war oder angeklingelt wurde und die Unterhaltung noch lesen darf; sie bleiben 180 Tage.
- **Verpasster Anruf:** Klingelt es bei dir und du nimmst nicht an (und lehnst nicht ab), bekommst du eine Benachrichtigung „Verpasster Anruf“, die zur Unterhaltung führt – wie Chatnachrichten als Push, im Eingang, wenn du Chatnachrichten dort haben willst.
