---
keywords: SMTP, IMAP, Mailserver, E-Mail-Versand, Test-E-Mail, Fehlersuche, Anmeldung fehlgeschlagen, Invalid login, 5.7.4, 5.7.3, 5.7.139, 535, 504, Authentifizierung, SMTP AUTH, Microsoft 365, Office 365, Exchange Online, STARTTLS, SMTP_SECURE, Relay, GitHub, Google Kalender, Outlook, Telegram, Workflows, Variablen
---

# Konfiguration: E-Mail, Integrationen und Workflows

Die Umgebungsvariablen für Mailversand und E-Mail-Eingang, Integrationen wie GitHub und Kalender, Chat-Apps und Workflows.

## E-Mail (SMTP)

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `SMTP_HOST` | *leer* | Schaltet den E-Mail-Versand ein: Einladungen und Zusammenfassungen ungelesener Benachrichtigungen. |
| `SMTP_PORT` | `587` | Port. Bei `465` spricht Flowplan direkt TLS, sonst STARTTLS. |
| `SMTP_SECURE` | nach Port | `true`/`false` erzwingt TLS ab Verbindungsbeginn. |
| `SMTP_USER` / `SMTP_PASSWORD` | *leer* | Anmeldung am Mailserver. |
| `SMTP_FROM` | `Flowplan <SMTP_USER>` | Absender, z. B. `Flowplan <flowplan@example.com>`. |
| `SMTP_TLS_CA` | *leer* | CA-Zertifikat eines Mailservers mit eigenem oder selbst signiertem Zertifikat (Dateipfad oder PEM-Text, auch einzeilig mit `\n`). Gilt zusätzlich zu den öffentlichen Zertifizierungsstellen. {since=0.9.7} |
| `SMTP_TLS_SERVERNAME` | *leer* | Name, auf den das Zertifikat geprüft wird, wenn `SMTP_HOST` eine IP-Adresse oder ein anderer Name ist (z. B. `mail.internal`). {since=0.9.7} |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | *leer* (prüfen) | `false` schaltet die Zertifikatsprüfung ab – nur dieser Wert (Groß-/Kleinschreibung und Leerzeichen egal); jeder andere prüft weiter. Flowplan warnt dann beim Start und in den Einstellungen der Instanz. {since=0.9.7} |

Den Versand prüfst du unter **Einstellungen → Instanz → E-Mail → Test-E-Mail senden**.

**Interne Server mit eigenen Zertifikaten:** Flowplan prüft Zertifikate standardmäßig. Für einen Mail- oder Verzeichnisserver mit eigenem oder selbst signiertem Zertifikat gibst du dessen CA an: `SMTP_TLS_CA` für E-Mail, [`LDAP_TLS_CA`](/scim-and-ldap) für LDAP. Mit Docker bindest du die CA-Datei in den Container ein (etwa `./ca.pem:/certs/ca.pem:ro`) und setzt `SMTP_TLS_CA=/certs/ca.pem`. Sprichst du den Server über seine IP-Adresse oder einen Namen an, der nicht im Zertifikat steht (etwa `192.168.1.10` oder `pve.local`), nennst du den Namen aus dem Zertifikat in `SMTP_TLS_SERVERNAME` bzw. `LDAP_TLS_SERVERNAME` – so bleibt die Prüfung an. Für alle Verbindungen von Flowplan – auch Webhooks oder KI-Anbieter in deinem Netz – ergänzt Nodes `NODE_EXTRA_CA_CERTS=/certs/ca.pem` die CA überall; es wird beim Start gelesen. Scheitert die Test-E-Mail mit „unable to verify the first certificate“, fehlt die CA; bei „Hostname/IP does not match certificate's altnames“ fehlt der Name. Nur wenn beides nicht geht (etwa ein Proxmox-Relay mit automatisch erzeugtem Zertifikat), schaltest du die Prüfung mit `SMTP_TLS_REJECT_UNAUTHORIZED=false` bzw. `LDAP_TLS_REJECT_UNAUTHORIZED=false` ab. Dann kann sich jeder im Netz als Server ausgeben und das SMTP- oder LDAP-Passwort mitlesen – Flowplan warnt deshalb im Server-Log beim Start, in **Einstellungen → Instanz → E-Mail** bzw. **→ Anmeldung & SSO** und in der Sicherheitsübersicht. {since=0.9.7}

