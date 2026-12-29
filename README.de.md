<div align="center">

<h1>
  <a href="https://flowplan.org">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/logo-dark.svg">
      <img src=".github/assets/logo-light.svg" alt="Flowplan" width="300">
    </picture>
  </a>
</h1>

🇩🇪 **Deutsch** · 🇬🇧 [English](README.md)

**Open-Source-Alternative zu Notion und Confluence** – Dokumente, Datenbanken, Whiteboards und ein tägliches Journal für Teams, selbst gehostet in einem Container oder gehostet in Deutschland.

### [Demo](https://flowplan.org/de/demo) · [Doku](https://docs.flowplan.org/de) · [Installieren](https://docs.flowplan.org/de/installation)

[![CI](https://github.com/yannicschuller/flowplan/actions/workflows/ci.yml/badge.svg)](https://github.com/yannicschuller/flowplan/actions/workflows/ci.yml)
[![Docker-Image](https://github.com/yannicschuller/flowplan/actions/workflows/docker.yml/badge.svg)](https://github.com/yannicschuller/flowplan/pkgs/container/flowplan)
[![Release](https://img.shields.io/github/v/release/yannicschuller/flowplan?color=3b3fd8)](https://github.com/yannicschuller/flowplan/releases)
[![Status](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fyannicschuller%2Fflowplan-status%2Fstatus-data%2Fbadge.json&cacheSeconds=300)](https://status.flowplan.org)
[![Lizenz: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-3b3fd8.svg)](LICENSE)
<br>
[![Sterne](https://img.shields.io/github/stars/yannicschuller/flowplan?color=3b3fd8)](https://github.com/yannicschuller/flowplan/stargazers)
[![Discord](https://img.shields.io/badge/Discord-Community-5865F2?logo=discord&logoColor=white)](https://discord.gg/bCEdB6MPrR)
[![Sponsor](https://img.shields.io/github/sponsors/yannicschuller?logo=githubsponsors&label=sponsor&color=ea4aaa)](https://github.com/sponsors/yannicschuller)

<br>

<img src=".github/assets/readme/hero.gif" alt="Schreiben in einer Seite mit dem Slash-Menü – eine Überschrift und eine Checkliste –, während ein Kollege mitschreibt; eine Datenbank wechselt von Tabelle zu Board zu Kalender; ein Whiteboard mit Haftnotizen und Verbindern" width="100%">

[Website](https://flowplan.org) · [Gehostete Version](https://app.flowplan.org) · [Discord](https://discord.gg/bCEdB6MPrR) · [Änderungen](CHANGELOG.md)

<sub>Die Aufnahme zeigt die englische Oberfläche; Flowplan gibt es auch auf Deutsch.</sub>

</div>

## Inhalt

- [Auf einen Blick](#auf-einen-blick)
- [Schnellstart](#schnellstart) · [Bereitstellen](#bereitstellen)
- [Funktionen](#funktionen) · [Screenshots](#screenshots) · [Flowplan im Vergleich](#flowplan-im-vergleich) · [Datenschutz von Grund auf](#datenschutz-von-grund-auf)
- Genauer hingeschaut: [Schreiben](#schreiben-und-denken) · [Datenbanken](#ordnen-mit-datenbanken) · [Lernkarten](#lernkarten) · [KI](#ki-optional) · [Whiteboards und Journal](#whiteboards-und-ein-journal) · [Handschrift](#handschrift-und-notizbücher) · [Startseite](#eine-startseite-nach-deinem-geschmack) · [Gemeinsam](#gemeinsam-überall)
- [Für Admins und Integrationen](#für-admins-und-integrationen): [Architektur](#architektur), [Systemanforderungen](#systemanforderungen), [Sicherheit](#sicherheit)
- [Häufige Fragen](#häufige-fragen)
- [Entwicklung](#entwicklung)
- [Community](#community): [Hilf beim Übersetzen](#hilf-beim-übersetzen), [Mitwirkende](#mitwirkende), [Sterne im Verlauf](#sterne-im-verlauf)
- [Flowplan unterstützen](#flowplan-unterstützen)

## Auf einen Blick

- **Alles in einem Seitenbaum** – Dokumente, Datenbanken mit 13 Ansichten, Whiteboards, Notizbücher für Handschrift, ein tägliches Journal, Projekte mit Tickets und Sprints, Umfragen, Workflows, Lernkarten, Chat, Anrufe und Besprechungen.
- **Komplett Open Source** unter der AGPL-3.0 – keine geschlossene Enterprise-Version, keine Funktionen hinter einem Lizenzschlüssel.
- **Ein Container mit SQLite** – nichts weiter zu betreiben, kein externer Suchdienst. Für größere Teams optional [PostgreSQL](https://docs.flowplan.org/de/postgresql) und ein [Cluster](https://docs.flowplan.org/de/cluster) aus mehreren Instanzen. Oder gehostet in Deutschland auf [app.flowplan.org](https://app.flowplan.org).
- **Optionale KI** – standardmäßig aus; Admins schalten sie pro Funktion und Person ein, komplett lokal mit [Ollama](https://ollama.com) oder mit Schlüssel für OpenAI, Anthropic, Gemini oder jeden OpenAI-kompatiblen Dienst. Du bestimmst, welche Seiten sie lesen darf.
- **Datenschutz von Grund auf** – kein Tracking, Rechte bis auf den einzelnen Eintrag, Zwei-Faktor-Anmeldung, Verschlüsselung von Dateien und Sicherungen mit eigenem Schlüssel.
- **Deine Daten bleiben mitnehmbar** – Markdown mit Frontmatter, CSV und ZIP, geplante Exporte nach S3 oder Git, Import aus Notion, Confluence, AFFiNE, AppFlowy, Obsidian, Jira und Trello.

Die Oberfläche gibt es auf Deutsch, Englisch, Spanisch, Französisch, Hindi, Koreanisch, Polnisch, europäischem und brasilianischem Portugiesisch, Russisch sowie vereinfachtem und traditionellem Chinesisch – weitere Sprachen lassen sich als JSON-Kataloge ergänzen ([Hilf beim Übersetzen](#hilf-beim-übersetzen)); die Dokumentation ist auf Deutsch und Englisch.

## Schnellstart

Probier Flowplan mit einem einzigen Befehl auf deinem Rechner aus:

```sh
docker run -d --name flowplan -p 3000:3000 -v flowplan:/app/data -e APP_URL=http://localhost:3000 ghcr.io/yannicschuller/flowplan:latest
```

Öffne <http://localhost:3000> und wähle **Konto erstellen** – das erste Konto verwaltet die Instanz. `APP_URL` muss genau die Adresse sein, die du im Browser eintippst: Soll Flowplan von anderen Geräten oder unter einer Domain erreichbar sein, passt du sie an (zum Beispiel `-e APP_URL=https://flowplan.example.com`) und stellst einen Reverse Proxy mit HTTPS davor. Alle Daten liegen im Volume `flowplan`.

<details>
<summary><b>Docker Compose für einen Server</b> – Volume, <code>APP_URL</code> und optional S3</summary>

```yaml
services:
  flowplan:
    image: ghcr.io/yannicschuller/flowplan:latest
    restart: unless-stopped
    ports:
      - "127.0.0.1:3000:3000"   # davor sitzt ein Reverse Proxy mit HTTPS
    environment:
      APP_URL: https://flowplan.example.com
      # Empfohlen: das erste Konto nur über https://flowplan.example.com/register?setup=<token>
      # (openssl rand -hex 24), damit dir niemand beim Einrichten zuvorkommt
      # FLOWPLAN_SETUP_TOKEN: ...
      # Optional: Dateien nach S3 spiegeln und die Datenbank laufend sichern (Litestream)
      # S3_BUCKET: flowplan
      # S3_ENDPOINT: https://s3.example.com
      # S3_REGION: eu-central-1
      # S3_ACCESS_KEY_ID: ...
      # S3_SECRET_ACCESS_KEY: ...
      # Verschlüsselt Dateien im Bucket, Sicherungen und Exporte: openssl rand -base64 32
      # FLOWPLAN_ENCRYPTION_KEY: ...
    volumes:
      - flowplan-data:/app/data

volumes:
  flowplan-data:
```

`docker compose up -d`, dann deine Domain öffnen. Single Sign-on, E-Mail und alle anderen Einstellungen sind ebenfalls Umgebungsvariablen – siehe [Konfiguration](https://docs.flowplan.org/de/configuration).

</details>

Im Repository liegt außerdem eine fertige [`compose.yaml`](compose.yaml) mit Beispielkonfiguration:

```sh
curl -O https://raw.githubusercontent.com/yannicschuller/flowplan/main/compose.yaml
curl -o .env https://raw.githubusercontent.com/yannicschuller/flowplan/main/.env.example
# .env anpassen: mindestens APP_URL (optional OIDC_* und SMTP_*)
docker compose up -d
```

- **Lokale KI (optional):** `docker compose --profile ai up -d` startet Ollama neben Flowplan; `OLLAMA_URL=http://ollama:11434` setzen und unter **Einstellungen → Instanz → KI** ein Modell wählen ([KI](https://docs.flowplan.org/de/ai)).
- **TURN für Anrufe (optional):** `docker compose --profile calls up -d` startet coturn; `TURN_SECRET` und `TURN_URLS` setzen, damit Anrufe auch hinter strengen Firewalls verbinden ([Anrufe](https://docs.flowplan.org/de/calls)).
- **Medienserver für Anrufe (optional):** dasselbe Profil startet LiveKit und ein lokales Whisper; mit `LIVEKIT_URL`, `LIVEKIT_API_KEY` und `LIVEKIT_API_SECRET` haben Anrufe bis zu 100 Personen (`CALLS_MAX_PARTICIPANTS`), Webinare und Breakout-Räume und – mit `--profile recording` (LiveKit Egress) – Aufzeichnungen mit Transkript und KI-Zusammenfassung ([Medienserver](https://docs.flowplan.org/de/media-server)).
- **Kubernetes:** das Helm-Chart, mit jedem Release (ab 0.15.0) veröffentlicht als `oci://ghcr.io/yannicschuller/charts/flowplan`: `helm upgrade --install flowplan oci://ghcr.io/yannicschuller/charts/flowplan --version <version>`. Quellen und Werte in [`deploy/helm/flowplan`](deploy/helm/flowplan/README.md) (ein Pod mit Volume, wie SQLite es braucht; mehrere Pods im [Cluster-Modus](https://docs.flowplan.org/de/cluster#kubernetes-helm)).
- **Single Sign-on:** beim OIDC-Anbieter einen vertraulichen Web-Client mit der Weiterleitungsadresse `https://<deine-domain>/api/auth/callback` anlegen ([Anmeldung](https://docs.flowplan.org/de/sign-in)).

- **Größere Teams:** Statt SQLite kann Flowplan [PostgreSQL](https://docs.flowplan.org/de/postgresql) nutzen (mit `pgvector` für die semantische Suche) – und mit PostgreSQL, Redis und S3 mehrere Instanzen hinter einem Load Balancer im [Cluster-Modus](https://docs.flowplan.org/de/cluster). Eine bestehende Instanz [wechselt zwischen SQLite und PostgreSQL](https://docs.flowplan.org/de/database-migration) in beide Richtungen; welcher Aufbau zu wie vielen Personen passt, steht unter [Dimensionierung](https://docs.flowplan.org/de/sizing). Für **Hochverfügbarkeit** laufen zwei Server aktiv/passiv oder mehrere Instanzen im Cluster-Modus hinter einem Load Balancer – [Hochverfügbarkeit](https://docs.flowplan.org/de/high-availability) beschreibt beides, mit einem vollständigen Beispiel für Hetzner in [`deploy/compose/hetzner`](deploy/compose/hetzner).

Alle Daten liegen im Volume unter `/app/data`. Mit SQLite läuft pro Datenverzeichnis **genau ein** Container.

<details>
<summary><b>Images und automatisches Ausrollen</b></summary>

Das Image liegt in der GitHub Container Registry für `linux/amd64` und `linux/arm64`:

```
ghcr.io/yannicschuller/flowplan:latest     # das neueste Release
ghcr.io/yannicschuller/flowplan:1.2.3      # ein festes Release (auch :1.2 und :1)
ghcr.io/yannicschuller/flowplan:beta       # der aktuelle Entwicklungsstand, nicht für den Betrieb
```

Images entstehen bei einem Release, `:beta` außerdem bis zu dreimal am Tag (8, 13 und 21 Uhr Berliner Zeit), wenn sich `main` geändert hat und die Prüfungen grün sind. Von Hand: **Actions → Docker image → Run workflow** baut `:beta` aus dem gewählten Branch (mit einer Version baut es stattdessen dieses Release neu). Zwei Coolify-Ressourcen können den Images automatisch folgen, über die Secrets der Umgebung `production` und `COOLIFY_TOKEN` (API-Token mit Deploy-Recht): eine Beta-Instanz mit dem `:beta`-Image (`COOLIFY_BETA_WEBHOOK`, ihr Deploy-Webhook) wird bei jedem Beta-Build ausgerollt, eine Produktiv-Instanz mit `:latest` (`COOLIFY_WEBHOOK`) bei jedem Release. Ein Release, das neuer als das aktuelle `:beta` ist, wird auch `:beta`; die Beta-Instanz nimmt es beim nächsten Ausrollen. Siehe [Coolify und Reverse Proxys](https://docs.flowplan.org/de/coolify-and-proxy).

</details>

Mehr in der Dokumentation: [Installation](https://docs.flowplan.org/de/installation) · [Konfiguration](https://docs.flowplan.org/de/configuration) · [Speicher, S3 und Sicherung](https://docs.flowplan.org/de/storage-and-backups) · [Betrieb](https://docs.flowplan.org/de/operations)

## Bereitstellen

Mit einem Klick zur laufenden Instanz unter eigener Adresse – oder mit einem Befehl auf jedem Server:

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/yannicschuller/flowplan)
[![Deploy to DigitalOcean](https://www.deploytodo.com/do-btn-blue.svg)](https://cloud.digitalocean.com/apps/new?repo=https://github.com/yannicschuller/flowplan/tree/main)

```sh
curl -fsSL https://raw.githubusercontent.com/yannicschuller/flowplan/main/deploy/install.sh | sudo bash -s -- flowplan.example.com
```

- **Render** ([`render.yaml`](render.yaml)): das Image mit einer dauerhaften Disk auf `/app/data` – Disks gibt es nur mit einer bezahlten Instanz (Starter oder größer); die Adresse ist die von `onrender.com`, bis du `APP_URL` auf deine Domain setzt.
- **DigitalOcean App Platform** ([`.do/deploy.template.yaml`](.do/deploy.template.yaml)): dort gibt es keine Volumes, deshalb liegen die Daten in einer PostgreSQL-Datenbank, und Uploads brauchen einen Spaces-Bucket (`S3_*`) – ohne ihn gehen Dateien bei jedem Deploy verloren; die Dev-Datenbank hat keine Sicherungen.
- **Jeder Server** mit Ubuntu 24.04 oder Debian 12 (Hetzner, Netcup, IONOS …): [`deploy/cloud-init.yaml`](deploy/cloud-init.yaml) beim Anlegen des Servers als „User Data“ einfügen (darin `FLOWPLAN_DOMAIN=` setzen) oder den Befehl oben auf einem bestehenden Server ausführen – Docker, Caddy mit HTTPS, erzeugte Secrets, Firewall; die Daten bleiben in einem Docker-Volume auf dem Server.

Schritt für Schritt: [Mit einem Klick bereitstellen](https://docs.flowplan.org/de/one-click-deploy).

## Funktionen

<table>
  <tr>
    <td width="33%" valign="top">📝 <b><a href="https://docs.flowplan.org/de/documents">Dokumente</a></b><br>Ein Block-Editor mit <code>/</code>-Menü, Markdown-Kürzeln, Formeln, Mermaid, Fußnoten und Versionsverlauf.</td>
    <td width="33%" valign="top">🗂️ <b><a href="https://docs.flowplan.org/de/databases">Datenbanken und Ansichten</a></b><br>27 Eigenschaftstypen mit Relationen und Formeln – als Tabelle, Board, Kalender, Zeitleiste, Galerie, Diagramm und mehr.</td>
    <td width="33%" valign="top">🧩 <b><a href="https://docs.flowplan.org/de/whiteboards">Whiteboards</a></b><br>Haftnotizen, Verbinder, Mindmaps und Formenbibliotheken – und Server-<a href="https://docs.flowplan.org/de/whiteboard-racks">Racks mit Verkabelung</a>.</td>
  </tr>
  <tr>
    <td valign="top">📔 <b><a href="https://docs.flowplan.org/de/journal">Journal</a></b><br>Eine Seite pro Tag mit Vorlagen, Trackern, Monatsrückblick und optionaler PIN-Sperre.</td>
    <td valign="top">🎯 <b><a href="https://docs.flowplan.org/de/projects-and-tickets">Projekte und Sprints</a></b><br>Tickets wie <code>WEB-123</code>, Epics, Sprints mit Burndown, SLA-Fristen, Automationen und Git-Anbindung.</td>
    <td valign="top">📋 <b><a href="https://docs.flowplan.org/de/forms">Formulare und Umfragen</a></b><br>Formulare auf jeder Datenbank und Umfragen mit 19 Fragetypen – jede Antwort ist ein Eintrag.</td>
  </tr>
  <tr>
    <td valign="top">🔎 <b><a href="https://docs.flowplan.org/de/search-and-notifications">Sammlungen und Suche</a></b><br>Volltextsuche mit Texterkennung für PDFs und Office-Dateien; Suchen und Filter als Sammlungen behalten.</td>
    <td valign="top">✨ <b><a href="https://docs.flowplan.org/de/ai">KI, optional</a></b><br>Aus, bis ein Admin sie einschaltet – lokal mit Ollama oder mit deinem eigenen Schlüssel für OpenAI, Anthropic oder Gemini.</td>
    <td valign="top">🔄 <b><a href="https://docs.flowplan.org/de/migrate">Import und Export</a></b><br>Rein aus Notion, Confluence, AFFiNE, AppFlowy, Obsidian, Evernote und mehr; raus als Markdown, CSV, Word oder echtes PDF mit eigenen Vorlagen.</td>
  </tr>
  <tr>
    <td valign="top">📱 <b><a href="https://docs.flowplan.org/de/offline-and-apps">Apps</a></b><br>Eine installierbare Web-App, die offline funktioniert, Desktop-Apps und Apps für iPhone, iPad und Android.</td>
    <td valign="top">🔐 <b><a href="https://docs.flowplan.org/de/sign-in">Sicherheit</a></b><br>SSO mit OIDC, LDAP und SCIM, Zwei-Faktor-Anmeldung, Passkeys und <a href="https://docs.flowplan.org/de/encrypted-spaces">Ende-zu-Ende-verschlüsselte Bereiche</a>.</td>
    <td valign="top">💾 <b><a href="https://docs.flowplan.org/de/storage-and-backups">Selbst hosten und sichern</a></b><br>Ein Container mit SQLite oder PostgreSQL und ein Cluster, laufende Sicherung nach S3 mit Litestream, geplante verschlüsselte Sicherungen, ein Helm-Chart.</td>
  </tr>
  <tr>
    <td valign="top">🧱 <b><a href="https://docs.flowplan.org/de/flowlets">Flowlets</a></b><br>Eigene Blöcke als kleine, abgeschottete Apps: im eingebauten Editor mit Live-Vorschau schreiben, ihre Rechte freigeben oder signierte aus dem Marketplace übernehmen.</td>
    <td valign="top">🤝 <b><a href="https://docs.flowplan.org/de/crm">CRM</a></b><br>Eine Vorlage mit Kontakten, Firmen und Deals, dazu Pipeline, Verlauf an jedem Kontakt, Serienmail und Team-Postfach.</td>
    <td valign="top">📺 <b><a href="https://docs.flowplan.org/de/displays">Displays und Räume</a></b><br>Fernseher und Tablets mit einem Code koppeln, darauf präsentieren und <a href="https://docs.flowplan.org/de/rooms">Besprechungsräume buchen</a>, mit Display an der Tür.</td>
  </tr>
  <tr>
    <td valign="top">📬 <b><a href="https://docs.flowplan.org/de/mail-client">Mail-Client</a></b><br>Deine eigenen Postfächer per IMAP und SMTP, verschlüsselt zwischen Browser und Mailserver; Admins schalten ihn ein.</td>
    <td valign="top">🎨 <b><a href="https://docs.flowplan.org/de/workspace-appearance">Themes</a></b><br>Farben, Schriften, Ecken und Aufbau für Hell und Dunkel, mit Editor und Live-Vorschau.</td>
    <td valign="top">🌐 <b><a href="https://docs.flowplan.org/de/publishing">Veröffentlichen</a></b><br>Eine Seite oder einen ganzen Bereich ins Web stellen, mit Seitenleiste und Suche.</td>
  </tr>
  <tr>
    <td valign="top">💬 <b><a href="https://docs.flowplan.org/de/chat">Chat und Anrufe</a></b><br>Kanäle, Direktnachrichten und Threads, Audio- und Videoanrufe mit geteiltem Bildschirm und Untertiteln – mit Medienserver auch große Runden, Webinare und Aufzeichnungen.</td>
    <td valign="top">📅 <b><a href="https://docs.flowplan.org/de/scheduled-meetings">Besprechungen und Kalender</a></b><br>Einladungen mit Agenda und Protokoll, ein Raster zum Finden eines Termins, Gastlinks und deine eigenen Kalender aus Google, Microsoft 365, CalDAV oder vom Gerät.</td>
    <td valign="top">📊 <b><a href="https://docs.flowplan.org/de/dashboards">Dashboards</a></b><br>Kennzahlen, Diagramme, Datenbankansichten und Flowlets als Kacheln – selbst angeordnet oder von der KI aus einer Beschreibung vorgeschlagen.</td>
  </tr>
  <tr>
    <td colspan="3" valign="top">🔀 <b><a href="https://docs.flowplan.org/de/workflows">Workflows</a></b><br>Abläufe aus Knoten auf einer Fläche, ohne Code: ein Auslöser – Eintrag, Seite, Formular, Zeitplan, Erwähnung, Webhook oder E-Mail – dann Bedingungen, Schleifen, Wartezeiten und Freigaben und Aktionen an Einträgen und Seiten, PDFs, Benachrichtigungen, KI und HTTP. Testläufe, Verlauf der Läufe, Versionen, Vorlagen und ein KI-Builder; ein Workflow kann nie mehr als die Person, die ihn aktiviert hat.</td>
  </tr>
</table>

## Screenshots

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme/screenshot-document-dark.png">
        <img src=".github/assets/readme/screenshot-document-light.png" alt="Eine Seite zum Projekt-Kickoff mit Hinweisbox, Erwähnungen der vier Teilnehmenden und Überschriften, links der Seitenbaum">
      </picture>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme/screenshot-database-dark.png">
        <img src=".github/assets/readme/screenshot-database-light.png" alt="Eine Roadmap-Datenbank als Board mit den Spalten Backlog, Planned, In progress und Done">
      </picture>
    </td>
  </tr>
  <tr>
    <td><b>Dokumente</b> – ein Projekt-Kickoff mit Hinweisbox, Erwähnungen, Entscheidungstabelle und Links zur Roadmap.</td>
    <td><b>Datenbanken</b> – dieselbe Roadmap als Tabelle, Board, Kalender und Zeitleiste.</td>
  </tr>
  <tr>
    <td>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme/screenshot-whiteboard-dark.png">
        <img src=".github/assets/readme/screenshot-whiteboard-light.png" alt="Ein Whiteboard zum Brainstorming: zwei Rahmen mit Haftnotizen und Formen, verbunden durch Verbinder">
      </picture>
    </td>
    <td>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme/screenshot-phone-dark.png">
        <img src=".github/assets/readme/screenshot-phone-light.png" alt="Flowplan auf zwei Telefonen: das Roadmap-Board und das Team-Wiki">
      </picture>
    </td>
  </tr>
  <tr>
    <td><b>Whiteboards</b> – Haftnotizen, Rahmen und Verbinder, live gemeinsam bearbeitet.</td>
    <td><b>Auf dem Telefon</b> – derselbe Arbeitsbereich im Browser oder in den Apps.</td>
  </tr>
</table>

<sub>GitHub zeigt die Screenshots hell oder dunkel, passend zu deinem Design. Die Beispielinhalte sind englisch.</sub>

## Flowplan im Vergleich

Ein fairer Vergleich ist schwer – jedes dieser Werkzeuge kann etwas gut. Das hier ist unsere beste Lesart der Dokumentation der jeweiligen Produkte.

| | Flowplan | Notion | Confluence | AFFiNE | AppFlowy | Outline |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Selbst hostbar** | ✅ | ❌ | ⚠️ nur Data Center, läuft aus¹ | ✅ | ✅ | ✅ |
| **Open Source** | ✅ | ❌ | ❌ | ✅ | ✅ | ⚠️ Quellcode einsehbar |
| **Lizenz** | AGPL-3.0 | proprietär | proprietär | MIT (Community Edition)² | AGPL-3.0 | BSL 1.1 |
| **Funktioniert offline** | ✅³ | ⚠️ Seiten für offline gespeichert | ❌ | ✅ Local-first | ✅ Local-first | ❌ |
| **Datenbanken** | ✅ 13 Ansichten | ✅ | ⚠️ neu, nur Cloud | ⚠️ Datenbank-Blöcke | ✅ | ❌ |
| **Whiteboards** | ✅ | ❌ nur Einbettungen | ✅ Cloud | ✅ Edgeless-Modus | ⚠️ nicht eingebaut, soweit wir wissen | ❌ |
| **Journal** | ✅ | ⚠️ Vorlagen | ⚠️ Vorlagen | ✅ | ⚠️ Vorlagen | ⚠️ Vorlagen |
| **Ende-zu-Ende-Verschlüsselung** | ⚠️ verschlüsselte Bereiche, nur Dokumente⁴ | ❌ | ❌ | ⚠️ nur lokale Daten, soweit wir wissen | ⚠️ Stand unklar | ❌ |
| **Import aus anderen Tools** | ✅ Notion, Confluence, AFFiNE, AppFlowy, Obsidian, Evernote, Google Docs, Microsoft Word, GoodNotes (PDF), Jira, Trello | ✅ | ⚠️ wenige Formate | ✅ Notion, Markdown, HTML | ✅ Notion, Markdown, CSV | ✅ Notion, Confluence, Markdown |
| **Apps (iOS / Android / Desktop)** | ⚠️ Desktop und iOS; Android als APK | ✅ | ⚠️ nur mobil | ⚠️ Desktop; mobile Apps noch neu | ✅ | ⚠️ Desktop; mobil im Browser |
| **Echtzeit-Zusammenarbeit** | ✅ | ✅ | ✅ | ✅ | ✅ mit AppFlowy Cloud | ✅ |

<sub>✅ ja · ⚠️ teilweise · ❌ nein. Stand: November 2026, Korrekturen willkommen – bitte [ein Issue öffnen](https://github.com/yannicschuller/flowplan/issues/new/choose).<br>
¹ Atlassian verkauft keine neuen Server-Lizenzen mehr und hat das Ende von Data Center angekündigt. ² Enterprise-Funktionen unter eigener Lizenz. ³ Dokumente und Einträge; verschlüsselte Seiten und Änderungen an Eigenschaften und Ansichten einer Datenbank brauchen eine Verbindung ([Details](https://docs.flowplan.org/de/offline-and-apps#ohne-verbindung-arbeiten)). ⁴ Inhalte und Dateien werden im Browser verschlüsselt, Seitenstruktur und Mitgliederliste nicht ([Details](https://docs.flowplan.org/de/encrypted-spaces)).</sub>

## Datenschutz von Grund auf

- **Kein Tracking** – keine Analyse- oder Werbe-Cookies, keine Profile. Die Statistiken in der Administration sind reine Zahlen (ohne IP-Adressen, Pfade oder Namen) und bleiben auf deiner Instanz ([Betrieb](https://docs.flowplan.org/de/monitoring#statistik)).
- **Gehostet in Deutschland** – die gehostete Version auf [app.flowplan.org](https://app.flowplan.org) läuft auf Servern in Deutschland. Oder du betreibst Flowplan auf deinem eigenen Server: Es schickt keine Nutzungsdaten irgendwohin, und die Prüfung auf neue Versionen bei GitHub schaltet `FLOWPLAN_UPDATE_CHECK=false` ab.
- **Alles exportierbar** – Markdown mit YAML-Frontmatter, ZIP mit allen Dateien, CSV, HTML/JSON, Word, PDF und EPUB; geplante Exporte nach S3 oder Git ([Import, Export und Versionen](https://docs.flowplan.org/de/import-export-versions)).
- **Open Source unter der AGPL-3.0** – vollständig: keine geschlossene Enterprise-Version, keine Funktionen hinter einem Lizenzschlüssel.

## Schreiben und denken

Ein Block-Editor, der nicht im Weg steht. `/` öffnet das Blockmenü, Markdown-Kürzel funktionieren auch; lange Seiten behalten ihr Inhaltsverzeichnis neben dem Text.

<p align="center"><img src=".github/assets/readme/calculate.webp" alt="Eine Rechnung tippen, das Ergebnis mit Tab übernehmen, einen Term faktorisieren und zwei Vektoren mit ihrer Summe in einem 3D-Graphen zeichnen, der mit der Maus gedreht wird" width="100%"></p>

**Rechnen direkt in den Notizen** – Rechnung und `=` tippen, mit <kbd>Tab</kbd> übernehmen; Terme ausmultiplizieren, faktorisieren oder lösen, Funktionsgraphen und Vektoren in 2D und 3D zeichnen.

<details>
<summary><b>Alles im Editor</b></summary>

- Überschriften, Listen, Aufgaben mit Person und Fälligkeit, Tabellen, Code mit Hervorhebung, Mermaid-Diagramme, KaTeX-Formeln
- Hinweise wie GitHub-Alerts, Aufklapper, bis zu drei Spalten, synchronisierte Blöcke, Einbettungen und Linkkarten – auch Google Maps und Dateien aus deiner Nextcloud
- **Fußnoten**, **Zitate mit Literaturverzeichnis** (DOI, BibTeX, Zotero), im Markdown-Export im Pandoc-Format
- **Seite als Markdown bearbeiten** und in einem Schritt übernehmen
- **Autoren anzeigen** – wer was geschrieben hat, farbig
- Text von rechts nach links für Arabisch, Hebräisch und Persisch
- Sprachnotizen mit Transkription, Fotos markieren, Fokusmodus mit Wortziel
- Versionsverlauf mit Vergleich und Wiederherstellen einzelner Absätze, Druck- und PDF-Layout
- Antworten aus ChatGPT behalten beim Einfügen Formeln, Listen und Tabellen

</details>

## Ordnen mit Datenbanken

Tabelle, Board, Kalender, Timeline, Galerie, Liste, Checkliste, Feed, Diagramm, Formular, Sprints, Lernen und Flowlets auf dieselben Einträge – mit Relationen, Rollups und Formeln.

<p align="center"><img src=".github/assets/readme/board-drag.webp" alt="Eine Karte im Board von Idee nach In Arbeit ziehen; die anderen Karten gleiten an ihren Platz" width="100%"></p>

<table>
  <tr>
    <td width="50%"><img src=".github/assets/readme/timeline.webp" alt="Timeline mit Abhängigkeitspfeilen: ein Balken wird verschoben, die wartenden Einträge rücken mit"></td>
    <td width="50%"><img src=".github/assets/readme/calendar.webp" alt="Kalenderansicht der Projekte-Datenbank"></td>
  </tr>
  <tr>
    <td><b>Timeline</b> – Gantt mit Abhängigkeiten, kritischem Pfad und Nachfolgern, die mitrücken.</td>
    <td><b>Kalender</b> – in Apple, Google oder Outlook abonnieren oder per CalDAV in beide Richtungen.</td>
  </tr>
</table>

<details>
<summary><b>Alles in Datenbanken</b></summary>

- 27 Eigenschaftstypen, darunter Formel, Relation, Rollup und **KI-Eigenschaft**
- Filtergruppen, Sortierung, Gruppen in drei Ebenen, Swimlanes, Berechnungen je Spalte
- **Große Datenbanken bleiben schnell**: Ein Suchindex antwortet auch bei 65.000 Einträgen in Millisekunden, dazu eine Schnellsuche pro Ansicht (alle Spalten oder eine), fixierte Spalten, die bearbeitbar bleiben, Seiten mit 20 bis 200 Einträgen statt endlosem Scrollen und Pfeile zum Blättern durch die Einträge einer Ansicht
- Wiederholungen und Erinnerungen, Eintragsvorlagen, Eintragsseiten mit eigenem Layout, Rechte pro Eintrag
- **Projekte und Tickets** (optional, pro Datenbank): Ticketnummern wie `WEB-123` im Text verlinkt, Unteraufgaben und Epics, Sprints mit Backlog, Burndown und Velocity, Automationen, Status-Workflows, WIP-Limits, Zeiterfassung, Git-Anbindung für GitHub, GitLab und Gitea, Dashboards
- **Umfragen** mit 19 Fragetypen, Bedingungen und Auswertung – jede Antwort ist ein Eintrag
- Import aus CSV und Excel (auch zum **Aktualisieren vorhandener Einträge über eine Schlüsselspalte**), Jira und Trello; Markdown mit YAML-Frontmatter in beide Richtungen (passt zu Obsidian)

</details>

## Lernkarten

Aus jeder Datenbank wird ein Stapel: Flowplan plant die Wiederholungen mit [FSRS](https://github.com/open-spaced-repetition), dem Verfahren von Anki, und jede Person behält ihren eigenen Lernstand.

<p align="center"><img src=".github/assets/readme/study-focus.webp" alt="Fokusmodus des Stapels Zellbiologie: eine Lückentextkarte mit der Zahl der neuen, zu lernenden und fälligen Karten und dem Knopf zum Zeigen der Antwort" width="100%"></p>

<table>
  <tr>
    <td width="50%"><img src=".github/assets/readme/study-overview.webp" alt="Die Lernübersicht: eine Serie von 22 Tagen, die 19 Karten von heute in drei Stapeln und die Statistik aller Stapel"></td>
    <td width="50%"><img src=".github/assets/readme/study-occlusion.webp" alt="Bildverdeckung: vier verdeckte Planeten, der gefragte ist nach dem Zeigen der Antwort als Erde aufgedeckt, darunter die Knöpfe zum Bewerten"></td>
  </tr>
  <tr>
    <td><b>Alle Stapel im Blick</b> – was heute fällig ist, deine Serie und wie viel du behältst.</td>
    <td><b>Bilder verdecken</b> – Teile eines Bildes abdecken und einzeln lernen.</td>
  </tr>
</table>

- **Kartenarten** – Vorder- und Rückseite (auch umgekehrt), Lückentext in Text und Dokumenten, Antwort eintippen, Multiple Choice und verdeckte Bilder mit eigenem Editor
- **Fokusmodus** – Tasten oder Wischen, Rückgängig, Grenzen pro Stapel, eine Übersicht über alle Stapel, ein Widget für die Startseite und die Apps
- **Statistik** – Serie, Heatmap, Vorschau und Behaltensquote; gelernte Karten erscheinen im Journal
- **Dein eigenes Gedächtnismodell** – ab 1.000 Wiederholungen FSRS im Browser an deinen eigenen Verlauf anpassen und sehen, ob es besser vorhersagt
- **Rein und raus** – Import aus Anki (`.apkg` mit Medien und auf Wunsch dem Lernstand), Quizlet und CSV; Export als Anki-Paket oder CSV
- **KI, wenn du willst** – Karten aus einer Seite, einer Auswahl, einem PDF oder eingefügtem Text, die du vor dem Übernehmen prüfst
- **Überall** – Push-Erinnerungen, Lernen ohne Verbindung und ein öffentlicher Link zum Üben ohne Konto (der Fortschritt bleibt im Browser)

[Lernkarten in der Doku →](https://docs.flowplan.org/de/flashcards)

## KI, optional

KI ist in Flowplan **aus, bis ein Admin sie einschaltet** – und dann nur für die Funktionen und Personen, die er wählt. Sie läuft **komplett lokal mit Ollama**, sodass kein Text den Server verlässt, oder mit einem Schlüssel für OpenAI, Anthropic, Gemini oder jeden OpenAI-kompatiblen Dienst. Admins können stattdessen auch jede Person ihren eigenen Schlüssel mitbringen lassen.

<p align="center"><img src=".github/assets/readme/ai-write.webp" alt="Einen Absatz markieren und im KI-Menü Kürzen wählen; die Antwort entsteht in einer Vorschau und ersetzt den Text, kurz hervorgehoben" width="100%"></p>

<table>
  <tr>
    <td width="50%"><img src=".github/assets/readme/ai-ask.webp" alt="KI fragen: eine Frage zum Arbeitsbereich mit nummerierten Quellenverweisen beantwortet"></td>
    <td width="50%"><img src=".github/assets/readme/ai-settings.webp" alt="Einstellungen → Instanz → KI: Anbieter Ollama, wer KI nutzen darf, und ein Schalter pro Funktion"></td>
  </tr>
  <tr>
    <td><b>Fragen an den Arbeitsbereich</b> – Antworten mit Links zu ihren Quellen, nie mehr, als du lesen darfst.</td>
    <td><b>Unter deiner Kontrolle</b> – Anbieter, Personen und jede Funktion einzeln einschaltbar.</td>
  </tr>
</table>

- **Schreibassistent** – verbessern, umformulieren, kürzen, erweitern, übersetzen, Ton ändern oder frei schreiben lassen (<kbd>⌘</kbd> <kbd>J</kbd>, `/ki`).
- **Zusammenfassungen** von Seiten, Datenbankansichten, Einträgen und Sprachnotizen – mit Kernpunkten und offenen Aufgaben.
- **Bilder und Skizzen** – Text in einem Bild, einer handschriftlichen Notiz oder einem Teil des Whiteboards erkennen oder eine Skizze als Diagramm nachzeichnen; eingefügt wird erst, was du geprüft hast.
- **Ergebnisse aus Besprechungen, Aufnahmen und Seiten** – Aufgaben, Entscheidungen und Einträge als Karten zum Bearbeiten und Übernehmen.
- **Fragen an den Arbeitsbereich** – Volltext und auf Wunsch Suche nach Bedeutung mit Embeddings.
- **KI in Datenbanken** – KI-Eigenschaften, die sich selbst füllen, Felder ausfüllen, Datenbanken und Dashboards aus einer Beschreibung erstellen.
- **Eigene Anweisungen** – für die ganze Instanz und pro Person.
- **Du bestimmst, was sie liest** – Arbeitsbereiche, Bereiche oder Seiten für dich ausschließen; Verwaltende sperren Seiten für alle. Journale mit PIN und private Einträge liest sie nie.
- **Schlüssel bleiben geheim** – verschlüsselt gespeichert, nie wieder angezeigt, an die Adresse des Anbieters gebunden.

Mehr unter [KI in der Dokumentation](https://docs.flowplan.org/de/ai).

## Whiteboards und ein Journal

<table>
  <tr>
    <td width="50%"><img src=".github/assets/readme/whiteboard.webp" alt="Ein Whiteboard mit Notizzetteln, einem Ablaufdiagramm, einer Mindmap und einer verknüpften Projektkarte"></td>
    <td width="50%"><img src=".github/assets/readme/journal.webp" alt="Das Journal mit dem heutigen Eintrag, einer Schreibserie, Erinnerungen und Stimmungsstatistik"></td>
  </tr>
  <tr>
    <td><b>Whiteboards</b> – Notizzettel, Formen, Verbinder, Rahmen, Mindmaps, Abstimmungen, Timer, Präsentationsmodus, Import aus Excalidraw und draw.io.</td>
    <td><b>Journal</b> – eine Seite pro Tag mit Vorlagen, Trackern, Rückblick, Erinnerungen und optionaler PIN-Sperre.</td>
  </tr>
</table>

## Handschrift und Notizbücher

Schreiben mit dem Apple Pencil, einem anderen Tablet-Stift, der Maus oder dem Finger – in Notizbüchern, auf PDFs und mitten im Dokument.

<p align="center"><img src=".github/assets/readme/notebook.webp" alt="Vorlesungsnotizen mit dem Stift auf liniertem Papier: ein Titel in Blau, zwei Sätze, eine Formel, um die ein Rechteck gezogen wird, das zur sauberen Form einrastet, eine rote Notiz mit Pfeil und ein markiertes Wort" width="100%"></p>

**Notizbücher** sind eine eigene Seitenart: Blätter mit leerem, liniertem, kariertem, gepunktetem, Cornell- oder Notenpapier, A4 oder Letter, hell oder dunkel, mit Vorschauen zum Springen und Umsortieren. Ein PDF öffnet sich als Notizbuch zum Beschreiben Seite für Seite, und jedes Notizbuch lässt sich als PDF exportieren – die Handschrift als Vektoren.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme/notebook-ipad-dark.webp">
  <img src=".github/assets/readme/notebook-ipad-light.webp" alt="Ein Notizbuch in iPad-Größe: links die Seitenübersicht mit zwei Blättern, daneben ein liniertes Blatt mit handschriftlichen Notizen, einer Formel, Markierungen und einer Skizze der Kräfte an einer schiefen Ebene" width="100%">
</picture>

<table>
  <tr>
    <td width="50%"><img src=".github/assets/readme/pdf-annotate.webp" alt="Ein Fachartikel im PDF-Viewer mit markierten Sätzen, einer eingekreisten Zahl in einer Tabelle und handschriftlichen Notizen in Blau"></td>
    <td width="50%"><img src=".github/assets/readme/draw-block.webp" alt="Ein Zeichenblock auf kariertem Papier in einem Dokument: drei skizzierte App-Bildschirme mit Pfeilen dazwischen und einer roten Notiz"></td>
  </tr>
  <tr>
    <td><b>Auf PDFs schreiben</b> – Textmarker und Stift direkt im Viewer; jedes Speichern ist eine Version, und das PDF lässt sich mit den Anmerkungen herunterladen.</td>
    <td><b>Zeichenblöcke</b> – <code>/zeichnen</code> setzt eine Skizze zwischen die Absätze eines Dokuments; was mehrere gleichzeitig zeichnen, wird zusammengeführt statt überschrieben.</td>
  </tr>
</table>

- Stift mit Druckstärke, Textmarker, Radierer für ganze Striche oder Teile, Lasso zum Verschieben, Skalieren und Umfärben, Text und Laserpointer; drei Lieblingsstifte
- Den Stift am Ende eines Strichs kurz ruhig halten – der Strich rastet zur geraden Linie, zum Rechteck, zur Ellipse, zum Dreieck oder zur Raute ein
- Sobald du mit einem Stift schreibst, zeichnet nur noch der Stift: Finger scrollen und zoomen, eine aufliegende Hand hinterlässt keine Spuren
- In den Apps für iPhone, iPad und Android wird Handschrift auf dem Gerät erkannt: Die Suche findet sie, und **In Text umwandeln** macht aus ausgewählten Strichen getippten Text

Mehr unter [Notizbücher und Handschrift](https://docs.flowplan.org/de/notebooks).

## Eine Startseite nach deinem Geschmack

<p align="center"><img src=".github/assets/readme/home-customize.webp" alt="Die Startseite anpassen: Für den Kopfbereich wird ein Waldverlauf gewählt, der Notizzettel vor die Aufgaben gezogen und die Termine auf volle Breite gestellt" width="100%"></p>

Stell die Startseite aus mehr als 20 Widgets zusammen – Aufgaben zum Abhaken, Termine, Journal heute, Fokus-Timer, Gewohnheiten, Zähler, Notizzettel, eine Datenbankansicht, Links, Flowlets und mehr. Ziehen, Größe ändern und einstellen, pro Arbeitsbereich; dazu ein Kopfbereich mit Farbe, Verlauf oder Cover, ein Emoji, Abstände und ein Hintergrund. Eigentümer legen den Standard für ihre Mitglieder fest. Mehr unter [Startseite anpassen](https://docs.flowplan.org/de/first-steps#startseite-anpassen).

## Gemeinsam, überall

Gleichzeitig bearbeiten mit Live-Cursorn (Yjs/CRDT), Kommentare und Textkommentare, Erwähnungen, Reaktionen, Änderungsvorschläge, ein Posteingang, E-Mail-Zusammenfassungen und Web-Push. Dazu Chat-Kanäle und Direktnachrichten mit Anrufen und **Slack-kompatible eingehende Webhooks** für Überwachung, CI und Backup-Werkzeuge. Teile eine Seite mit einer einzelnen Person, mit Gästen über Links (auf Wunsch mit **Passwort und Ablaufdatum**), veröffentliche sie oder einen ganzen Bereich im Web oder mach ein Formular daraus; **Einstellungen → Freigaben** zeigt alles, was du geteilt hast, an einem Ort. Flowplan lässt sich als App installieren und funktioniert offline; Desktop-Apps für macOS, Windows und Linux gibt es unter [flowplan.org/download](https://flowplan.org/download) – mit Schnell erfassen aus jeder App (Kürzel wie `morgen 15 Uhr #kunde @anna !hoch`, Links, Dateien, Bildschirmausschnitte und Sprachnotizen, Warteschlange ohne Verbindung; [Doku](https://docs.flowplan.org/de/desktop-capture)). Für **iPhone und iPad gibt es die App im [App Store](https://apps.apple.com/app/id6825801344)**, für **Android eine App zum [Herunterladen](https://flowplan.org/download/android.apk)** ohne Play Store (sie aktualisiert sich selbst) – mit Widgets, Knöpfen an Benachrichtigungen, Siri und Kurzbefehlen, Teilen aus anderen Apps, dem Apple Pencil und Fenstern auf dem iPad ([Apps](https://docs.flowplan.org/de/mobile-apps)). Ihre Benachrichtigungen laufen über das quelloffene [Flowplan-Push-Relay](https://github.com/yannicschuller/flowplan-push), Ende-zu-Ende-verschlüsselt: Sie zeigen ihren Text, während Relay, Apple und Google nur Chiffretext sehen.

<p align="center">
  <img src=".github/assets/readme/mobile-board.webp" alt="Das Board auf dem Handy" width="32%">
  &nbsp;
  <img src=".github/assets/readme/mobile-journal.webp" alt="Das Journal auf dem Handy" width="32%">
</p>

## Für Admins und Integrationen

### Architektur

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme/architecture-de-dark.png">
  <img src=".github/assets/readme/architecture-de-light.png" alt="Architektur: Clients erreichen den Flowplan-Container über einen Reverse Proxy; SQLite und Uploads, optional nach S3 gesichert; optional OIDC/LDAP, SMTP, KI-Anbieter und Push-Relay" width="100%">
</picture>

Gestrichelte Linien sind optional. Alles, was Flowplan speichert, liegt in einem Datenverzeichnis (`/app/data`): die SQLite-Datenbank, Uploads und Schlüssel. Mit [PostgreSQL](https://docs.flowplan.org/de/postgresql) wandert die Datenbank dorthin; im [Cluster-Modus](https://docs.flowplan.org/de/cluster) teilen sich mehrere Instanzen PostgreSQL, Redis und S3. Das [Push-Relay](https://github.com/yannicschuller/flowplan-push) trägt nur Benachrichtigungen an die mobilen Apps aus und sieht dabei nur Chiffretext.

### Systemanforderungen

| | |
| --- | --- |
| **Arbeitsspeicher und CPU** | Für ein kleines Team sind die Vorgaben des Helm-Charts ein guter Anhaltspunkt: 256 MB RAM angefordert, bis zu 1 GB, ein Bruchteil einer CPU. Texterkennung für gescannte PDFs und große Importe brauchen kurz mehr CPU. |
| **Plattformen** | Docker-Images für `linux/amd64` und `linux/arm64`; Kubernetes mit dem [Helm-Chart](deploy/helm/flowplan/README.md) |
| **Speicher** | Ein dauerhaftes Volume (Block- oder lokaler Speicher, kein NFS – SQLite), optional S3-kompatibler Speicher |
| **Datenbank** | SQLite im Container; optional PostgreSQL 16 oder neuer ([PostgreSQL](https://docs.flowplan.org/de/postgresql)) |
| **Personen** | Ein Container mit SQLite trägt etwa 20 gleichzeitig arbeitende Personen, mit PostgreSQL etwa 30; darüber kommen Instanzen im Cluster-Modus dazu ([Dimensionierung](https://docs.flowplan.org/de/sizing)) |
| **Netz** | Eine Domain mit HTTPS über einen Reverse Proxy; `http://` reicht zum Testen im eigenen Netz ([ohne HTTPS](https://docs.flowplan.org/de/installation#ohne-https)) |
| **Browser** | Aktuelle Versionen von Chrome, Edge und Firefox (ab 111) sowie Safari ab 16.4 |
| **Ohne Docker** | Node.js 24 oder neuer (das Image nutzt Node 26) |

Mit SQLite läuft pro Datenverzeichnis **genau ein** Container – SQLite wird nicht zwischen Replikaten geteilt. Mehrere Instanzen brauchen den [Cluster-Modus](https://docs.flowplan.org/de/cluster) mit PostgreSQL, Redis und S3.

#### Medienserver für Anrufe

Anrufe laufen ohne alles Weitere direkt zwischen den Browsern (bis 12 Personen, Video bis 6). Der optionale Medienserver [LiveKit](https://docs.flowplan.org/de/media-server) trägt größere Besprechungen und Webinare; er braucht eigene CPU und vor allem Bandbreite (Richtwerte für einen Anruf gleichzeitig mit Video; reine Audio-Anrufe brauchen einen Bruchteil):

| Besprechung | CPU | RAM | Bandbreite | | Webinar (wenige Vortragende) | CPU | Bandbreite |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 10 Personen | 2 Kerne | 2 GB | ~20 Mbit/s | | 100 Zuschauende | 2–4 Kerne | 150–250 Mbit/s |
| 25 Personen | 2–4 Kerne | 4 GB | 50–75 Mbit/s | | 500 Zuschauende | 8 Kerne | 0,8–1,2 Gbit/s |
| 50 Personen | 4 Kerne | 8 GB | 100–150 Mbit/s | | 1.000 Zuschauende | 16 Kerne | 1,5–2,5 Gbit/s |
| 100 Personen | 8 Kerne | 16 GB | 250–300 Mbit/s | | 3.000+ Zuschauende | mehrere LiveKit-Knoten | |
| 150+ Personen | 16 Kerne | 16+ GB | 400+ Mbit/s | | | | |

Eine Aufzeichnung (LiveKit Egress) braucht während sie läuft 2–4 Kerne mehr; das lokale Whisper (Modell „small“) schreibt eine Stunde Ton auf 4 Kernen in etwa 15–30 Minuten ab.

### Sicherheit

Sicherheitslücken bitte vertraulich melden – wie, was dazugehört und welche Versionen Korrekturen bekommen, steht in [SECURITY.md](SECURITY.md).

### Funktionen für Admins

<details open>
<summary><b>Anmeldung und Sicherheit</b></summary>

- E-Mail und Passwort, Passkeys (WebAuthn), **Zwei-Faktor-Anmeldung mit Authenticator-App** (für alle oder nur Admins erzwingbar)
- Single Sign-on mit OpenID Connect; **SSO-Gruppen steuern Rollen und Gruppen** in Arbeitsbereichen
- Rechte pro Bereich, Seite und Eintrag; Gäste; Aktivitätsprotokoll; Sitzungsverwaltung
- Verschlüsselung von Dateien, Sicherungen und Exporten mit eigenem Schlüssel; Geheimnisse wie KI-Schlüssel verschlüsselt gespeichert

</details>

<details>
<summary><b>Betrieb</b></summary>

- **Eigenes Branding**: Logo, App-Icon, App-Name und Anmeldeseite für die Instanz und pro Domain, Logo und Icon pro Arbeitsbereich
- Grenzen pro Arbeitsbereich und pro Person (Speicher, eigene Arbeitsbereiche, Uploadgröße)
- Laufende Sicherung nach S3 mit Litestream, geplante Sicherungen und Markdown-Exporte nach S3 oder Git
- Optional [PostgreSQL](https://docs.flowplan.org/de/postgresql) statt SQLite, [Wechsel](https://docs.flowplan.org/de/database-migration) in beide Richtungen, und der [Cluster-Modus](https://docs.flowplan.org/de/cluster) mit mehreren Instanzen, Redis und S3 – Updates ohne Ausfallzeit
- Volltextsuche inklusive Texterkennung für gescannte PDFs und Office-Dateien
- **Warnungen, bevor etwas ausfällt**: Administratoren erfahren, wenn Arbeitsspeicher, Speicherplatz oder CPU knapp werden, eine Warteschlange steht oder Speicher oder Datenbank ausfallen ([Überwachung](https://docs.flowplan.org/de/monitoring))
- Prometheus-Metriken und Health-Endpunkt; **Einstellungen → Über Flowplan** zeigt laufende Version, Commit und Build-Datum und meldet Admins eine neuere Version
- Eine ganze Instanz auf einen anderen Server umziehen unter **Einstellungen → Instanz → Speicher & Sicherung**: Der neue Server holt Datenbank, Dateien und Schlüssel direkt vom alten, mit kurzer Schlusssynchronisierung im Nur-Lesen-Modus
- `FLOWPLAN_SOURCE_URL` lässt die Quellcode-Links auf deinen geänderten Code zeigen (AGPL §13); `FLOWPLAN_HIDE_SPONSOR=true` blendet die Sponsoring-Karte auf der Seite „Über Flowplan“ aus; **Für Bug-Report kopieren** dort fasst Version, Build und Gerät (für Admins auch Node.js, Datenbank, Speicher und die Installationsart, `FLOWPLAN_INSTALL_METHOD`) in einer Zeile zusammen
- Docker-Image für `amd64` und `arm64`, ein **Helm-Chart** für Kubernetes als OCI-Paket (`oci://ghcr.io/yannicschuller/charts/flowplan`)

</details>

<details>
<summary><b>Integrationen</b></summary>

- REST-API mit Lese- oder Schreib-Tokens, signierte Webhooks
- **OpenAPI**-Beschreibung jeder Instanz (`/api/openapi.json`, lesbar unter `/api/docs`; für Angemeldete und API-Tokens, öffentlich mit `FLOWPLAN_PUBLIC_API_DOCS=true`) mit generierten [TypeScript- und Python-Clients](sdk/)
- **n8n-Community-Knoten** (`n8n-nodes-flowplan`)
- [MCP-Server](https://docs.flowplan.org/de/mcp) für Claude, ChatGPT und andere Assistenten – nur mit den Rechten der jeweiligen Person
- Kalender-Abos und CalDAV in beide Richtungen, Git-Anbindung, Web-Clipper ([Chrome Web Store](https://chromewebstore.google.com/detail/flowplan-web-clipper/nfbdggkpnbofffgknafclhiiopjdgkfc))
- [Marketplace](https://marketplace.flowplan.org) für Vorlagen, Themes, Workflows und Flowlets – übernehmen oder [eigene veröffentlichen](https://docs.flowplan.org/de/marketplace), direkt aus Flowplan
- Import aus Notion, Confluence, AFFiNE, AppFlowy, Obsidian, Evernote, Markdown, HTML, CSV, Jira und Trello ([Umzugsanleitung](https://docs.flowplan.org/de/migrate))

</details>

## Häufige Fragen

<details>
<summary><b>Funktioniert Flowplan offline?</b></summary>

Ja. Dokumente werden immer zuerst im Browser gespeichert und abgeglichen, sobald der Server erreichbar ist. Mit **Einstellungen → Offline & Geräte** behält das Gerät die ganze App und alle lesbaren Seiten und Einträge, sodass du ohne Verbindung lesen und bearbeiten kannst; Änderungen an Einträgen werden danach Feld für Feld zusammengeführt. Verschlüsselte Seiten und Änderungen an Eigenschaften und Ansichten einer Datenbank brauchen eine Verbindung. Siehe [Ohne Verbindung arbeiten](https://docs.flowplan.org/de/offline-and-apps#ohne-verbindung-arbeiten).

</details>

<details>
<summary><b>Wie ziehe ich von Notion, Confluence, AFFiNE oder Obsidian um?</b></summary>

Unter **Einstellungen → Import & Export → Import**: Exporte aus Notion und Confluence, die AFFiNE-Arbeitsbereichsdatei, Obsidian-Vaults (als Seiten oder als Datenbank), dazu AppFlowy, Evernote, Google Docs, Microsoft Word (.docx), GoodNotes-Notizbücher (als PDF), Markdown, HTML und CSV. Eine Vorschau zeigt, was importiert wird, bevor etwas angelegt wird. Siehe [Umzug zu Flowplan](https://docs.flowplan.org/de/migrate).

</details>

<details>
<summary><b>Gibt es Apps?</b></summary>

Flowplan lässt sich auf jedem Gerät aus dem Browser als App installieren. Desktop-Apps für macOS, Windows und Linux sowie die Android-App gibt es auf [flowplan.org/download](https://flowplan.org/download); die App für iPhone und iPad gibt es im [App Store](https://apps.apple.com/app/id6825801344). Sie verbinden sich mit jeder Instanz, auch mit selbst gehosteten. Siehe [Apps](https://docs.flowplan.org/de/mobile-apps).

</details>

<details>
<summary><b>Wie sichere ich meine Daten?</b></summary>

Sichere das Volume `/app/data` – oder lass Flowplan das erledigen: geplante Sicherungen und Markdown-Exporte nach S3 oder Git und, mit S3, eine laufende Kopie der Datenbank mit Litestream, auf Wunsch mit deinem eigenen Schlüssel verschlüsselt. Mit PostgreSQL sind geplante Sicherungen `pg_dump`-Archive. Siehe [Speicher, S3 und Sicherungen](https://docs.flowplan.org/de/storage-and-backups).

</details>

<details>
<summary><b>Wie ziehe ich auf einen anderen Server um?</b></summary>

Starte auf dem neuen Server eine frische Installation und nutze **Einstellungen → Instanz → Speicher & Sicherung → Instanz umziehen**: Die alte Instanz gibt einen einmaligen Umzugs-Token aus, die neue holt Datenbank, Uploads und Schlüsseldateien direkt von Server zu Server; die Ausfallzeit ist nur die Schlusssynchronisierung, meist wenige Minuten. Alternativ kopierst du das Datenvolume auf den neuen Host und startest dort dasselbe Image – oder startest mit denselben `S3_*`-Variablen und leerem Volume; Litestream stellt die Datenbank wieder her. Siehe [Instanz umziehen](https://docs.flowplan.org/de/move-instance) und [Wiederherstellen](https://docs.flowplan.org/de/storage-and-backups#wiederherstellen).

</details>

<details>
<summary><b>Gibt es KI, und wohin gehen meine Daten?</b></summary>

Nur, wenn ein Admin sie einschaltet – und dann pro Funktion und Person. Mit [Ollama](https://ollama.com) auf deinem eigenen Server verlässt nichts den Server; mit OpenAI, Anthropic, Gemini oder einem anderen OpenAI-kompatiblen Dienst gehen der markierte Text und – wo du es willst – die Seite an diesen Anbieter. Jedes KI-Fenster nennt den Anbieter, und die KI liest nie mehr, als du sehen darfst. Siehe [KI](https://docs.flowplan.org/de/ai-writing#wohin-die-daten-gehen).

</details>

<details>
<summary><b>Kann ich Single Sign-on nutzen?</b></summary>

Ja: OpenID Connect (Keycloak, Authentik, Zitadel, Entra ID …) mit Gruppen, die Rollen und Arbeitsbereiche steuern, Anmeldung über LDAP oder Active Directory und Bereitstellung per SCIM. Passkeys und Zwei-Faktor-Anmeldung funktionieren mit und ohne SSO. Siehe [Anmeldung](https://docs.flowplan.org/de/sign-in).

</details>

## Entwicklung

Node.js 24 oder neuer (Docker-Image und CI nutzen Node 26).

```sh
npm ci
cp .env.example .env.local
npm run dev        # http://127.0.0.1:3000
```

Im Entwicklungsmodus gibt es zusätzlich **Lokalen Arbeitsbereich öffnen**, ein gemeinsames lokales Beispielkonto. Im Produktionsmodus gibt es diesen Zugang nicht.

| Befehl | Wirkung |
| --- | --- |
| `npm run dev` | Entwicklungsserver |
| `npm run build` / `npm start` | Produktions-Build und -Server |
| `npm run typecheck` | TypeScript |
| `npm test` | Kerntests (Node-Testrunner, temporäre Datenverzeichnisse, die danach entfernt werden) |
| `npm run test:e2e` | Browsertests (Playwright, Desktop und Handy); einen Server mit eigenem `FLOWPLAN_DATA_DIR` starten und `TEST_BASE_URL` setzen |
| `npm run build:e2e` | Produktions-Build für die Browsertests in `.next-e2e` (sein Server nimmt die Demo-Anmeldung an; nie in einem Image). Danach startet `TEST_SERVERS=3 FLOWPLAN_DATA_DIR=/tmp/flowplan-inline-e2e.local npm run test:e2e` drei Server davon, einen pro Worker |
| `npm run check:standalone` | Startet den Standalone-Build wie im Container und prüft Health, Persistenz und Wiederherstellung |
| `npm run quality` | Budgets für Barrierefreiheit und Leistung am Produktions-Build: Anmeldung und ein Arbeitsbereich mit Beispielinhalten bei 1280 und 390 px – keine ernsten axe-Befunde, nichts Fokussierbares in `aria-hidden`, kein waagerechtes Scrollen, JavaScript (gzip) und LCP im Budget |
| `npm run test:visual` | Bildschirmfotos wichtiger Ansichten gegen die Vorlagen in `tests/visual/__screenshots__` (`npm run test:visual:update` schreibt neue); nicht Teil von `npm test` |

Stack: Next.js 16 (App Router), React 19, TypeScript, SQLite (`node:sqlite`) oder PostgreSQL (`pg`), TipTap/ProseMirror mit Yjs, Zod und Playwright. Der Inhalt der Dokumentation liegt in `docs/` dieses Repositorys und ändert sich zusammen mit dem Code; ihre Website ist [flowplan-docs](https://github.com/yannicschuller/flowplan-docs) (docs.flowplan.org), die Website in [flowplan-website](https://github.com/yannicschuller/flowplan-website) (flowplan.org), die Desktop-Apps in [flowplan-desktop](https://github.com/yannicschuller/flowplan-desktop); dieses Repository enthält die App, das Helm-Chart (`deploy/helm`) und den n8n-Knoten (`integrations/n8n`).

## Community

Fragen, Ideen, zeigen, was ihr gebaut habt, oder einfach Hallo sagen: Kommt in den **[Flowplan-Discord](https://discord.gg/bCEdB6MPrR)**. Fehler und Funktionswünsche am besten als [GitHub-Issue](https://github.com/yannicschuller/flowplan/issues) melden, damit nichts verloren geht.

### Zu finden auf

Flowplan ist auf diesen Seiten gelistet – Bewertungen und Stimmen dort helfen anderen, es zu finden.

<p>
  <a href="https://www.producthunt.com/products/flowplan-2/reviews/new?utm_source=badge-product_review&amp;utm_medium=badge&amp;utm_source=badge-flowplan-2"><picture><source media="(prefers-color-scheme: dark)" srcset="https://api.producthunt.com/widgets/embed-image/v1/product_review.svg?product_id=1357090&amp;theme=dark"><img src="https://api.producthunt.com/widgets/embed-image/v1/product_review.svg?product_id=1357090&amp;theme=light" alt="Flowplan on Product Hunt" height="48"></picture></a>
  <a href="https://alternativeto.net/software/flowplan/about/?utm_source=badge&amp;utm_medium=referral"><picture><source media="(prefers-color-scheme: dark)" srcset="https://alternativeto.net/static/badges/badge-compact-dark.svg"><img src="https://alternativeto.net/static/badges/badge-compact-light.svg" alt="Flowplan on AlternativeTo" height="48"></picture></a>
  <a href="https://www.opensourcealternatives.to"><img src="https://www.opensourcealternatives.to/badge-osa.svg" alt="As seen on Open Source Alternatives" height="48"></a>
</p>

### Hilf beim Übersetzen

Deutsch und Englisch stehen direkt im Code; jede weitere Sprache ist ein JSON-Katalog in [`locales/`](locales), der den englischen Text auf seine Übersetzung abbildet – fehlt ein Eintrag, erscheint einfach Englisch, sodass eine Sprache Schritt für Schritt wachsen kann. Übernimm einen bestehenden Katalog oder fang einen neuen an: [Eine Sprache hinzufügen](https://docs.flowplan.org/de/languages#eine-sprache-hinzufuegen) erklärt es in wenigen Schritten, und jedes Übersetzungswerkzeug, das JSON versteht, funktioniert.

<!-- i18n:start -->
| Sprache | Code | Übersetzt | Stand |
| --- | --- | ---: | --- |
| 🇩🇪 Deutsch (im Code) | `de` | 24.063 / 24.063 | ![100 %](https://img.shields.io/badge/100%25-2ea44f?style=flat-square) |
| 🇬🇧 English (im Code) | `en` | 24.063 / 24.063 | ![100 %](https://img.shields.io/badge/100%25-2ea44f?style=flat-square) |
| 🇺🇸 English (US) (im Code) | `en-US` | 24.063 / 24.063 | ![100 %](https://img.shields.io/badge/100%25-2ea44f?style=flat-square) |
| 🇪🇸 Español | `es` | 24.063 / 24.063 | [![Español](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=es)](https://translate.flowplan.org/c/flowplan-web/es) |
| 🇫🇷 Français | `fr` | 24.063 / 24.063 | [![Français](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=fr)](https://translate.flowplan.org/c/flowplan-web/fr) |
| 🇮🇳 हिन्दी | `hi` | 24.063 / 24.063 | [![हिन्दी](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=hi)](https://translate.flowplan.org/c/flowplan-web/hi) |
| 🇰🇷 한국어 | `ko` | 24.063 / 24.063 | [![한국어](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=ko)](https://translate.flowplan.org/c/flowplan-web/ko) |
| 🇵🇱 Polski | `pl` | 24.063 / 24.063 | [![Polski](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=pl)](https://translate.flowplan.org/c/flowplan-web/pl) |
| 🇵🇹 Português (Portugal) | `pt` | 24.063 / 24.063 | [![Português (Portugal)](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=pt)](https://translate.flowplan.org/c/flowplan-web/pt) |
| 🇧🇷 Português (Brasil) | `pt-BR` | 24.063 / 24.063 | [![Português (Brasil)](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=pt-BR)](https://translate.flowplan.org/c/flowplan-web/pt-BR) |
| 🇨🇳 简体中文 | `zh` | 24.063 / 24.063 | [![简体中文](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=zh)](https://translate.flowplan.org/c/flowplan-web/zh) |
| 🇷🇺 Русский | `ru` | 24.063 / 24.063 | [![Русский](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=ru)](https://translate.flowplan.org/c/flowplan-web/ru) |
| 🇹🇼 繁體中文 | `zh-Hant` | 24.063 / 24.063 | [![繁體中文](https://translate.flowplan.org/api/badge?component=flowplan-web&lang=zh-Hant)](https://translate.flowplan.org/c/flowplan-web/zh-Hant) |

Hilf beim Übersetzen auf [translate.flowplan.org](https://translate.flowplan.org) – mit deinem GitHub-Konto, jede Änderung kommt als Pull Request.

<sub>Erzeugt mit `npm run i18n:readme` aus `locales/`; die Badges zeigen den aktuellen Stand auf translate.flowplan.org.</sub>
<!-- i18n:end -->

### Mitwirkende

<!-- contributors:start -->
<p>
  <a href="https://github.com/yannicschuller" title="yannicschuller"><img src="https://github.com/yannicschuller.png?size=96" width="48" height="48" alt="yannicschuller"></a>
  <a href="https://github.com/timthinks" title="timthinks"><img src="https://github.com/timthinks.png?size=96" width="48" height="48" alt="timthinks"></a>
  <a href="https://github.com/Leo-Isaia" title="Leo-Isaia"><img src="https://github.com/Leo-Isaia.png?size=96" width="48" height="48" alt="Leo-Isaia"></a>
  <a href="https://github.com/hilsonp" title="hilsonp"><img src="https://github.com/hilsonp.png?size=96" width="48" height="48" alt="hilsonp"></a>
  <a href="https://github.com/yashha" title="yashha"><img src="https://github.com/yashha.png?size=96" width="48" height="48" alt="yashha"></a>
  <a href="https://github.com/erykosky" title="erykosky"><img src="https://github.com/erykosky.png?size=96" width="48" height="48" alt="erykosky"></a>
  <a href="https://github.com/duyananbryce" title="duyananbryce"><img src="https://github.com/duyananbryce.png?size=96" width="48" height="48" alt="duyananbryce"></a>
  <a href="https://github.com/pr4j3sh" title="pr4j3sh"><img src="https://github.com/pr4j3sh.png?size=96" width="48" height="48" alt="pr4j3sh"></a>
  <a href="https://github.com/franciscorcastro" title="franciscorcastro"><img src="https://github.com/franciscorcastro.png?size=96" width="48" height="48" alt="franciscorcastro"></a>
  <a href="https://github.com/scudong" title="scudong"><img src="https://github.com/scudong.png?size=96" width="48" height="48" alt="scudong"></a>
</p>
<!-- contributors:end -->

### Sterne im Verlauf

<a href="https://www.star-history.com/#yannicschuller/flowplan&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=yannicschuller/flowplan&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=yannicschuller/flowplan&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=yannicschuller/flowplan&type=Date" />
  </picture>
</a>

## Flowplan unterstützen

Flowplan entsteht in der Freizeit. Wenn es dir hilft, unterstützt [Sponsoring auf GitHub](https://github.com/sponsors/yannicschuller) bei Servern und dem Apple-Entwicklerkonto – und schafft Zeit für neue Funktionen. Sponsoring ist nichts für dich? Ein Stern fürs Repository, gemeldete Fehler, [Übersetzungen](#hilf-beim-übersetzen) und Weitererzählen helfen genauso. Danke!

## Mitmachen, Sicherheit und Lizenz

Beiträge sind willkommen – siehe [CONTRIBUTING.md](CONTRIBUTING.md). Sicherheitslücken bitte vertraulich melden, wie in [SECURITY.md](SECURITY.md) beschrieben.

Flowplan ist freie Software unter der [GNU Affero General Public License v3.0](LICENSE). Wer eine veränderte Fassung als Netzdienst betreibt, muss den Quellcode den Nutzenden zugänglich machen. Der n8n-Knoten in `integrations/n8n` steht unter der MIT-Lizenz, wie n8n es für Community-Knoten verlangt.

---

<div align="center">
<sub>Freie Software unter der <a href="LICENSE">GNU AGPL-3.0</a> · mit ♥ in Deutschland gemacht von <a href="https://yannicschuller.de">Yannic Schuller</a> · <a href="https://github.com/sponsors/yannicschuller">♥ Sponsern</a></sub>
</div>
