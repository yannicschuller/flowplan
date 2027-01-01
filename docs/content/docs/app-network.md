---
keywords: Apps, HTTP, HTTPS, eigenes Netz, LAN, Heimnetz, Zertifikat, selbstsigniert, eigene CA, Fingerabdruck, Cloudflare Access, Pangolin, Service-Token, eigene Header, Proxy-Anmeldung
new: hinter-cloudflare-access-oder-pangolin 2026-12-04
---

# Apps: eigenes Netz und Zertifikate

Die Apps für iPhone, iPad, Android und den Desktop verbinden sich auch mit einer Instanz im eigenen Netz ohne HTTPS, mit eigenem Zertifikat oder hinter einem Proxy mit eigener Anmeldung. Wie die Apps sonst funktionieren, steht unter [Mobile Apps](/mobile-apps) und [Desktop-App](/desktop-app).

## Instanz im eigenen Netz ohne HTTPS

Beim ersten Start (oder unter **Profil hinzufügen**) gibst du die Adresse deiner Instanz ein. Ohne `http://` davor nimmt die App immer HTTPS an. Eine reine `http://`-Adresse nimmt sie nur an, wenn die Instanz **im lokalen Netz** läuft – öffentliche Domains und Adressen brauchen immer HTTPS.

| Funktioniert mit `http://` | iPhone und iPad | Android |
| --- | --- | --- |
| Private IP-Adressen: `192.168.x.x`, `10.x.x.x`, `172.16.x.x`–`172.31.x.x` | ja | ja |
| Tailscale- und CGNAT-Adressen `100.64.x.x`–`100.127.x.x`, Link-local `169.254.x.x` | ja | ja |
| IPv6 im lokalen Netz (`fd…`, `fe80…`), `localhost` | ja | ja |
| Namen ohne Punkt, z. B. `http://nas:3000` | ja | ja |
| `.local`-Namen, z. B. `http://flowplan.local:3000` | ja | ja |
| `.lan`, `.home.arpa`, `.internal`, z. B. `http://flowplan.lan` | **nein** | ja |
| Öffentliche Domains und IPs, auch Tailscale-Namen `*.ts.net` | nein (nur HTTPS) | nein (nur HTTPS) |

Auf iPhone und iPad erlaubt iOS unverschlüsselte Verbindungen nur zu IP-Adressen, Namen ohne Punkt und `.local`-Namen. Für eine Instanz unter `flowplan.lan` gibst du dort die IP-Adresse ein (`http://192.168.1.20:3000`) – oder richtest HTTPS ein. Die App sagt das beim Verbinden, statt eine leere Seite zu zeigen. Beim ersten Verbinden fragt iOS außerdem, ob Flowplan auf Geräte im lokalen Netz zugreifen darf: **Erlauben** tippen.

Sobald eine `http://`-Adresse im Feld steht, warnt die App vor dem Verbinden:

- **Passwörter und alle Inhalte gehen unverschlüsselt durchs Netz.** Das ist nur in einem Netz in Ordnung, dem du vertraust.
- **Ohne HTTPS fehlen** Passkeys, verschlüsselte Bereiche, Sprachnotizen in Seiten und auf Android die Offline-Kopie (auf iPhone und iPad hält die App die Offline-Kopie selbst, sie funktioniert auch so).
- **Benachrichtigungen** kommen von einer Instanz, die nur im lokalen Netz erreichbar ist, meist nicht an: Das [Push-Relay](/configuration-ai-push#push-relay-und-ende-zu-ende-verschluesselung) muss die Instanz aus dem Internet erreichen.

Für den echten Betrieb richte HTTPS ein, siehe [Ohne HTTPS](/installation#ohne-https). Mit einem Tailscale-Namen (`*.ts.net`) bekommst du HTTPS auch ohne öffentliche Domain.

## Eigene Zertifikate

Nutzt deine Instanz ein selbstsigniertes Zertifikat oder eine eigene Zertifizierungsstelle (CA), installierst du das CA-Zertifikat am besten auf dem Gerät:

- **iPhone/iPad:** Lade es (z. B. in Safari oder per AirDrop), installiere es unter **Einstellungen → Allgemein → VPN und Geräteverwaltung** und schalte unter **Einstellungen → Allgemein → Info → Zertifikatsvertrauenseinstellungen** das volle Vertrauen ein. iOS verlangt den Servernamen im Feld „Alternativer Name“ (subjectAltName) und höchstens 825 Tage Gültigkeit.
- **Android:** **Einstellungen → Sicherheit → Verschlüsselung und Anmeldedaten → Zertifikat installieren → CA-Zertifikat**. Die App vertraut Zertifizierungsstellen, die du selbst installiert hast.

Ohne installiertes Zertifikat zeigt die App beim Verbinden Aussteller, Gültigkeit und SHA-256-Fingerabdruck. Auf **Android** kannst du dann **Diesem Zertifikat vertrauen** wählen: Die App vertraut genau diesem Zertifikat, nur für diese Instanz. Ändert es sich, lädt die App nichts und fragt erneut; entfernen kannst du es in den App-Einstellungen. Die Offline-Kopie funktioniert auf Android nur mit installierter Zertifizierungsstelle, nicht mit einem so bestätigten Zertifikat. Auf **iPhone und iPad** erklärt die App, wie du das Zertifikat installierst. Ab App-Version 1.0.12.

## Hinter Cloudflare Access oder Pangolin

Sitzt vor deiner Instanz ein Proxy mit eigener Anmeldung – Cloudflare Access, Pangolin mit Authentifizierung oder ein ähnlicher Reverse Proxy –, zeigt der Browser erst dessen Anmeldung und dann Flowplan. Die Apps lösen das in zwei Teilen. Ab App-Version 1.2.1 (iPhone, iPad, Android) und Desktop-App 1.4.1.

- **Eigene Header pro Profil** (bis zu zehn) tragen ein Token des Proxys, z. B. ein Service-Token von Cloudflare Access. Sie gehen bei jeder Anfrage der App an genau diese Instanz mit (gleiches Schema, gleicher Host und Port) und nie an andere Adressen – nicht an das Push-Relay, nicht an Update-Prüfungen, nicht an andere Profile. Die Werte liegen verschlüsselt auf dem Gerät (Schlüsselbund, Android Keystore, Schlüsselspeicher des Desktops); die App zeigt nur ihre Namen.
- **Desktop:** Die Header allein genügen – die Desktop-App schickt sie auch bei jeder Anfrage ihres Fensters mit.
- **iPhone, iPad, Android:** Die Header dienen den eigenen Anfragen der App – Verbindungsprüfung, Widgets, Benachrichtigungen, Erfassen und Teilen-Menü. Das **Fenster** meldet sich wie ein Browser beim Proxy selbst an: Seine Anmeldeseite öffnet sich einmal in der App, danach trägt das Sitzungs-Cookie des Proxys die Seite. Läuft diese Sitzung ab, zeigt das Fenster die Anmeldung des Proxys erneut.

::: tabs
== Cloudflare Access

::: steps

1. Öffne im Cloudflare-Dashboard **Zero Trust → Access controls → Service credentials → Service Tokens** und leg ein Service-Token an. Kopiere **Client ID** und **Client Secret** – das Secret wird nur einmal angezeigt.
2. Deine Access-Anwendung für Flowplan braucht **zwei Richtlinien**: eine mit der Aktion **Allow** für dich (deine E-Mail-Adresse mit Einmal-PIN oder dein Identitätsanbieter) – für den Browser und das Fenster der Mobil-App – und eine mit der Aktion **Service Auth**, die das Service-Token einschließt – für die eigenen Anfragen der Apps.
3. Gib in der App die Adresse ein, öffne **Erweitert** und trag zwei Header ein: `CF-Access-Client-Id` mit der Client ID und `CF-Access-Client-Secret` mit dem Client Secret.
4. Auf iPhone, iPad und Android meldest du dich im Fenster einmal bei Cloudflare Access an (z. B. mit der Einmal-PIN), dann bei Flowplan.

:::

== Pangolin

::: steps

1. Öffne in Pangolin **Access Control → Shareable Links** und leg einen Link für die Flowplan-Ressource an (ohne Ablauf, wenn die App dauerhaft funktionieren soll). Unter **Access Token Usage** stehen Token-ID und Token.
2. Lass die normale Pangolin-Anmeldung der Ressource eingeschaltet – für den Browser und das Fenster der Mobil-App.
3. Gib in der App die Adresse ein, öffne **Erweitert** und trag die Header `P-Access-Token-Id` mit der Token-ID und `P-Access-Token` mit dem Token ein.
4. Auf iPhone, iPad und Android meldest du dich im Fenster einmal bei Pangolin an, dann bei Flowplan.

:::
:::

Wo du sie einträgst:

- **iPhone, iPad, Android:** beim Hinzufügen eines Profils unter **Erweitert**; für ein bestehendes Profil in den App-Einstellungen unter **Erweitert → Eigene HTTP-Header für …** (für das aktive Profil).
- **Desktop:** beim Hinzufügen unter **Erweitert**; für ein bestehendes Profil unter **Profile verwalten … → Header bearbeiten**. Lässt du das Feld eines gespeicherten Werts leer, bleibt er.

Landet die Verbindungsprüfung trotzdem bei einer Anmeldung oder Abweisung des Proxys, sagt die App: „Die Instanz antwortet mit einer Anmeldeseite eines Proxys – trag unter Erweitert die Header ein, die dein Proxy erwartet.“ `Authorization`, `Cookie`, `Host` und andere Header, die App, System oder Proxy selbst setzen, gehen nicht – ihr eigenes `Authorization` schickt die App schon an Flowplan.

> [!NOTE]
> Die Anmeldung bei Flowplan mit **Passkey oder SSO** läuft im Anmeldefenster des Systems oder im Browser – ohne die Header und ohne die Proxy-Sitzung des Fensters. Das klappt, wenn der Proxy einen Browser mit seiner eigenen Anmeldung durchlässt (du meldest dich dort dann noch einmal an); sonst meldest du dich im Fenster mit E-Mail und Passwort an.