### Wenn keine E-Mail ankommt {since=0.12.4}

**Test-E-Mail senden** zeigt die Antwort des Mailservers und für die häufigen Ursachen, was zu tun ist.

| Antwort (Auszug) | Ursache | Lösung |
| --- | --- | --- |
| `504 5.7.4 Unrecognized authentication type` | Der Server bietet die Anmeldeart auf dieser Verbindung nicht an: Die Verbindung ist noch nicht verschlüsselt, oder SMTP AUTH ist ausgeschaltet. | Port 587 mit STARTTLS: `SMTP_PORT=587`, `SMTP_SECURE` leer oder `false`. Bei Microsoft 365 SMTP AUTH einschalten (unten). Ein Relay, das Mails ohne Anmeldung annimmt: `SMTP_USER` leer lassen. |
| `535 5.7.139 … SmtpClientAuthentication is disabled` | Microsoft 365: SMTP AUTH ist für die Organisation oder das Postfach aus. | Einschalten (unten). |
| `535 5.7.3 Authentication unsuccessful`, `535 5.7.8`, `Invalid login` | Benutzername oder Passwort abgelehnt. | `SMTP_USER` ist meist die vollständige Adresse. `SMTP_PASSWORD` prüfen; mit Zwei-Faktor-Anmeldung beim Anbieter brauchst du ein App-Passwort. Microsoft 365 antwortet so auch, wenn SMTP AUTH aus ist. |
| `Greeting never received`, `wrong version number` | Port und TLS-Art passen nicht zusammen. | Port 465: TLS ab Verbindungsbeginn (`SMTP_SECURE=true`, dort Standard). Ports 587 und 25: `SMTP_SECURE` leer oder `false` (STARTTLS). |
| `ECONNREFUSED`, `ETIMEDOUT`, `Connection timeout` | Host oder Port falsch, oder eine Firewall bzw. der Hoster sperrt ausgehende Mails (oft Port 25). | `SMTP_HOST` und `SMTP_PORT` prüfen, besser 587 nehmen, beim Hoster die Freigabe erfragen. |
| `unable to verify the first certificate`, `self-signed certificate` | Das Zertifikat des Servers stammt von einer eigenen CA. | `SMTP_TLS_CA` (oben). |
| `Hostname/IP does not match certificate's altnames` | Der Server wird unter einem anderen Namen angesprochen als dem im Zertifikat. | `SMTP_TLS_SERVERNAME` (oben). |
| `550 5.7.60 SendAsDenied`, `553 … not owned by user` | Das Konto darf nicht als `SMTP_FROM` senden. | Die eigene Adresse des Kontos in `SMTP_FROM` eintragen oder dem Konto das Senden als diese Adresse erlauben. |

**Microsoft 365 (Exchange Online):** `SMTP_HOST=smtp.office365.com`, `SMTP_PORT=587`, `SMTP_SECURE` leer, `SMTP_USER` und `SMTP_FROM` die Adresse des Postfachs, `SMTP_PASSWORD` dessen Passwort. SMTP AUTH ist anfangs aus: Schalte es im Microsoft 365 Admin Center für das Postfach ein (**Benutzer → Aktive Benutzer →** das Postfach **→ E-Mail → E-Mail-Apps verwalten → Authentifiziertes SMTP**). Für die ganze Organisation darf es auch nicht abgeschaltet sein (`Set-TransportConfig -SmtpClientAuthenticationDisabled $false`), und die Sicherheitsstandards von Entra ID sperren es. Microsoft stellt die Anmeldung mit Passwort für SMTP AUTH nach und nach ein; erlaubt dein Tenant sie nicht mehr, sendest du über einen Connector: `SMTP_HOST` ist dein MX-Endpunkt (etwa `example-com.mail.protection.outlook.com`), Port 25, `SMTP_USER` leer, und der Connector nimmt die öffentliche IP-Adresse des Servers an.

