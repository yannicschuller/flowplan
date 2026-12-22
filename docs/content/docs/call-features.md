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
- **Nicht überall:** Untertitel gibt es nicht in verschlüsselten Bereichen, nicht, wo die KI im Arbeitsbereich aus ist, und nicht, wenn die Administration die Live-Transkription abgeschaltet hat. Sie zählen zu deinen Transkriptionsminuten (die eines Gastes zu denen der Person, die sie eingeschaltet hat). Für [Geräte, die selbst erkennen](#untertitel-vom-eigenen-geraet), gilt das nicht.

## Untertitel vom eigenen Gerät {since=0.16.0}

Kann dein Gerät Sprache selbst erkennen, übernimmt es das für deine Untertitel: Statt Ton geht nur noch Text an die anderen im Anruf. Das braucht eine Version der Flowplan-App, die es unterstützt; im Browser und in älteren Apps erkennt weiter der Server.

- **Gemischt:** Jede Person nimmt den Weg, den ihr Gerät kann. Die Untertitel sehen gleich aus. Fällt die Erkennung auf dem Gerät mitten im Anruf aus, übernimmt der Server.
- **Ohne Whisper:** Untertitel lassen sich auch dann einschalten, wenn der Server keine eigene Spracherkennung hat, sobald ein Gerät im Anruf sie mitbringt. Von wem es keine gibt, steht unter **Untertitel an**.
- **Keine Minuten:** Was dein Gerät erkennt, zählt nicht zu deinen Transkriptionsminuten. Die KI muss im Arbeitsbereich an sein. Gespeichert wird auch hier nichts.
- **Sprache:** Unter **Werkzeuge → Untertitel** wählst du, welche Sprache du sprichst, und lädst sie bei Bedarf auf das Gerät.
- **Auch für Aufnahmen:** Derselbe Weg gilt für [Sprachnotizen](/media-and-files#sprachnotizen-und-besprechungen), die du in der Seite aufnimmst, und für dein eigenes Mikrofon in [Meeting-Transkripten](/meetings).
- **In verschlüsselten Bereichen** kommen Untertitel nur von solchen Geräten, Ende-zu-Ende-verschlüsselt mit dem Schlüssel des Bereichs. Der Server bekommt für sie weder Ton noch Text. Zum Senden und Lesen muss der Bereich entsperrt sein; Gäste ohne Konto können sie nicht lesen. Wessen Gerät nicht selbst erkennt, von dem gibt es dort keine, und der Anruf sagt das.
- **Wie schnell:** Dein Browser schneidet an Sprechpausen, nach etwa 1,5 Sekunden Sprache, spätestens nach etwa 3 Sekunden. Der Text erscheint meist ein bis drei Sekunden nach dem Gesagten. Kommt der Server nicht hinterher, lässt er alte Abschnitte aus, statt sie verspätet zu zeigen. {since=0.16.0}

## Untertitel schnell halten {since=0.16.0}

> [!ADMIN]
> Untertitel haben eine eigene Warteschlange: Sie warten nie hinter Aufnahmen, Meeting-Transkripten oder Sprachnotizen. Pro Person zählt nur der neueste wartende Abschnitt; einer, der zu lange gewartet hat, wird verworfen und zählt nicht zu den Minuten.
>
> | Variable | Standard | Bedeutung |
> | --- | --- | --- |
> | `CALLS_CAPTION_MODEL` | `Systran/faster-whisper-base` | Modell nur für Untertitel. Fehlt es im Dienst, nimmt Flowplan das Modell der Transkripte. |
> | `CALLS_CAPTION_CONCURRENCY` | `2` | Untertitel gleichzeitig beim Dienst, getrennt von `WHISPER_CONCURRENCY` (0 = ohne Grenze). |
> | `CALLS_CAPTION_MAX_AGE_SECONDS` | `8` | Ältere Abschnitte werden verworfen. |
>
> Der Dienst `whisper` aus dem Compose-Profil `calls` (und `calls.whisper` im Helm-Chart) lädt beim Start das Modell der Transkripte und das der Untertitel herunter, rechnet mit `int8` und hält beide im Speicher (`WHISPER__COMPUTE_TYPE=int8`, `WHISPER__TTL=-1`). Mit `base` auf vier Kernen braucht ein Abschnitt meist unter einer Sekunde. Ein eigener speaches-Dienst lädt Modelle nicht selbst: einmal `curl -X POST http://whisper:8000/v1/models/Systran/faster-whisper-base` (ebenso für das Modell der Transkripte).

### Schwache Hardware

- **Kleiner VPS (2 Kerne):** `CALLS_CAPTION_MODEL=Systran/faster-whisper-tiny` – schneller, etwas ungenauer. Bei Aufnahmen auch `CALLS_WHISPER_MODEL=Systran/faster-whisper-base`.
- **Raspberry Pi und Ähnliches:** statt speaches den `whisper-server` von [whisper.cpp](https://github.com/ggml-org/whisper.cpp) mit einem quantisierten Modell (etwa `ggml-base-q5_1.bin` oder `ggml-tiny-q5_1.bin`). Er braucht `--convert` (ffmpeg), weil Browser WebM, Ogg oder MP4 schicken:

```sh
whisper-server -m ggml-base-q5_1.bin --host 0.0.0.0 --port 8080 \
  --inference-path /v1/audio/transcriptions --convert
```

Dann `CALLS_WHISPER_URL=http://<host>:8080`. whisper.cpp nimmt immer das geladene Modell, die Modell-Variablen ändern daran nichts.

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
