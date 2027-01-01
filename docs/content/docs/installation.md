---
keywords: gehostet, app.flowplan.org, Docker, Compose, installieren, Self-Hosting, Server, Update, Helm, Kubernetes, Node.js, GitHub, lokal, eigener Rechner, VPS, Möglichkeiten
---

# Installation mit Docker

Flowplan läuft als ein einziger Container mit SQLite und einem Datenverzeichnis. Postgres, Redis oder ein separater Suchdienst werden nicht gebraucht – PostgreSQL und mehrere Instanzen sind möglich, aber optional.

[![Aufbau einer Instanz: Browser, Desktop-Apps und die Apps für iOS und Android verbinden sich über einen Reverse Proxy mit HTTPS mit dem Flowplan-Container. Darin schreibt der Next.js-Server in SQLite und ein Uploads-Volume; Litestream sichert die Datenbank laufend nach S3, die Uploads werden dorthin gespiegelt. Optional angebunden sind OIDC oder LDAP, SMTP, ein KI-Anbieter und das Push-Relay, das Benachrichtigungen Ende-zu-Ende-verschlüsselt an die Apps bringt.](/screenshots/architecture-de-light.webp "Eine Instanz: ein Container hinter dem Reverse Proxy, alles Weitere optional.")](/screenshots/architecture-de-light.webp)

**Mehr zum Thema:** [Mit einem Klick bereitstellen](/one-click-deploy)

## Wege, Flowplan zu betreiben {since=0.11.5}

Flowplan ist ein Server: Du installierst ihn einmal, und alle nutzen ihn im Browser oder in den Apps für Desktop, iPhone, iPad und Android.