## E-Mail-Eingang (IMAP)

Für den [E-Mail-Eingang](/inbound-email) per Webhook (Mailgun, Postmark, SendGrid, Cloudflare) ist nichts zu setzen. Ein eigenes Postfach fragt Flowplan alle zwei Minuten per IMAP ab:

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `INBOUND_MAIL_DOMAIN` | *leer* | Domain der Eingangsadressen, z. B. `mail.example.com`. Die Einstellungen zeigen dann je Adresse `inbox+<token>@mail.example.com`. |
| `INBOUND_IMAP_HOST` | *leer* | Schaltet die IMAP-Abfrage ein (zusammen mit `INBOUND_IMAP_USER`). |
| `INBOUND_IMAP_PORT` | `993` | Port (`143`, wenn `INBOUND_IMAP_TLS=false`). |
| `INBOUND_IMAP_USER` / `INBOUND_IMAP_PASSWORD` | *leer* | Anmeldung am Postfach. Der Teil vor `@` ist auch der Teil vor `+` in den Adressen. |
| `INBOUND_IMAP_FOLDER` | `INBOX` | Ordner, der abgefragt wird. |
| `INBOUND_IMAP_TLS` | `true` | `false` nur für einen Mailserver auf demselben Rechner oder im selben Netz (ohne Verschlüsselung). |
| `INBOUND_MAIL_AUTHSERV_ID` | *leer* | Kennung (authserv-id) des eigenen empfangenden Mailservers oder Anbieters, mit der sein `Authentication-Results`-Header beginnt, z. B. `mx.example.com`. Gilt auch für den Eingang per Webhook. |

Der Mailserver muss Plus-Adressierung unterstützen (`inbox+irgendwas@…` landet in `inbox@…`); das tun z. B. Dovecot, Postfix, Gmail/Google Workspace und Microsoft 365 (dort einschalten). Flowplan markiert verarbeitete E-Mails als gelesen und löscht nichts.

**Absenderprüfung:** Ob ein Absender als geprüft gilt (SPF/DKIM/DMARC zur From-Domain bestanden), liest Flowplan aus dem `Authentication-Results`-Header. Den kann auch der Absender selbst mitschicken – deshalb zählt nur der oberste Header mit der Kennung aus `INBOUND_MAIL_AUTHSERV_ID`. Ohne die Variable gilt kein Absender als geprüft: Workflows mit **Nur geprüfte Absender** starten dann nie, die Standardeinstellung (alle außer durchgefallenen) läuft weiter. Die Kennung steht am Anfang des Headers, den dein Server in empfangene E-Mails schreibt (`Authentication-Results: mx.example.com; spf=pass …`).

