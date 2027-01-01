---
keywords: Update, aktualisieren, Upgrade, neue Version, Image-Tag, latest, beta, Downgrade, Watchtower, Diun, Coolify, Portainer, CasaOS, automatisch, Release Notes
---

# Flowplan aktualisieren

Neue Versionen von Hand oder automatisch einspielen – mit dem passenden Image-Tag und einer frischen Sicherung davor.

**Mehr zum Thema:** [Installation mit Docker](/installation) · [Speicher, S3 und Sicherung](/storage-and-backups) · [Wiederherstellen](/restore)

## Vor dem Update

::: steps

1. **Versionshinweise lesen.** Was sich geändert hat, steht in den [Releases auf GitHub](https://github.com/yannicschuller/flowplan/releases) und unter [Alle Versionen](/whats-new). Achte besonders auf **Breaking Changes**: Sie nennen, was du vor oder nach dem Update anpassen musst.
2. **Sichern.** Beim Start bringt Flowplan die Datenbank selbst auf den neuen Stand. Zurück geht es danach nur mit einer Sicherung von vorher – siehe [Vorher sichern](#vorher-sichern).
3. **Zeitpunkt wählen.** Mit SQLite ist Flowplan für die Sekunden des Neustarts nicht erreichbar. Laufende [Anrufe](/call-effects-and-privacy#wenn-die-verbindung-abreisst) gehen dabei weiter. {since=0.18.0}

:::

## Von Hand aktualisieren

Im Ordner mit deiner `compose.yaml`:

```bash
docker compose pull
docker compose up -d
```

`docker compose up -d` stoppt den alten Container und startet einen neuen aus dem frisch geladenen Image; das Volume mit den Daten bleibt.

Beim selbst gebauten Image stattdessen `git pull` und `docker compose up -d --build`.

Läuft Flowplan ohne Compose, mit `docker run`, lädst du das Image und startest den Container mit **denselben** Optionen wie bisher neu:

```bash
docker pull ghcr.io/yannicschuller/flowplan:0.12
docker stop -t 30 flowplan && docker rm flowplan
docker run -d --name flowplan --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  -v flowplan-data:/app/data \
  --env-file .env \
  ghcr.io/yannicschuller/flowplan:0.12
```

Danach prüfen:

- `https://flowplan.example.com/api/health` antwortet mit `200` und `"status":"ok"`.
- Die laufende Version steht unter **Einstellungen → Über Flowplan** (für alle) und unter **Einstellungen → Instanz → Name & Version** (für Admins), dazu in der Kachel **Version** der [Übersicht](/administration#instanz-auf-einen-blick).
- `docker compose logs -f flowplan` zeigt den Start; bleibt der Container nicht oben, hilft die [Fehlersuche](/troubleshooting).

Nach dem Update sieht jede Person beim nächsten Öffnen von Flowplan einmal **Neu in Flowplan**: die Versionshinweise aller Versionen seit der, die sie zuletzt gesehen hat – die neueste aufgeklappt, ältere zugeklappt, gegliedert in **Breaking Changes**, **Sicherheit**, **Neu**, **Verbessert** und **Fehlerbehebungen**; Breaking Changes stehen hervorgehoben oben. **Schließen** (oder Esc) und **Einstellungen** blenden den Dialog für diese Version aus. Die Hinweise sind Teil des Images: Flowplan fragt dafür nicht im Internet nach. Neue Konten beginnen bei der laufenden Version und sehen keine älteren Hinweise; Konten aus der Zeit vor 0.9.4 sehen nach dem Update auf 0.9.4 nur dessen Hinweise. Beta-Images (`:beta`) zeigen die Hinweise bis zu der Version, die sie melden – die Hinweise des kommenden Release erst mit diesem. Was jemand zu sehen bekommt, stellt er unter **Einstellungen → Darstellung & Sprache → Editor → Neuigkeiten nach Updates** {since=0.14.1} ein ([Hell und dunkel](/offline-and-apps#hell-und-dunkel)), den Standard für neue Konten legen Admins unter **Einstellungen → Instanz → Name & Version** fest ([Instanz](/administration#instanz)). Die vollständige Liste aller Änderungen steht im [Changelog auf GitHub](https://github.com/yannicschuller/flowplan/blob/main/CHANGELOG.md).

Helm und mehrere Pods aktualisierst du mit `helm upgrade`, siehe [Kubernetes](/kubernetes#updates). Auf Render und DigitalOcean startest du einen neuen Deploy ([Mit einem Klick bereitstellen](/one-click-deploy)).

### Auf 0.7.0 aktualisieren

Von Hand ist nichts zu tun; die neuen Tabellen (etwa für Idempotenz-Schlüssel und den Push-Relay) legt Flowplan beim Start an. Was sich für den Betrieb ändert:

- **API-Beschreibung nur noch mit Anmeldung:** `/api/openapi.json` und `/api/docs` brauchen eine Anmeldung oder ein API-Token. Öffentlich wie bisher mit `FLOWPLAN_PUBLIC_API_DOCS=true` (siehe [OpenAPI und SDKs](/openapi)).
- **Gesundheitsprüfung knapper:** `/api/health` antwortet ohne Token nur noch mit `{"service":"flowplan","status":"ok"}`; Details gibt es mit `FLOWPLAN_METRICS_TOKEN` (siehe [Healthcheck](/operations#healthcheck)).
- **Push an die Apps über den Push-Relay:** Benachrichtigungen an die Apps laufen Ende-zu-Ende-verschlüsselt über `push.flowplan.org`. Dafür muss `APP_URL` die öffentliche HTTPS-Adresse sein und ausgehendes HTTPS zum Relay möglich – siehe [Push-Relay](/configuration-ai-push#push-relay-und-ende-zu-ende-verschluesselung).
- **Nutzungsstatistik:** Die Überwachung zählt Anfragen, aktive Personen und Speicher – nur Zahlen. Abschalten mit `FLOWPLAN_METRICS=off` oder unter **Einstellungen → Instanz → Überwachung** (siehe [Statistik](/monitoring#statistik)).

## Das passende Image-Tag

Jedes Release erscheint unter mehreren Tags in der GitHub Container Registry, für `linux/amd64` und `linux/arm64`:

| Tag | Bekommst du | Für |
| --- | --- | --- |
| `:latest` | immer das neueste Release, auch neue Haupt- und Nebenversionen | Ausprobieren, Instanzen, die du eng begleitest |
| `:0.12.3` | genau diese Version, sie ändert sich nie | volle Kontrolle; jedes Update änderst du von Hand |
| `:0.12` | die neueste 0.12.x – Fehlerbehebungen, aber keine neue Nebenversion | **empfohlen** für den Betrieb |
| `:0` | das neueste 0.x-Release | solange Flowplan bei 0.x steht, praktisch dasselbe wie `:latest` |
| `:beta` | den aktuellen geprüften Entwicklungsstand (bis zu dreimal am Tag neu gebaut) oder ein neueres Release | Testen neuer Funktionen, **nicht für den Betrieb** |
| `:sha-1a2b3c4` | genau einen Build (die ersten sieben Zeichen des Commits) | Fehlersuche, Vergleich zweier Builds |

Solange die Hauptversion 0 ist, können auch Nebenversionen (0.11 → 0.12) Breaking Changes enthalten. Deshalb ist `:0.12` die beste Wahl: Fehlerbehebungen kommen mit jedem `pull`, den Sprung auf 0.13 machst du bewusst, nachdem du die Versionshinweise gelesen hast.

In der `compose.yaml` aus dem Repository wählt `FLOWPLAN_VERSION` in der `.env` das Tag (ohne Angabe `latest`):

```dotenv
FLOWPLAN_VERSION=0.12
```

Für die nächste Nebenversion änderst du die Zeile auf `0.13` und aktualisierst wie oben. Auf `:beta` erscheinen Funktionen vor dem Release – in dieser Dokumentation markiert mit „Neu in … · im :beta-Image“. Eine Beta-Instanz braucht ihr eigenes Volume und, mit S3, ihr eigenes `S3_PREFIX` ([Coolify und Reverse Proxy](/coolify-and-proxy#eine-beta-instanz-die-die-replikation-testet)); zurück von `:beta` auf ein älteres Release geht nur mit einer Sicherung.

## Vorher sichern

Flowplan sichert sich auf mehreren Wegen, alle unter **Einstellungen → Instanz → Speicher & Sicherung** ([Speicher & Sicherung](/administration#speicher-sicherung)):

- Die **geplante Datenbanksicherung** legt täglich oder stündlich eine konsistente Kopie der Datenbank ab – mit S3 im Bucket unter `backups/`, sonst im Datenordner; auf Wunsch zusätzlich per [SFTP](/storage-and-backups#sicherung-per-sftp) auf einem eigenen Server.
- Mit S3 sichert **Litestream** die SQLite-Datenbank laufend; du kannst einen Zeitpunkt kurz vor dem Update wiederherstellen.
- **Gesamte Instanz → Herunterladen** lädt Datenbank und Dateien im laufenden Betrieb als eine geprüfte Datei herunter.

Direkt vor einem Update von Hand drückst du **Jetzt sichern** oder lädst die gesamte Instanz herunter. Mit [PostgreSQL](/postgresql#sicherungen-mit-pg-dump) sind die Sicherungen `pg_dump`-Archive. Alles Weitere, auch was eine Sicherung enthält: [Speicher, S3 und Sicherung](/storage-and-backups#sicherungen).

> [!IMPORTANT]
> Beim Start führt Flowplan die Datenbankmigrationen der neuen Version aus. Eine ältere Version auf einer schon migrierten Datenbank zu starten, ist nicht vorgesehen. Zurück zu einer älteren Version geht nur, indem du eine **Sicherung von vor dem Update** wiederherstellst – Änderungen seit dem Update gehen dabei verloren.

### Zurück auf eine ältere Version

::: steps

1. Den Container stoppen: `docker compose stop flowplan`.
2. In der `.env` die vorherige Version eintragen, etwa `FLOWPLAN_VERSION=0.12.3`.
3. Die Datenbank aus der Sicherung von vor dem Update zurückholen: eine geplante Sicherung bei gestoppter App als `flowplan.sqlite` einsetzen oder mit Litestream den Zeitpunkt vor dem Update wiederherstellen – beides unter [Wege zur Wiederherstellung](/restore#wege-zur-wiederherstellung).
4. Starten: `docker compose up -d`. Die Version unter **Einstellungen → Über Flowplan** prüfen.

:::

## Automatisch aktualisieren

Flowplan aktualisiert sich nicht selbst. Das übernehmen Werkzeuge, die die Registry beobachten. Sie passen gut zu einem Tag wie `:0.12`: Erscheint eine neue 0.12.x, bekommt das Tag ein neues Image, und das Werkzeug spielt es ein oder meldet es.

Hast du Flowplan mit dem Installationsskript oder cloud-init eingerichtet, gibt es schon ein wöchentliches Update per systemd-Timer ([Jeder Server: cloud-init oder Installationsskript](/one-click-deploy#jeder-server-cloud-init-oder-installationsskript)).

### Watchtower

[Watchtower](https://github.com/nicholas-fedor/watchtower) prüft nach Zeitplan, ob es für das Tag eines Containers ein neues Image gibt, und startet den Container damit neu – mit denselben Optionen. Es stoppt den alten Container, bevor es den neuen startet; das passt zu SQLite, wo nie zwei Container auf demselben Volume laufen dürfen.

> [!NOTE]
> Das ursprüngliche Projekt `containrrr/watchtower` wird nicht mehr gepflegt (Hinweis im README seit Dezember 2025). Weiterentwickelt wird es als [nicholas-fedor/watchtower](https://github.com/nicholas-fedor/watchtower) mit den Images `ghcr.io/nicholas-fedor/watchtower` und `nickfedor/watchtower`. Umgebungsvariablen und Labels sind dieselben.

Ergänze deine `compose.yaml` so:

```yaml
services:
  flowplan:
    image: ghcr.io/yannicschuller/flowplan:${FLOWPLAN_VERSION:-0.12}
    # … alles Weitere wie in deiner compose.yaml
    labels:
      com.centurylinklabs.watchtower.enable: "true"

  watchtower:
    image: ghcr.io/nicholas-fedor/watchtower:latest
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
    environment:
      TZ: Europe/Berlin
      WATCHTOWER_LABEL_ENABLE: "true"
      WATCHTOWER_SCHEDULE: "0 17 4 * * *"
      WATCHTOWER_CLEANUP: "true"
      WATCHTOWER_NOTIFICATION_URL: "discord://WEBHOOK_TOKEN@WEBHOOK_ID"
    restart: unless-stopped
```

- `WATCHTOWER_LABEL_ENABLE` beschränkt Watchtower auf Container mit dem Label `com.centurylinklabs.watchtower.enable: "true"` – andere Container auf dem Server bleiben unberührt.
- `WATCHTOWER_SCHEDULE` ist ein Cron-Ausdruck mit Sekunden vorn: hier täglich um 4:17 Uhr in der Zeitzone aus `TZ`. Nimm keine volle Stunde – die Watchtower-Doku empfiehlt das für Images aus der GitHub Container Registry.
- `WATCHTOWER_CLEANUP` löscht das alte Image nach dem Update.
- `WATCHTOWER_NOTIFICATION_URL` meldet jedes Update, hier an einen Discord-Webhook. Watchtower nutzt dafür [Shoutrrr](https://github.com/nicholas-fedor/shoutrrr); E-Mail, Telegram, Gotify, ntfy und viele andere gehen genauso. Ohne die Zeile gibt es keine Nachrichten.
- Watchtower wartet beim Stoppen 30 Sekunden (`WATCHTOWER_TIMEOUT`), damit Flowplan und Litestream sauber enden.
- Mit `WATCHTOWER_MONITOR_ONLY: "true"` meldet Watchtower nur und aktualisiert nichts.

Watchtower braucht den Docker-Socket und darf damit alles auf dem Server – gib ihn nur Werkzeugen, denen du traust. Alle Optionen: [Dokumentation von Watchtower](https://watchtower.nickfedor.com/).

### Diun: nur benachrichtigen

[Diun](https://github.com/crazy-max/diun) („Docker Image Update Notifier“) aktualisiert nichts: Es meldet nur, dass ein neues Image da ist. Das Update spielst du dann selbst ein, nachdem du die Versionshinweise gelesen und gesichert hast.

```yaml
services:
  flowplan:
    image: ghcr.io/yannicschuller/flowplan:${FLOWPLAN_VERSION:-0.12}
    # … alles Weitere wie in deiner compose.yaml
    labels:
      diun.enable: "true"

  diun:
    image: crazymax/diun:latest
    command: serve
    volumes:
      - ./diun:/data
      - /var/run/docker.sock:/var/run/docker.sock
    environment:
      TZ: Europe/Berlin
      DIUN_WATCH_SCHEDULE: "0 */6 * * *"
      DIUN_PROVIDERS_DOCKER: "true"
      DIUN_NOTIF_NTFY_ENDPOINT: https://ntfy.sh
      DIUN_NOTIF_NTFY_TOPIC: mein-geheimes-flowplan-thema
    restart: unless-stopped
```

Diun prüft alle sechs Stunden nur Container mit `diun.enable: "true"` und schickt eine Nachricht an das ntfy-Thema – wähle einen Namen, den niemand errät, oder deinen eigenen ntfy-Server. Statt ntfy gehen auch E-Mail, Discord, Telegram, Gotify, Matrix, ein Webhook und weitere ([Dokumentation von Diun](https://crazymax.dev/diun/)). Mit einem exakten Tag wie `:0.12.3` und dem Label `diun.watch_mode: semver` meldet Diun jede neuere Version, auch neue Nebenversionen.

### Coolify, Portainer und CasaOS

**Coolify** beobachtet die Registry nicht selbst. **Redeploy** in der Ressource holt das Image neu. Automatisch geht es über den Deploy-Webhook der Ressource mit einem API-Token – etwa aus einem nächtlichen Cron-Job:

```bash
curl -fsS -X POST -H "Authorization: Bearer $COOLIFY_TOKEN" \
  "https://coolify.example.com/api/v1/deploy?uuid=…&force=false"
```

Wo du Webhook und Token findest, steht unter [Automatisch ausrollen](/coolify-and-proxy#automatisch-ausrollen). Mit SQLite stell vorher **Container naming** auf einen festen Namen, damit nie zwei Container gleichzeitig laufen ([SQLite ohne Überlappung ausrollen](/coolify-and-proxy#sqlite-ohne-ueberlappung-ausrollen)).

**Portainer**: Im Stack unter **Editor** aktualisierst du den Stack mit der Option, das Image neu zu holen und neu auszurollen. Je nach Edition und Art des Stacks bietet Portainer dazu einen Webhook, den ein Cron-Job oder ein anderes Werkzeug aufrufen kann – siehe die [Portainer-Dokumentation](https://docs.portainer.io/). Watchtower und Diun laufen neben Portainer ebenso.

**CasaOS**: Eine App aus dem App-Store bringt ihr Image-Tag mit; Updates bietet CasaOS an, wenn der Eintrag im Store eine neue Version bekommt. Bei einer eigenen App trägst du das Tag in den Einstellungen der App ein, CasaOS holt das Image beim Speichern. Für automatische Updates eignen sich auch hier Watchtower oder Diun. Details: [CasaOS auf GitHub](https://github.com/IceWhaleTech/CasaOS).

> [!TIP]
> **Unsere Empfehlung:** `:0.12` statt `:latest`, damit automatisch nur Fehlerbehebungen kommen; neue Nebenversionen bewusst und nach den Versionshinweisen. Automatische Updates nur zusammen mit automatischen Sicherungen – der geplanten Datenbanksicherung, mit S3 dazu Litestream. Und `:beta` nie automatisch aktualisieren.

## Hinweis in der Administration {since=0.12.4}

Ist eine neuere Version erschienen, zeigt Flowplan den Admins der Instanz in der Administration „Flowplan X.Y.Z ist verfügbar“. Dafür fragt der Server höchstens einmal am Tag die Liste der Releases auf GitHub ab und schickt dabei nichts über die Instanz mit. Abschalten kannst du den Hinweis in der [Administration](/administration) oder mit `FLOWPLAN_UPDATE_CHECK=off` ([Konfiguration](/configuration)) – etwa für gehostete oder automatisch ausgerollte Instanzen, auf denen sich ohnehin jemand um Updates kümmert.

Direkt nach einem Release kann die Instanz deshalb noch bis zu einen Tag lang „Aktuell“ zeigen. **Jetzt prüfen** unter **Einstellungen → Instanz → Name & Version** fragt GitHub sofort; daneben steht, wann zuletzt geprüft wurde („Zuletzt geprüft: vor 3 Std.“). Damit GitHub nicht ständig gefragt wird, geht das höchstens einmal pro Minute und Instanz, im Cluster für alle Pods zusammen; die Antwort gilt dann auch für die tägliche Prüfung. Ist die Prüfung ausgeschaltet, gibt es den Knopf nicht. {since=0.13.3}

Die Karte mit der neuen Version zeigt den Befehl, der zu deiner Installation passt: `docker compose pull && docker compose up -d` bei Docker, `helm upgrade …` bei Kubernetes ([Kubernetes](/kubernetes#updates)), bei Coolify den Hinweis auf **Redeploy**; bei anderen Installationen nur den Link auf diese Seite. Welche Installation es ist, sagt `FLOWPLAN_INSTALL_METHOD` ([Konfiguration](/configuration-storage#rechtliches-und-oberflaeche)) – die `compose.yaml` und das Helm-Chart setzen sie, für Coolify trägst du `coolify` ein; ohne sie erkennt Flowplan Docker und Kubernetes selbst. {since=0.13.3}