- **Gehostet:** [flowplan.org](https://flowplan.org) – nichts zu installieren; wo die Daten liegen, Sicherungen, Tarife und der Umzug auf einen eigenen Server: [Flowplan gehostet](/hosted).
- **Docker Compose** (empfohlen): auf einem kleinen Server oder VPS, siehe unten.
- **Plattformen:** Coolify, CasaOS, YunoHost und andere – siehe [Mit einem Klick einrichten](/one-click-deploy).
- **Kubernetes** mit dem [Helm-Chart](#kubernetes-helm), für Cluster.
- **[Ohne Docker](#ohne-docker)** mit Node.js, etwa auf dem eigenen Rechner – dann ist Flowplan nur erreichbar, solange dieser Rechner läuft; für Handys und andere Personen ist ein Server der bessere Ort.

Auf GitHub liegen Quellcode und Releases von Flowplan, keine laufenden Instanzen.

## Voraussetzungen

- Ein Server mit Docker und einem dauerhaften Volume. Die Texterkennung gescannter PDFs braucht beim Hochladen kurzzeitig spürbar CPU.
- Schon eine Instanz auf einem anderen Server? Dann nach der Installation [umziehen](/move-instance) statt neu anfangen.
- Eine Domain mit HTTPS über einen Reverse Proxy (Traefik, Caddy, nginx, Coolify, Pangolin …). Zum reinen Ausprobieren geht es auch ohne, siehe [Ohne HTTPS](#ohne-https).
- Optional ein OpenID-Connect-Anbieter für Single Sign-on. Ohne ihn melden sich Personen mit E-Mail und Passwort oder Passkey an, siehe [Anmeldung](/sign-in).
- Optional: ein S3-kompatibler Speicher für Dateien und die laufende Datenbanksicherung, siehe [Speicher, S3 und Sicherung](/storage-and-backups).
- Optional: eine PostgreSQL-Datenbank statt SQLite, siehe [PostgreSQL](/postgresql). Wie viel Hardware du für wie viele Personen brauchst, steht unter [Dimensionierung](/sizing).
- Optional für [Anrufe](/calls): ein eigener STUN- und TURN-Server für strenge Firewalls und ein Medienserver (LiveKit) mit Spracherkennung (Whisper) für große Anrufe, Aufzeichnungen und Webinare – beides startet das Compose-Profil `calls`, siehe [Medienserver](/media-server). Ohne sie laufen Anrufe von Browser zu Browser. {since=0.14.0}

## Mit Docker Compose

Flowplan ist Open Source (AGPL-3.0). Das fertige Image liegt in der GitHub Container Registry, für `linux/amd64` und `linux/arm64`:

| Tag | Inhalt |
| --- | --- |
| `ghcr.io/yannicschuller/flowplan:latest` | Neueste Version (Release) |
| `ghcr.io/yannicschuller/flowplan:0.7.0` | Feste Version (derzeit 0.7.0), auch als `:0.7` und `:0` |
| `ghcr.io/yannicschuller/flowplan:beta` | Aktueller geprüfter Entwicklungsstand (bis zu dreimal am Tag neu gebaut) oder ein neueres Release – zum Ausprobieren, nicht für den Betrieb |

Welches Tag für den Betrieb passt, steht unter [Das passende Image-Tag](/updates#das-passende-image-tag).

**Schneller mit dem Einrichtungsskript:** In einem leeren Ordner erledigt ein Befehl die drei Schritte unten:

```bash
mkdir flowplan && cd flowplan
curl -fsSL https://flowplan.org/install | sh
```

Das Skript lädt `compose.yaml` und `.env` des neuesten Releases, fragt nach der Adresse (`APP_URL`), erzeugt einen `FLOWPLAN_SETUP_TOKEN`, prüft Docker und Port `3000`, startet nach Rückfrage mit `docker compose up -d` und zeigt am Ende die Adresse und den Link für das erste Konto. Vorhandene Dateien und Werte ändert es nur nach Rückfrage, root braucht es nicht, und ein zweiter Lauf behält, was da ist. Lesen kannst du es vorher unter [flowplan.org/install](https://flowplan.org/install). `… | FLOWPLAN_VERSION=beta sh` (oder eine Version wie `0.15.0`) wählt eine andere Version; ohne Terminal oder mit `FLOWPLAN_NONINTERACTIVE=1` fragt es nichts und nimmt `FLOWPLAN_APP_URL` und `FLOWPLAN_START=1`. {since=0.16.0}

Oder von Hand:

::: steps

1. Compose-Datei und Beispielkonfiguration des neuesten Releases herunterladen:

   ```bash
   mkdir flowplan && cd flowplan
   curl -fsSLo compose.yaml https://flowplan.org/compose.yaml
   curl -fsSLo .env https://flowplan.org/env.example
   ```

2. In `.env` mindestens die öffentliche Adresse setzen:

   ```dotenv
   APP_URL=https://flowplan.example.com
   # Empfohlen, sobald die Adresse aus dem Internet erreichbar ist: openssl rand -hex 24
   FLOWPLAN_SETUP_TOKEN=
   ```

   Mit `FLOWPLAN_SETUP_TOKEN` legst du das erste Konto über `https://flowplan.example.com/register?setup=<token>` an; ohne den Link bietet die neue Instanz weder Registrierung noch Wiederherstellen an. Fehlt der Token und ist `APP_URL` keine lokale Adresse, warnt Flowplan beim Start im Log und auf dem Einrichtungsbildschirm.

   Für Single Sign-on zusätzlich `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` und `OIDC_ADMIN_GROUP` (siehe [Anmeldung](/sign-in)); für E-Mails (Einladungen, Passwort vergessen) die `SMTP_*`-Werte aus der [Konfiguration](/configuration-integrations#e-mail-smtp).

3. Starten:

   ```bash
   docker compose up -d
   ```

:::

Der Container lauscht auf Port `3000` (in der Compose-Datei nur an `127.0.0.1` gebunden, damit der Proxy davor sitzt). Das Volume `flowplan-data` auf `/app/data` hält alle Inhalte unabhängig vom Container. Eine feste Version wählst du mit `FLOWPLAN_VERSION=0.7.0` in der `.env`.

> [!NOTE]
> Eine Instanz öffnet direkt mit der Anmeldung. Die Webseite [flowplan.org](https://flowplan.org) und diese Dokumentation sind eigene Projekte; die gehostete Instanz läuft unter [app.flowplan.org](https://app.flowplan.org).

## Image selbst bauen

Aus dem Quellcode ([github.com/yannicschuller/flowplan](https://github.com/yannicschuller/flowplan)):

```bash
git clone https://github.com/yannicschuller/flowplan.git && cd flowplan
cp .env.example .env
docker compose up -d --build
```

Oder ohne Compose:

```bash
docker build -t flowplan:latest .
docker run -d --name flowplan \
  -p 127.0.0.1:3000:3000 \
  -v flowplan-data:/app/data \
  --env-file .env \
  flowplan:latest
```

Build-Argumente: `PG_CLIENT_MAJOR` (Standard `18`) wählt die Version von `pg_dump`, `pg_restore` und `psql` im Image – mindestens die Hauptversion deines PostgreSQL-Servers ([PostgreSQL](/postgresql)). `FLOWPLAN_SKIP_TYPECHECK=1` ist nur für die Entwicklung gedacht: Es überspringt die TypeScript-Prüfung beim Build, wenn sie wie in unserem CI schon gelaufen ist. `FLOWPLAN_DEPLOYMENT_ID` legt die Deployment-ID fest (Standard `v<Version>-<Commit>`, `off`: keine), mit der Browser bei einem Rolling Update keine Versionen mischen ([Hochverfügbarkeit](/high-availability#updates-ohne-unterbrechung)). {since=0.10.0} `FLOWPLAN_BUILD_CACHE=off` baut ohne den Build-Cache von Next.js, wenn der Rechner beim Bauen knapp an Arbeitsspeicher ist. {since=0.16.0}

Das Image enthält Node und Litestream für die S3-Sicherung, auf Debian 13. Ein echtes `curl` ist nicht dabei; für Healthchecks, die im Container `curl` aufrufen (etwa der HTTP-Check von Coolify), steht ein kleiner Ersatz bereit, der genau das kann. {since=0.9.7} Flowplan läuft darin als UID 1000 (Benutzer `node`) oder, als root gestartet, als der Benutzer aus `PUID`/`PGID` {since=0.10.0} – nie als root ([Volume-Rechte](/coolify-and-proxy#volume-rechte)).

## Erster Start

::: steps

1. `https://flowplan.example.com/api/health` aufrufen – die Antwort ist `200` mit `"status":"ok"`.
2. Die Adresse im Browser öffnen: Eine neue Instanz bietet **Konto erstellen** an. Dieses erste Konto verwaltet die Instanz. Ist die Adresse aus dem Internet erreichbar, setze vorher `FLOWPLAN_SETUP_TOKEN` und lege das Konto über `/register?setup=<token>` an – sonst könnte dir jemand zuvorkommen ([Anmeldung](/sign-in#e-mail-und-passwort)). (Mit Single Sign-on: **Mit SSO anmelden**; Admin ist, wer in der Gruppe aus `OIDC_ADMIN_GROUP` ist.)
3. Unter **Einstellungen → Instanz** Instanzname, Upload-Grenze, Registrierung und die [weiteren Einstellungen](/administration) setzen.

:::

**Umzug oder Neuinstallation?** Statt des ersten Kontos bietet der Einrichtungsbildschirm **Aus Sicherung wiederherstellen**: eine Sicherungsdatei hochladen oder die neueste Sicherung aus S3 oder per SFTP holen, verschlüsselte mit dem Schlüssel der alten Instanz. Danach meldest du dich mit den Konten der Sicherung an ([Beim Einrichten wiederherstellen](/restore#beim-einrichten-wiederherstellen)). Für einen Umzug von einer laufenden Instanz gibt es außerdem [Instanz umziehen](/move-instance).

> [!WARNING]
> Mit SQLite läuft **genau eine Instanz**. Mehrere Replikate würden dieselbe SQLite-Datei beschreiben. Nicht einfach horizontal skalieren; bei Updates den alten Container vor dem neuen stoppen. Mehrere Instanzen gehen nur im [Cluster-Modus](/cluster) mit PostgreSQL, Redis und S3.

## Ohne HTTPS

Nur zum Ausprobieren: Flowplan läuft auch unter einer reinen `http://`-Adresse, etwa `APP_URL=http://192.168.1.20:3000` im eigenen Netz. `APP_URL` muss dann genau diese Adresse sein – mit `http://` und Port.

Die Anmeldeseite und **Einstellungen → Instanz → Name & Version** zeigen dann den Hinweis „Diese Instanz läuft ohne HTTPS“. Für einen Test ist das in Ordnung, für den echten Betrieb nicht:

- **Passwörter gehen unverschlüsselt durchs Netz** – jeder im selben Netz kann sie mitlesen.
- **Passkeys, die Offline-Kopie, Push sowie Kamera, Mikrofon und Zwischenablage** gibt es im Browser nur über HTTPS. Flowplan blendet sie dann aus oder sagt, warum sie fehlen.
- **Die Apps für iPhone, iPad und Android** verbinden sich ohne HTTPS nur mit einer Instanz im lokalen Netz (z. B. `http://192.168.1.20:3000`, `http://nas` oder `http://nas.local`) und warnen vorher. Auf iPhone und iPad gehen `.lan`- oder `.home.arpa`-Namen nicht – dort die IP-Adresse eintragen. Siehe [Instanz im eigenen Netz ohne HTTPS](/app-network#instanz-im-eigenen-netz-ohne-https).
- Cookies tragen kein `Secure`-Kennzeichen, und der Browser stuft Anfragen nicht auf HTTPS hoch.

Unter `http://localhost` oder `http://127.0.0.1` auf dem eigenen Rechner erscheint kein Hinweis: Browser behandeln diese Adressen wie eine sichere Verbindung.

Für den echten Betrieb einen Reverse Proxy mit Zertifikat davorsetzen (siehe [Coolify und Reverse Proxy](/coolify-and-proxy)) und `APP_URL` auf die `https://`-Adresse umstellen. Mit Caddy reichen zwei Zeilen; Caddy holt das Zertifikat selbst.

> [!NOTE]
> Bis 0.8.0 verlangte Flowplan HTTPS stillschweigend: Unter einer `http://`-Adresse fehlten Gestaltung und Skripte, und das Registrierungsformular blieb einfach stehen. Das ist behoben – Formulare mit Passwort senden außerdem nie mehr Zugangsdaten in der Adresszeile.

## Aktualisieren

Wie du Flowplan auf eine neue Version bringst – von Hand, mit dem passenden Image-Tag, mit einer Sicherung davor oder automatisch mit Watchtower, Diun oder Coolify –, steht auf der Seite [Flowplan aktualisieren](/updates). Kurz, im Ordner mit der `compose.yaml`:

```bash
docker compose pull
docker compose up -d
```

## Kubernetes (Helm)

Das Chart liegt im Repository unter [`deploy/helm/flowplan`](https://github.com/yannicschuller/flowplan/tree/main/deploy/helm/flowplan). Standardmäßig läuft Flowplan dort als **genau ein Pod** (SQLite) mit einem Volume für `/app/data`; Updates ersetzen den Pod mit kurzer Unterbrechung (Strategie `Recreate`). Das Chart installiert die Flowplan-Version seiner `appVersion`; eine andere wählst du mit `--set image.tag=…`. Alles Weitere – mehrere Pods, Umzug von SQLite, Updates, Sicherungen, Fehlersuche – steht auf der Seite [Kubernetes](/kubernetes). {since=0.10.0}

```bash
kubectl create namespace flowplan
kubectl -n flowplan create secret generic flowplan-env \
  --from-literal=FLOWPLAN_ENCRYPTION_KEY="$(openssl rand -base64 32)"
helm install flowplan deploy/helm/flowplan -n flowplan \
  --set appUrl=https://flowplan.example.org \
  --set existingSecret=flowplan-env \
  --set ingress.enabled=true \
  --set ingress.hosts[0].host=flowplan.example.org
```

- OIDC, SMTP und S3 setzt du über `oidc.*`, `smtp.*` und `s3.*`; Geheimnisse nur im `existingSecret` (Schlüssel = Namen der [Umgebungsvariablen](/configuration)) – als Wert nimmt das Chart keine. {since=0.10.0} Weitere Variablen über `env`.
- `appUrl` ist Pflicht (oder kommt aus dem ersten Ingress-Host).
- Das Chart erzeugt einen zufälligen `FLOWPLAN_SETUP_TOKEN` im Secret `flowplan-setup` (bleibt bei Upgrades erhalten; ein eigenes Secret mit `setupToken.existingSecret`). {since=0.10.0} Das erste Konto legst du über den Einrichtungslink an, den `helm install` am Ende ausgibt: `https://flowplan.example.org/register?setup=<token>`, den Token liest `kubectl -n flowplan get secret flowplan-setup -o jsonpath='{.data.FLOWPLAN_SETUP_TOKEN}' | base64 -d`.
- Ein Block- oder lokales Volume verwenden, kein NFS (SQLite).
- Health-Checks laufen über `/api/health`; der Pod läuft als Nutzer 1000 ohne zusätzliche Rechte auf einem schreibgeschützten Root-Dateisystem. {since=0.10.0} `helm test flowplan` prüft die Erreichbarkeit.
- Das Volume bleibt beim Deinstallieren erhalten.
- Aktualisieren: im Repository `git pull`, dann `helm upgrade flowplan deploy/helm/flowplan -n flowplan -f my-values.yaml`.

Alle Werte erklärt das README des Charts. Mehrere Pods mit PostgreSQL, Redis und S3 (`cluster.enabled=true`): siehe [Cluster-Modus](/cluster#kubernetes-helm). Die Datenbankrolle in `DATABASE_URL` sollte dabei die Datenbank besitzen, aber kein Superuser sein ([Rolle ohne Superuser-Rechte](/postgresql#rolle-ohne-superuser-rechte)).

## Ohne Docker

{since=0.12.3} Node.js 24 oder neuer (das Image nutzt Node 26):

```bash
npm ci
npm run build
FLOWPLAN_DATA_DIR=/var/lib/flowplan npm start
```

Für die lokale Entwicklung reicht `npm run dev`. Der Entwicklungsmodus bietet zusätzlich **Lokalen Arbeitsbereich öffnen** an, ein gemeinsames Beispielkonto; im Produktionsmodus gibt es diesen Zugang nicht.

## Weiter

- [Konfiguration](/configuration): alle Umgebungsvariablen.
- [Coolify und Reverse Proxy](/coolify-and-proxy): Betrieb hinter Traefik, Coolify oder Pangolin.
- [Instanz umziehen](/move-instance): auf einen anderen Server, mit Beispiel für Hetzner Cloud.
- [PostgreSQL](/postgresql) und [Cluster-Modus](/cluster): für größere Teams.

Wenn du Hilfe bei Einrichtung, SSO oder Migration möchtest oder Flowplan lieber von uns betreiben lässt: [Leistungen für Unternehmen](https://billing.flowplan.org/unternehmen).