## Integrationen

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `FLOWPLAN_WEBHOOK_ALLOW_PRIVATE` | *leer* | `true` erlaubt Webhooks an interne Adressen und `http://` – etwa Home Assistant oder n8n im selben Netz. Ohne diese Variable sind nur öffentliche HTTPS-Adressen erlaubt. |
| `SPACE_GIT_EXPORT` | *leer* | `true` schaltet den [Git-Export der Bereiche](/markdown-git-export#git-export-eines-bereichs) ein: Bereichseigentümer übertragen ihren Bereich täglich oder wöchentlich in ein eigenes Repository. |
| `SPACE_GIT_ALLOWED_HOSTS` | *leer* | Erlaubte Git-Server dafür, durch Komma getrennt (z. B. `git.example.org`). Ohne die Variable ist jeder öffentliche `https://`-Server erlaubt; interne Adressen nie. |
| `SPACE_GIT_ALLOW_PRIVATE` | *leer* | `true` erlaubt den in `SPACE_GIT_ALLOWED_HOSTS` genannten Servern auch interne Adressen – etwa ein Forgejo auf demselben Host, den der Container über `--add-host git.example.org:host-gateway` erreicht. Wirkt nur zusammen mit der Liste; alle anderen Server bleiben auf öffentliche Adressen beschränkt. |
| `ISSUE_SYNC_ALLOWED_HOSTS` | *leer* | Eigene Server für die [Synchronisierung von GitHub-, GitLab- und Forgejo-Issues](/git-and-issues#github-gitlab-und-forgejo-issues-synchronisieren), durch Komma getrennt (z. B. `gitlab.example.org`). github.com, gitlab.com und codeberg.org sind immer erlaubt; andere Server nur, wenn sie hier stehen. |
| `ISSUE_SYNC_ALLOW_PRIVATE` | *leer* | `true` erlaubt den in `ISSUE_SYNC_ALLOWED_HOSTS` genannten Servern auch interne Adressen – etwa ein GitLab im selben Netz. Wirkt nur zusammen mit der Liste. |
| `NETBOX_ALLOW_PRIVATE` | *leer* | `true` erlaubt den [NetBox-Import auf Whiteboards](/whiteboard-racks#importieren-und-exportieren) auch interne Adressen und `http://` – etwa ein NetBox im selben Netz. Ohne diese Variable nur öffentliche HTTPS-Adressen. Adresse und Token werden nie auf dem Server gespeichert. |
| `NEXTCLOUD_ALLOW_PRIVATE` | *leer* | `true` erlaubt interne Adressen für die **Nextcloud-Server** der [Nextcloud-Einbettungen](/media-and-files#nextcloud-einbettungen), etwa eine Nextcloud im selben Netz; weiterhin nur HTTPS. {since=0.16.0} |
| `PLUGIN_ALLOWED_ORIGINS` | *leer* | HTTPS-Ursprünge, von denen Eigentümer [Block-Erweiterungen](/plugins) registrieren dürfen, durch Komma getrennt (z. B. `https://plugins.example.org`). Ohne die Variable nur, wenn die Administration **Block-Erweiterungen von jeder HTTPS-Adresse** einschaltet. Die Ursprünge werden auch in die `frame-src` der Content Security Policy aufgenommen. |
| `GIPHY_API_KEY` / `TENOR_API_KEY` | *leer* | Schlüssel für die [GIF-Suche auf Whiteboards](/whiteboards#bilder-symbole-und-eintraege) bei GIPHY bzw. Tenor (ist beides gesetzt, gilt GIPHY). Ohne Schlüssel fehlt der Reiter **GIFs**. Gesucht wird über den Server; gewählte GIFs werden bis 8 MB auf dem Server gespeichert. |
| `PEXELS_API_KEY` | *leer* | API-Schlüssel für Pexels in der [Bildbibliothek](#bildbibliothek) der Cover. Ein unter **Einstellungen → Instanz → Erweiterungen & Domains** gespeicherter Schlüssel hat Vorrang. {since=0.13.0} |
| `PIXABAY_API_KEY` | *leer* | API-Schlüssel für Pixabay in der [Bildbibliothek](#bildbibliothek); ein dort gespeicherter Schlüssel hat Vorrang. {since=0.15.0} |
| `OPENVERSE_CLIENT_ID` / `OPENVERSE_CLIENT_SECRET` | *leer* | Optionale Zugangsdaten für Openverse in der [Bildbibliothek](#bildbibliothek): höhere Grenzen als anonyme Anfragen. {since=0.15.0} |
| `EXPORT_GIT_*` | *leer* | Veraltet: der Git-Export der ganzen Instanz, siehe [In ein Git-Repository übertragen](/markdown-git-export#in-ein-git-repository-uebertragen). Läuft weiter; besser ist der Git-Export der Bereiche. |

### Bildbibliothek {since=0.13.0}

Mit der Bildbibliothek wählen Personen Bilder als [Cover](/pages-and-spaces#seitenaktionen) für Seiten und Einträge. Den Anbieter wählst du unter **Einstellungen → Instanz → Erweiterungen & Domains → Bildbibliothek**: {since=0.15.0}

- **Openverse:** frei lizenzierte Werke, ohne Schlüssel – der Standard ohne Pexels-Schlüssel, die Bibliothek funktioniert also sofort. Nur CC0, Public Domain Mark, CC BY und CC BY-SA; Titel, Urheber und Lizenz stehen am Cover. Zugangsdaten (siehe oben, optional) heben Openverses Grenzen an. {since=0.15.0}
- **Pixabay:** mit einem kostenlosen Schlüssel von [pixabay.com/api/docs](https://pixabay.com/api/docs/), dort eingetragen oder als `PIXABAY_API_KEY`. {since=0.15.0}
- **Pexels:** mit einem vorhandenen Schlüssel (Pexels vergibt keine neuen), dort eingetragen oder als `PEXELS_API_KEY`; damit bleibt **Automatisch** bei Pexels. {since=0.15.0}

Schlüssel werden verschlüsselt gespeichert wie die der KI-Anbieter und nie an einen Browser geschickt. Der Schalter **Bildbibliothek im Cover-Dialog** schaltet sie ganz ab; ausgeschaltet oder wenn dem gewählten Anbieter der Schlüssel fehlt, fehlt der Reiter und die Schnittstelle antwortet mit 404. {since=0.15.0}

- **Ausgehende Verbindungen:** nur zu den Hosts des Anbieters, mit festen Adressmustern, ohne Weiterleitungen, mit Zeit- und Größengrenzen: `api.pexels.com`, `images.pexels.com`; `pixabay.com`, `cdn.pixabay.com`; `api.openverse.org`, dazu `live.staticflickr.com` und `upload.wikimedia.org` für das Original eines gewählten Werks (sonst Openverses Kopie). Die Firewall muss HTTPS zu diesen Hosts erlauben. {since=0.15.0}
- **Datenschutz:** Browser laden auch die Vorschaubilder von Flowplan, nie vom Anbieter. Er erfährt nur die Suchwörter und den Schlüssel der Instanz, keine Personen. {since=0.15.0}
- **Speicher:** Ein gewähltes Bild wird eine Datei der Seite wie ein Upload – mit Kontingent, Upload-Grenze der Person (höchstens 15 MB), Typprüfung und ohne Metadaten. Die Namensnennung wird mit der Datei gespeichert, wie es die Anbieter und Lizenzen verlangen. {since=0.15.0}
- **Grenzen:** je Person 30 Suchen pro Minute (300 pro Stunde), 400 Vorschaubilder und 20 übernommene Bilder in 10 Minuten. Suchergebnisse hält der Server vor: Pexels 10 Minuten, Openverse eine Stunde, Pixabay 24 Stunden, wie es Pixabay verlangt. {since=0.15.0}

## Kalender-Sync

Zwei-Wege-Synchronisierung von Datenbankansichten mit [Google Kalender und Microsoft Outlook / 365](/views#mit-google-kalender-oder-outlook-synchronisieren). Gilt auch für die [Terminbuchung](/appointments#deine-kalender). Jede Person verbindet ihr eigenes Konto; ohne Client-ID bleibt der jeweilige Anbieter ausgeblendet. Flowplan fragt alle zehn Minuten nach Änderungen (Push-Benachrichtigungen der Anbieter werden nicht genutzt – sie bräuchten eine öffentlich erreichbare, beim Anbieter bestätigte HTTPS-Adresse).

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `GOOGLE_CALENDAR_CLIENT_ID` / `GOOGLE_CALENDAR_CLIENT_SECRET` | *leer* | OAuth-Client (Typ „Webanwendung“) aus der Google Cloud Console, mit aktivierter Google Calendar API und den [Bereichen, die ihr nutzt](/appointments#berechtigungen-bei-google-und-microsoft). Weiterleitungs-URI: `<APP_URL>/api/calendar-sync/callback/google`. |
| `MS_CALENDAR_CLIENT_ID` / `MS_CALENDAR_CLIENT_SECRET` | *leer* | App-Registrierung in Microsoft Entra ID (Web-Plattform) mit den [delegierten Berechtigungen, die ihr nutzt](/appointments#berechtigungen-bei-google-und-microsoft), und `offline_access`. Weiterleitungs-URI: `<APP_URL>/api/calendar-sync/callback/microsoft`. |
| `FLOWPLAN_CALDAV_SYNC` | *an* | `off` blendet den Kalender-Sync mit CalDAV-Servern aus (er braucht keine App-Registrierung). {since=0.11.5} |
| `FLOWPLAN_CALDAV_ALLOW_PRIVATE` | *leer* | `true` erlaubt CalDAV-Server (ab 0.16.0 auch iCal-Links von [Räumen](/rooms#externe-kalender), ab 0.17.1 [abonnierte](/device-calendars#kalender-per-ical-link)) im eigenen Netz und dorthin auch `http://`; leer folgt `FLOWPLAN_WEBHOOK_ALLOW_PRIVATE`. {since=0.11.5} |
| `FLOWPLAN_CALDAV_ALLOWED_HOSTS` | *leer* | Nur diese CalDAV-Server dürfen verbunden werden, mit Komma getrennt; `*.example.org` erlaubt alle Unteradressen (für iCloud `*.icloud.com`). Leer: jeder öffentliche Server. Gilt auch für bestehende Verbindungen. {since=0.11.5} |
| `MS_CALENDAR_TENANT` | `common` | `common` (Geschäfts- und private Konten), `organizations` oder die ID eines Mandanten. |

Die Aktualisierungs-Tokens der Personen liegen versiegelt in der Datenbank (wie alle [gespeicherten Geheimnisse](/configuration-storage#gespeicherte-geheimnisse)).

## Chat-Apps

Benachrichtigungen an [Telegram, Gotify, ntfy und Matrix](/notifications#chat-apps). Alles lässt sich auch unter **Einstellungen → Instanz → Chat-Apps** einstellen; dort gespeicherte Werte haben Vorrang.

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `FLOWPLAN_MESSENGERS` | *alle* | Dienste, die Personen verbinden dürfen, durch Komma getrennt: `telegram`, `gotify`, `ntfy`, `matrix`; `off` für keinen. |
| `FLOWPLAN_TELEGRAM_BOT_TOKEN` | *leer* | Token des Telegram-Bots der Instanz (von @BotFather). Damit verbinden Personen Telegram über einen Link mit Einmal-Code, ohne eigenen Bot. |
| `FLOWPLAN_TELEGRAM_API_URL` | `https://api.telegram.org` | Adresse der Bot-API für den Bot der Instanz – ein selbst betriebener [Telegram-Bot-API-Server](https://github.com/tdlib/telegram-bot-api) oder ein Relay/Proxy. Darf im eigenen Netz liegen und `http://` sein. |
| `FLOWPLAN_MESSENGER_ALLOW_PRIVATE` | wie `FLOWPLAN_WEBHOOK_ALLOW_PRIVATE` | `true`: Personen dürfen Server im eigenen Netz angeben (interne Adressen, `http://`) – etwa Gotify oder ntfy im Heimnetz. Sonst sind interne Adressen gesperrt, auch wenn ein Name später auf eine umgestellt wird. |

**Bot der Instanz ohne öffentliche Adresse:** Flowplan nutzt keinen Webhook, sondern fragt die Nachrichten des Bots mit `getUpdates` ab – nur solange ein Verbindungscode wartet (höchstens 15 Minuten). Ausgehendes HTTPS zur Bot-API genügt. Der Bot darf deshalb nicht gleichzeitig einen Webhook haben oder von einem anderen Programm abgefragt werden (Telegram meldet dann einen Konflikt, **Einstellungen → Instanz → Chat-Apps** zeigt ihn an) – nimm einen eigenen Bot nur für Flowplan.

**Ausgehende Verbindungen:** zu `api.telegram.org` (oder der eigenen API-Adresse), `ntfy.sh` und den Servern, die Personen angeben. Sie laufen über dieselbe Prüfung wie Link-Vorschauen und Webhooks: Adresse auflösen, interne Adressen abweisen, genau die geprüfte Adresse verwenden, keine Weiterleitungen. Abgewiesene Versuche erscheinen als Sicherheitsereignis „Interne Adresse abgewiesen (SSRF)“.

Die Tokens der Personen und des Bots speichert Flowplan verschlüsselt wie andere [gespeicherte Geheimnisse](/configuration-storage#gespeicherte-geheimnisse). Fehlt der Schlüssel nach einer Wiederherstellung, muss die Administration den Bot-Token neu eingeben; Verbindungen mit eigenem Token werden nach drei Fehlversuchen ausgeschaltet, und ihre Besitzer erfahren es im Posteingang.

## Workflows

Standards für [Workflows](/workflows); Admins können sie unter [Einstellungen → Instanz → Grenzen & Aufbewahrung](/administration#workflows) überschreiben.

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `FLOWPLAN_WORKFLOWS` | `on` | Hauptschalter; `off`: keine neuen Workflow-Seiten, alle pausiert |
| `FLOWPLAN_WORKFLOW_RUNS_PER_MINUTE` | 60 | Läufe je Minute und Workflow |
| `FLOWPLAN_WORKFLOW_WORKSPACE_RUNS_PER_MINUTE` | 600 | Läufe je Minute und Arbeitsbereich |
| `FLOWPLAN_WORKFLOW_STEPS_PER_RUN` | 200 | Schritte je Lauf |
| `FLOWPLAN_WORKFLOW_CASCADE_DEPTH` | 5 | Tiefe gegenseitiger Auslösung |
| `FLOWPLAN_WORKFLOW_FOREACH_MAX` | 100 | Elemente je „Für jedes“ |
| `FLOWPLAN_WORKFLOW_AI_TOKENS_PER_DAY` | 100000 | KI-Tokens je Workflow und Tag (0 = KI-Knoten aus) |
| `FLOWPLAN_WORKFLOW_MAILS_PER_DAY` | 100 | E-Mails je Workflow und Tag |
| `FLOWPLAN_WORKFLOW_RUN_DAYS` | 30 | Aufbewahrung der Läufe in Tagen |
| `FLOWPLAN_WORKFLOW_MAX_WAIT_DAYS` | 365 | längstes Warten bzw. Freigabefrist |
| `FLOWPLAN_WORKFLOW_ACTIVE_PER_WORKSPACE` | 100 | aktive Workflows je Arbeitsbereich |
| `FLOWPLAN_WORKFLOW_WORKERS` | 4 | gleichzeitige Schritte je Instanz |
| `FLOWPLAN_WORKFLOW_HTTP` | `on` | HTTP-Knoten erlaubt |
| `FLOWPLAN_WORKFLOW_HTTP_HOSTS` | leer | nur diese Hosts (kommagetrennt) |
| `FLOWPLAN_WORKFLOW_HTTP_ALLOW_PRIVATE` | `false` | interne Adressen erlauben (Heimnetz, n8n) |
| `FLOWPLAN_WORKFLOW_EXTERNAL_MAIL` | `on` | E-Mails an Adressen außerhalb der Mitglieder |
| `FLOWPLAN_WORKFLOW_EXTERNAL_MAIL_DYNAMIC` | `off` | {since=0.10.0} solche E-Mails auch an Adressen aus Platzhaltern (Formularantwort, eingehende E-Mail, KI-Antwort); Instanzen, deren Workflows das schon nutzen, behalten es beim Update |
| `FLOWPLAN_WORKFLOW_TEST_RUNS_PER_MINUTE` | 10 | Test- und Probeläufe je Person und Minute |
| `FLOWPLAN_WORKFLOW_PARALLEL_RUNS` | 10 | gleichzeitig laufende Läufe je Workflow (1–100); weitere warten in der Warteschlange |
| `FLOWPLAN_WORKFLOW_RUNS_KEPT` | 10000 | höchstens so viele Läufe je Workflow aufbewahren (100–1.000.000); ältere abgeschlossene werden täglich gelöscht, offene nie |

> [!NOTE]
> **Nur für Entwicklung und Tests:** `FLOWPLAN_WORKFLOW_LEASE_MS` (Standard 120000, die [Lease](/cluster#workflows-im-cluster) eines Schritts), `FLOWPLAN_WORKFLOW_POLL_MS` (5000, wie oft jede Instanz nach fälligen Schritten sieht) und `FLOWPLAN_WORKFLOW_SWEEP_MS` (60000, wie oft abgelaufene Leases zurück in die Warteschlange kommen) verkürzen die Zeiten der Warteschlange in Millisekunden. Im Betrieb nicht setzen.
