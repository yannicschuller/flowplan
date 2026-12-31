---
keywords: S3_BUCKET, DATABASE_URL, FLOWPLAN_ENCRYPTION_KEY, Impressum, Datenschutz, Variablen
---

# Konfiguration: Speicher, Datenbank und Sicherheit

Die Umgebungsvariablen für S3 und Datenbanksicherung, PostgreSQL und Cluster, Verschlüsselung, gespeicherte Geheimnisse, Instanzumzug und Rechtliches.

## S3 und Datenbanksicherung

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `S3_BUCKET` | *leer* | Schaltet S3 ein. Ohne diese Variable bleibt alles lokal. |
| `S3_ENDPOINT` | AWS | API-Adresse des Speichers, z. B. `http://minio:9000`. |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | – | Zugangsschlüssel mit Lese- und Schreibrecht auf den Bucket. |
| `S3_REGION` | `us-east-1` | Region. Garage verlangt seinen eigenen Wert (oft `garage`). |
| `S3_PREFIX` | `flowplan` | Ordner im Bucket; Dateien unter `<Präfix>/uploads/`, Datenbank unter `<Präfix>/db/`. |
| `S3_LOCAL_CACHE` | *leer* | Nur einen Teil der Dateien auf diesem Server halten, z. B. `2GB` oder `500MB`: darüber werden die am längsten nicht benutzten, im Bucket bestätigten Dateien lokal entfernt und bei Bedarf wieder geholt ([Details](/storage-and-backups#nur-einen-teil-der-dateien-lokal-halten)). Leer: alle Dateien bleiben lokal. Ohne `S3_BUCKET` ignoriert; betrifft nie die Datenbank. {since=0.11.0} |
| `S3_LOCAL_CACHE_MAX_AGE` | *leer* | Lokale Kopien entfernen, die so lange nicht benutzt wurden, z. B. `7d` oder `24h` (`m`, `h`, `d`, `w`). Gilt allein oder zusammen mit `S3_LOCAL_CACHE`, unter denselben Bedingungen ([Details](/storage-and-backups#nur-einen-teil-der-dateien-lokal-halten)). Leer: keine Zeitgrenze. {since=0.17.1} |
| `FLOWPLAN_LITESTREAM` | an | `off`: nur Dateien spiegeln, Datenbank nicht sichern. |
| `FLOWPLAN_LITESTREAM_LOG_LEVEL` | `info` | Wie viel Litestream ins Log schreibt: `debug`, `info`, `warn` oder `error`. `warn` lässt die Routinezeilen jeder Verdichtung weg und behält Warnungen und Fehler. {since=0.11.0} |
| `FLOWPLAN_LITESTREAM_AUTOHEAL` | an | `off`: eine [hängende Litestream-Replik](/restore#litestream-zustand-reparieren) nur melden, nicht beim nächsten Neustart von selbst neu aufbauen. {since=0.10.0} |
| `LITESTREAM_SSE_C_KEY` | *leer* | Optional: der Speicheranbieter verschlüsselt die Litestream-Kopie (SSE-C, 32 Bytes base64, nur über https und bei Anbietern, die SSE-C können). |

Details: [Speicher, S3 und Sicherung](/storage-and-backups).

## Datenbank und Cluster

Ohne diese Variablen nutzt Flowplan SQLite in einem Container. Kommentiert stehen sie auch in der [`.env.example`](https://github.com/yannicschuller/flowplan/blob/main/.env.example). Alle Werte mit Standard und Erklärung stehen unter [PostgreSQL](/postgresql#variablen) und [Cluster-Modus](/cluster#weitere-variablen).

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `DATABASE_URL` | *leer* | `postgres://…` schaltet auf PostgreSQL um. Die Rolle darin sollte die Datenbank besitzen, aber kein Superuser sein ([PostgreSQL](/postgresql#rolle-ohne-superuser-rechte)). |
| `FLOWPLAN_PG_SCHEMA`, `FLOWPLAN_PG_POOL`, `FLOWPLAN_PG_*_TIMEOUT` | `public`, `10`, … | Schema, Verbindungen je Instanz und Zeitlimits. |
| `FLOWPLAN_PG_PREPARE` | an | `off`: Abfragen ohne Namen statt benannter Prepared Statements – für PgBouncer im Modus `transaction` ohne `max_prepared_statements`. |
| `DATABASE_SESSION_URL` | `DATABASE_URL` | Direkte Verbindung (oder Pool im Modus `session`) für Benachrichtigungen, die Leitung im Cluster und `pg_dump`/`pg_restore`, wenn `DATABASE_URL` auf PgBouncer im Modus `transaction` zeigt. |
| `FLOWPLAN_BACKUP_FORMAT` | `pg_dump` | `sqlite`: geplante Sicherungen auf PostgreSQL im portablen SQLite-Format. |
| `FLOWPLAN_CLUSTER` | *leer* | `1`: mehrere Instanzen; verlangt `DATABASE_URL`, `REDIS_URL`, `S3_BUCKET`, `FLOWPLAN_ENCRYPTION_KEY` (oder `FLOWPLAN_SECRETS_KEY`) und `WEB_PUSH_PUBLIC_KEY`/`WEB_PUSH_PRIVATE_KEY`. |
| `REDIS_URL` | *leer* | Redis für den Cluster-Modus, `redis://…` oder `rediss://…`. |
| `FLOWPLAN_READY_REQUIRE` | alle | Welche Prüfungen über `/api/health/ready` entscheiden. |

## Verschlüsselung

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `FLOWPLAN_ENCRYPTION_KEY` | *leer* | 32 Bytes, base64 (`openssl rand -base64 32`). Verschlüsselt Dateien im Bucket, geplante Sicherungen, Markdown-Exporte und die Instanzsicherung. Ohne Schlüssel ändert sich nichts. |
| `FLOWPLAN_ENCRYPTION_KEY_FILE` | *leer* | Statt der Variablen: Pfad zu einer Datei mit dem Schlüssel (Docker-Secret). |
| `FLOWPLAN_ENCRYPTION_KEY_PREVIOUS` | *leer* | Frühere Schlüssel, durch Komma getrennt – nur zum Lesen nach einem Schlüsselwechsel. |

Details: [Verschlüsselung](/storage-encryption#verschluesselung).

## Gespeicherte Geheimnisse

Schlüssel von KI-Anbietern, die Schlüssel der Authenticator-Apps ([Zwei-Faktor-Anmeldung](/sign-in#zwei-faktor-anmeldung)) die Zugangstokens des [Git-Exports der Bereiche](/markdown-git-export#git-export-eines-bereichs) und die Tokens der [Chat-Apps](/notifications#chat-apps) speichert Flowplan nur verschlüsselt (AES-256-GCM, an ihren Platz gebunden). Der Schlüssel dafür kommt, in dieser Reihenfolge, aus:

| Quelle | Bedeutung |
| --- | --- |
| `FLOWPLAN_ENCRYPTION_KEY` | Wenn gesetzt, verschlüsselt er auch die gespeicherten Geheimnisse. |
| `FLOWPLAN_SECRETS_KEY` / `FLOWPLAN_SECRETS_KEY_FILE` | Ein eigener Schlüssel nur dafür: 32 Bytes, base64 oder hex (`openssl rand -base64 32`), oder Pfad zu einer Datei (Docker-Secret). |
| `secrets.key` im Datenordner | Ohne die beiden Variablen legt Flowplan diese Datei beim ersten Bedarf selbst an (nur für den Besitzer lesbar). |

> [!IMPORTANT]
> Die Instanzsicherung enthält `secrets.key` bewusst nicht – sie gehört nicht neben die Daten, die sie schützt. Sichere die Datei getrennt oder setze den Schlüssel als Variable. Fehlt er nach einer Wiederherstellung, geben Admins und Nutzer ihre KI-Schlüssel und Chat-App-Tokens neu ein, und für die Zwei-Faktor-Anmeldung helfen Wiederherstellungscodes oder ein Zurücksetzen durch die Administration.
> Das [Umzugswerkzeug](/move-instance) nimmt `secrets.key` dagegen mit, denn es zieht die ganze Instanz um.

## Instanzumzug

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `FLOWPLAN_MOVE_ALLOW_PRIVATE` | *leer* | Auf der **neuen** Instanz: `true` erlaubt, eine Instanz unter einer internen Adresse (LAN, VPN, `localhost`) und über `http://` zu übernehmen – etwa einen Heimserver. Ohne diese Variable nur öffentliche HTTPS-Adressen. Nach dem Umzug wieder entfernen. |

Details: [Instanz umziehen](/move-instance).

## Rechtliches und Oberfläche

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `IMPRINT_URL` | *leer* | Link zum Impressum, z. B. `https://example.com/impressum`. Erscheint auf der Anmeldeseite, unter öffentlichen Seiten (geteilte Seiten, Formulare, Kundenanfragen, Terminbuchung, Meeting-Links, Vorlagengalerie) und im Hilfe-Menü (**?**) unten in der Seitenleiste, auf dem Telefon im Menü des Arbeitsbereichs – nur, wenn gesetzt. |
| `PRIVACY_URL` | *leer* | Link zur Datenschutzerklärung, an denselben Stellen und ebenfalls nur, wenn gesetzt. |
| `FLOWPLAN_SOURCE_URL` | GitHub-Repository von Flowplan | Adresse des Quellcodes, der auf dieser Instanz läuft (http oder https). Die AGPL-3.0 verlangt: Wer eine **veränderte** Fassung für andere betreibt, bietet ihnen deren Quellcode an (§ 13). Gesetzt, verlinken **Einstellungen → Über Flowplan** und die Anmeldeseite (Fußzeile „Quellcode“) diese Adresse statt `github.com/yannicschuller/flowplan`; der Commit ist dann nicht mehr auf GitHub verlinkt. |
| `DRAWIO_URL` | leer (mitgeliefertes draw.io) | Leer: das draw.io, das Flowplan mitbringt, unter `/drawio/` der eigenen Instanz – ohne externen Dienst, auch offline {since=0.11.4}. Sonst die Adresse eines anderen draw.io-Editors für den Block `/drawio`, z. B. ein eigener Container `jgraph/drawio` oder `https://embed.diagrams.net`. Nur https (http nur für `localhost`); ein ungültiger Wert schaltet draw.io aus. Beim Ansehen wird draw.io nie geladen. |
| `FLOWPLAN_DRAWIO_DIR` | `vendor/drawio` im App-Ordner (Image: `/app/vendor/drawio`) | Ordner der draw.io-Kopie, die Flowplan bei leerem `DRAWIO_URL` unter `/drawio/` ausliefert – nur für eigene Builds, die sie woanders ablegen. {since=0.11.4} |
| `FLOWPLAN_HIDE_SPONSOR` | `false` | `true` blendet unter **Einstellungen → Über Flowplan** nur den Teil **Flowplan unterstützen ♥** (Link zu GitHub Sponsors) aus. Lizenz und Quellcode bleiben immer sichtbar. In den Apps für iPhone, iPad und Android ist der Link unabhängig davon nie zu sehen; in Browsern und der Desktop-App schon. |
| `FLOWPLAN_INSTALL_METHOD` | erkannt | Wie diese Instanz installiert ist, für **Für Bug-Report kopieren** unter **Einstellungen → Über Flowplan** (nur Admins, [Fehlersuche](/troubleshooting#was-in-einen-fehlerbericht-gehoert)) {since=0.12.2}: freier Text wie `docker-compose`, `coolify`, `kubernetes`, `helm`, `yunohost`, `casaos` oder `bare-metal`, höchstens 40 Zeichen; Wörter, die wie ein Hostname, eine IP-Adresse, eine URL oder eine E-Mail-Adresse aussehen, fallen weg. Ohne sie erkennt Flowplan Kubernetes, Docker, Podman oder keinen Container. Die `compose.yaml` und das Helm-Chart setzen `docker-compose` und `helm`. |

## Eigene Adresse für öffentliche Seiten {since=0.13.0}

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `PUBLIC_PAGES_URL` | *leer* | Optional: eine zweite Adresse für öffentliche Seiten, z. B. `https://share.example.org` – veröffentlichte Seiten, Links aus dem Reiter **Links**, öffentliche Formulare, [Buchungsseiten](/appointments) {since=0.17.0} und **Inhalt melden**. `APP_URL` bleibt die Adresse der App. |
| `APP_ALIASES` | *leer* | Optional: weitere Adressen, unter denen die ganze App erreichbar ist, durch Kommas getrennt, z. B. `https://team-a.example.org,https://team-b.example.org` – für [Domain-Profile](/workspace-appearance#branding-der-instanz). Änderungen nimmt Flowplan von dort nur an, wenn sie an genau diese Adresse gehen; Passkeys und SSO funktionieren nur an `APP_URL`, Links in E-Mails führen zu `APP_URL`. {since=0.15.0} |

Stellt jemand eine Phishing-Seite auf eine öffentliche Seite, sperren Browser und Filter den Host, auf dem sie liegt. Mit einer eigenen Adresse für öffentliche Seiten ist das dieser Host – nicht die App, in der sich deine Leute anmelden. Beide Adressen erreichen denselben Container; Flowplan unterscheidet sie am Hostnamen. Ist sie gesetzt:

- Jede öffentliche Adresse wird damit gebaut: im Teilen-Dialog, bei Formularlinks und QR-Codes, in Linkvorschauen und Meldungen.
- Unter der öffentlichen Adresse antworten nur öffentliche Pfade: `/share/…`, `/forms/…`, `/report` und was sie brauchen. Ihre Startseite und jeder Pfad der App (Anmeldung, Einstellungen) leiten zu `APP_URL` weiter; die übrige API antwortet mit 404.
- Unter der öffentlichen Adresse gibt es keine Anmeldung: Das Sitzungscookie der App wird dort weder gelesen noch gesetzt. Nur das Entsperren passwortgeschützter Links und die Sprache bleiben.
- Alte `/share/…`-Links und `/report` unter der App-Adresse leiten (308) zur öffentlichen Adresse weiter. Formulare nur für Mitglieder bleiben unter der App-Adresse, die die Sitzung hat; öffentliche ziehen um.
- **In meinen Arbeitsbereich kopieren** führt zur App-Adresse; **In Flowplan lernen** gibt es dort nicht, wie bei einer eigenen Domain.
- [Eigene Domains für Veröffentlichungen](/publishing#eigene-domain) funktionieren wie bisher.

::: steps

1. Flowplan auf 0.13.0 oder neuer aktualisieren.
2. Die öffentliche Domain auf den Server zeigen lassen und im Proxy anlegen, mit demselben Ziel wie die App (unten).
3. `PUBLIC_PAGES_URL=https://share.example.org` setzen und Flowplan neu starten. `APP_URL` bleibt, wie sie ist.
4. Einen alten `/share/…`-Link unter der App-Adresse öffnen: Er sollte unter der öffentlichen Adresse landen.

:::

Der Proxy muss den ursprünglichen `Host`-Header weitergeben (Pangolin, Traefik, Caddy und Coolify tun das von selbst; nginx braucht `proxy_set_header Host $host;`). Ohne ihn kann Flowplan die beiden Adressen nicht unterscheiden.

**Coolify:** Im Feld **Domains** der Anwendung beide Adressen mit Komma getrennt eintragen, z. B. `https://app.example.org,https://share.example.org`; Coolify holt für beide Zertifikate. Dann die Variable setzen und neu deployen.

**nginx, Caddy, Traefik:** ein zweiter Server-Block, eine zweite Site oder ein zweiter Router für die öffentliche Domain, der an denselben Container auf Port 3000 weiterleitet, mit eigenem Zertifikat. Caddy: `app.example.org, share.example.org { reverse_proxy flowplan:3000 }`. Traefik: ``Host(`app.example.org`) || Host(`share.example.org`)`` am selben Service.

**Pangolin:**

::: steps

1. Unter **Resources** eine zweite **HTTPS-Ressource** für die öffentliche Domain anlegen, z. B. `share.flowplan.org`.
2. Als Ziel dieselbe Site und `http://<container>:3000` wie bei der Ressource der App wählen – ohne Match-Pfad, ohne Pfad-Umschreibung.
3. **Authentifizierung** für sie ausschalten und keine Zugriffsregeln anlegen: Besucher kommen ohne Konto.
4. DNS: nur nötig, wenn die Domain nicht in Pangolin verwaltet wird – dann auf den Pangolin-Server zeigen lassen.
5. Keinen eigenen Host-Header setzen, der die öffentliche Domain durch die der App ersetzt: Flowplan braucht die öffentliche Domain im `Host`.

:::
