---
keywords: Mail, E-Mail, Mail-Client, Datenschutz, Verschlüsselung, Relay, Mail-Tresor, Passphrase, Wiederherstellungsschlüssel, KI für Mail, Microsoft 365, OAuth, PKCE, Gmail App-Passwort, Outlook, iCloud, GMX, WEB.DE, Yahoo, Fastmail, Posteo, mailbox.org, Telekom, offener Proxy, WebSocket, Reverse Proxy
---

# Mail: Datenschutz und Relay

Was der Server vom [Mail-Client](/mail-client) sieht und was nicht, wie Admins KI für Mail und die Anmeldung mit Microsoft einrichten, wie du dich bei bekannten Anbietern anmeldest, und die Grenzen, die das Relay vor dem Missbrauch als offener Proxy schützen.

**Mehr zum Thema:** [Mail-Client](/mail-client) · [Verschlüsselte Bereiche](/encrypted-spaces) · [Funktionen der Instanz](/instance-features) · [KI](/ai) · [Die Instanz verwalten](/administration)

## Was der Server sieht – und was nicht {since=0.16.0}

Browser können nicht selbst mit einem Mailserver sprechen. Flowplan leitet die Verbindung deshalb über den eigenen Server weiter (ein **Relay**) – aber verschlüsselt: Der Browser baut die TLS-Verbindung zum Mailserver selbst auf, der Server reicht nur die verschlüsselten Bytes durch.

| | Für den Server sichtbar |
| --- | --- |
| Inhalt der Mails, Betreff, Absender, Empfänger, Anhänge | nein, außer die Person lässt [den Server nachsehen](#neue-mails-die-der-server-abruft) |
| Passwörter und Anmeldetoken der Mailkonten | nein, mit derselben Ausnahme |
| Dass eine Person den Mail-Client nutzt | ja |
| Wann eine Verbindung besteht und wie viele Bytes fließen | ja |
| Mit welchem Mailserver (Hostname) verbunden wird | ja, beim Verbindungsaufbau – im Arbeitsspeicher, nicht pro Person gespeichert |
| Größe des verschlüsselten Tresors | ja |
| Domains der angezeigten Mails (`example.com`) | nur mit eingeschalteten [Website-Symbolen](#website-symbole-neben-mails) |

Die Mailkonten einer Person stehen in ihrem **Mail-Tresor**: verschlüsselt im Browser mit einer eigenen **Mail-Passphrase**, die der Server nie erfährt – nicht das Anmeldepasswort, so dass auch ein Admin, der das Passwort zurücksetzt, nichts öffnen kann. Beim Einrichten zeigt Flowplan einmal einen **Wiederherstellungsschlüssel**; ein Passkey kann den Tresor ebenfalls öffnen. Wer Passphrase und Wiederherstellungsschlüssel verliert, setzt den Tresor zurück und verbindet die Konten neu – die Mails selbst bleiben beim Mailanbieter. Zwischengespeicherte Mails liegen nur auf dem Gerät, ebenfalls verschlüsselt.

> [!IMPORTANT]
> Wie bei [verschlüsselten Bereichen](/encrypted-spaces) gilt: Eine Web-App führt den Code aus, den der Server ausliefert. Gegen eine Instanz, die absichtlich veränderten Code verteilt, schützt die Verschlüsselung nicht. Sie schützt gegen das Mitlesen auf dem Server, in Logs und in Sicherungen. Wer dem Betreiber einer Instanz gar nicht vertraut, verbindet dort keine Mailkonten.

## Neue Mails im Hintergrund auf Handy und Tablet

In der App für iPhone, iPad und Android (neuer als 1.6.2) schaltest du in den Mail-Einstellungen je Konto **Neue Mails im Hintergrund prüfen (nur auf diesem Gerät)** ein. Die App fragt dann selbst beim Mailserver nach, auch wenn Flowplan zu oder Mail gesperrt ist, und meldet neue Mails mit Absender und Betreff, nie den Inhalt. Ein Tipp öffnet die Mail, und das App-Symbol zählt die ungelesenen mit. Bei **Nicht stören** bleibt sie still.

**Wie oft geprüft wird, entscheidet das System.** Android prüft etwa alle 15 Minuten, im Energiesparmodus seltener. Auf iPhone und iPad bestimmt iOS den Zeitpunkt: oft vergehen Stunden, und wenn du die App in der App-Übersicht nach oben wegwischst, prüft sie erst wieder, nachdem du sie geöffnet hast. Für eilige Mails eignet sich das nicht.

- **Was die App bekommt:** die Anmeldung dieses einen Kontos, direkt aus dem entsperrten Mail-Tresor. Der Server sieht sie nie.
- **Wo sie liegt:** nur auf diesem Gerät, im Schlüsselbund bzw. Schlüsselspeicher des Systems. Sie ist vom Gerät geschützt, aber nicht von deiner Mail-Passphrase oder Face ID.
- **Wann sie verschwindet:** wenn du den Haken wegnimmst, das Konto entfernst, den Tresor löschst, dich abmeldest oder das Profil entfernst.
- **Neues Passwort oder Microsoft:** Die App bekommt die neue Anmeldung, wenn du Mail öffnest und entsperrst. Eine Microsoft-Anmeldung gilt nur etwa einen Tag; danach ruht die Prüfung bis dahin.
- **Nicht möglich** sind Mailserver mit privater Adresse und mehr als 10 Postfächer pro Gerät.

## Neue Mails, die der Server abruft {since=0.17.2}

Solange Mail gesperrt ist, kann niemand außer dir deine Konten öffnen, deshalb steht am Mail-Tab dann keine Zahl. Möchtest du eine, setze in den Mail-Einstellungen je Konto den Haken bei **Auf dem Server nach neuen Mails sehen** (Standard: aus). Der Server sieht dann etwa alle fünf Minuten im Posteingang nach, und der Tab zeigt die ungelesenen Mails auch, solange Mail gesperrt ist. Sobald du entsperrst, zählt dein Browser wieder selbst.

> [!WARNING]
> Für dieses eine Konto gibst du damit die Verschlüsselung auf. Der Server bekommt die Anmeldung und könnte damit das ganze Postfach lesen, ebenso wer den Server betreibt. Alle anderen Konten bleiben verschlüsselt im Tresor.

- **Was der Server bekommt:** Mailserver, Benutzername und Passwort des Kontos, aus deinem entsperrten Tresor.
- **Was er liest:** die Zahl der ungelesenen Mails im Posteingang. Er markiert nichts als gelesen, speichert keine Mails, Betreffs oder Absender und schreibt nichts davon ins Protokoll.
- **Wie er die Anmeldung aufbewahrt:** verschlüsselt mit dem Schlüssel der Instanz, in der Datenbank und damit auch in Sicherungen. Keine Seite und keine API zeigt sie wieder an, auch dir oder einem Admin nicht.
- **Wie er sich verbindet:** verschlüsselt, mit geprüftem Zertifikat und nur mit Servern, die das [Relay](#grenzen-des-relays) erlaubt. Diese Daten zählen zu deinem Tageslimit.
- **Wann die Anmeldung gelöscht wird:** wenn du den Haken wegnimmst, das Konto entfernst oder teilst oder den Tresor löschst, und wenn dein Flowplan-Konto gesperrt, zusammengeführt oder gelöscht wird. Frühere Sicherungen enthalten sie noch. Ändere im Zweifel das Passwort oder widerrufe das App-Passwort beim Anbieter.
- **Wann es pausiert:** Lehnt der Mailserver die Anmeldung ab, etwa nach einem Passwortwechsel, steht das in den Mail-Einstellungen. Ändere das Passwort im Konto, dann geht es weiter. Ist der Server nicht erreichbar, versucht er es erneut, mit immer größerem Abstand.

Einschalten kannst nur du, in deinem Browser; Admins und API-Tokens können es nicht. Nicht möglich ist es für **geteilte Postfächer** und für Konten mit **Mit Microsoft anmelden**: Microsoft beendet eine solche Anmeldung nach etwa einem Tag und ändert sie bei jeder Nutzung.

Admins verbieten es für die ganze Instanz mit `FLOWPLAN_MAIL_FETCH=off` ([Konfiguration](/configuration#betrieb)); der Server löscht dann die Anmeldungen, die er hat. Schalten sie den Mail-Client in den Einstellungen aus, pausiert der Abruf nur.

### Anhänge speichern

Darunter kannst du **Anhänge auf dem Server speichern** ankreuzen. Der Server legt dann die Anhänge der Mails, die ab da im Posteingang ankommen, als Dateien im Ordner **Mail-Anhänge** in deinem privaten Bereich ab, in dem Arbeitsbereich, in dem du gerade bist. Den Ordner siehst nur du. Teilst du ihn oder seinen Bereich, kommen die nächsten Anhänge in einen neuen privaten Ordner.

- Die Dateien zählen zu deinem Speicher, und es gilt die Größengrenze für hochgeladene Dateien. Ist ein Anhang zu groß, fehlt er; ist dein Speicher voll, warten neue Anhänge, bis Platz ist. Beides zeigen die Mail-Einstellungen.
- Jede Datei wird einmal gespeichert. Bilder, die zum Text gehören, etwa Logos in Signaturen, bleiben weg.
- Schaltest du es aus, bleiben die Dateien. Es sind normale Dateien, nicht verschlüsselt wie der Mail-Tresor.

## Website-Symbole neben Mails {since=0.17.1}

In den Mail-Einstellungen schaltest du je Mailkonto **Website-Symbole neben den Mails zeigen** ein (Standard: aus). Vor jeder Zeile stehen dann die Initialen und, sobald es da ist, das Symbol der Website: im Posteingang die des Absenders, in **Gesendet** die des ersten Empfängers.

Kein Symboldienst ist beteiligt. Dein Flowplan-Server fragt die Website der Domain selbst, zuerst die genaue Domain (`news.example.com`), dann die Hauptdomain (`example.com`). Das bedeutet:

- **Dein Server** erfährt die Domains der angezeigten Mails, nicht die Adressen und nichts vom Inhalt. Er schreibt sie nicht ins Protokoll und bewahrt die Symbole 30 Tage verschlüsselt auf, für jede Person getrennt. Schaltest du alle Konten aus, löscht er sie.
- **Die Website** sieht eine Anfrage von deinem Server, nicht von dir. Verwendet ein Absender für jeden Empfänger eine eigene Subdomain, kann er daran erkennen, dass seine Mail in der Liste stand.
- **Spam**: Für den Spam-Ordner fragt Flowplan nie. Spam, der in einem anderen Ordner landet, löst aber eine Anfrage an seine Domain aus.

Der Server fragt nur öffentliche Websites über HTTPS und zeichnet jedes Symbol als kleines Bild neu. Hat eine Website keines oder nur eine SVG-Datei, bleiben die Initialen.

{since=0.17.2} **Für die ganze Instanz abschalten:** Admins schalten unter **Einstellungen → Instanz → Name & Version → Mail** den Schalter **Website-Symbole neben Mails erlauben** aus (Standard: an). Der Server fragt dann keine Website mehr und löscht die gespeicherten Symbole. In den Mail-Einstellungen steht, warum der Schalter nicht verfügbar ist; die eigene Wahl gilt wieder, sobald Admins es erlauben.

## KI für Mail {since=0.16.0}

Mit **KI für Mail** (Standard: aus) kann eine Person aus einer Mail eine Zusammenfassung, Aufgaben oder einen Antwortentwurf machen lassen. Das geschieht nur auf Klick und nach einem Hinweis: Dann geht der Text dieser einen Mail über den Server an den [KI-Anbieter](/ai) der Instanz – für genau diese Aktion verlässt er also die Verschlüsselung. Ohne den Schalter bietet der Mail-Client keine KI an.

## Anmeldung mit Microsoft, Gmail mit App-Passwort {since=0.16.0}

Ohne weitere Einrichtung verbinden Personen ihre Konten mit IMAP und SMTP und einem Passwort (bei Gmail ein App-Passwort). Für **Mit Microsoft anmelden** tragen Admins die **Anwendungs-ID** einer eigenen App-Registrierung ein – die GUID, als öffentlicher Client (Plattform „Single-Page-Anwendung“, Umleitungs-URI `https://<deine Instanz>/mail/oauth`).

Die Anmeldung läuft ganz im Browser (OAuth mit PKCE); ein Client-Secret wird nie gebraucht und lässt sich nicht eintragen. Erst mit einer Anwendungs-ID erlaubt die Content Security Policy der Seiten Anfragen an `https://login.microsoftonline.com`.

Eine Anmeldung mit Google gibt es bewusst nicht: Google verlangt für Web-Apps ein Client-Secret, der Tausch gegen das Token müsste dann über den Server laufen – und der Server sähe das Token. Gmail verbindet sich deshalb mit einem App-Passwort, das nur verschlüsselt im Tresor liegt.

## Bekannte Anbieter {since=0.16.0}

Diese Anbieter kennt Flowplan und trägt die Server selbst ein.

| Anbieter | Anmeldung |
| --- | --- |
| **Gmail**, Google Workspace | App-Passwort (Bestätigung in zwei Schritten an, dann `myaccount.google.com/apppasswords`); IMAP in den Gmail-Einstellungen an. Workspace: **Manuell einrichten**. |
| **Outlook.com**, Hotmail, Live, **Microsoft 365** | **Mit Microsoft anmelden** (einfache Passwörter lehnt Microsoft meist ab), sobald die Admins eine Anwendungs-ID eingetragen haben. |
| **iCloud** | App-Passwort von `account.apple.com` (Anmeldung und Sicherheit). |
| **Yahoo**, **Fastmail** | App-Passwort. |
| **GMX**, **WEB.DE** | Dein Passwort; vorher POP3/IMAP in den Einstellungen des Webmailers einschalten. |
| **Posteo**, **mailbox.org**, **Telekom** | Dein Passwort (Telekom: das E-Mail-Passwort). |
| **Eigener Server** | **Manuell einrichten** (siehe [Grenzen](/mail-client#grenzen)). |

Ein Server, der nur aus dem Firmennetz oder VPN erreichbar ist, lässt sich nicht verbinden.

## Grenzen des Relays {since=0.16.0}

Damit das Relay kein offener Proxy wird, verbindet es nur zu den Mail-Ports **993** (IMAP), **465** und **587** (SMTP) und nur zu öffentlichen Adressen: Interne Netze, Loopback, Link-local (auch `169.254.169.254`), CGNAT, Multicast und reservierte Bereiche – auch als IPv4-in-IPv6 – sind immer gesperrt. Der Server löst den Hostnamen selbst auf und verbindet zu genau der geprüften Adresse.

| Einstellung | Standard | |
| --- | --- | --- |
| **Verbindungen je Person** | 4 | Gleichzeitige Verbindungen zu Mailservern, je Serverprozess |
| **Datenmenge je Person und Tag** | 2048 MB | Beide Richtungen zusammen; 0 = unbegrenzt |
| **Nur diese Mailserver** | leer | Leer: alle öffentlichen. Sonst je Zeile ein Hostname (gilt auch für Subdomains), `*.domain`, eine IP-Adresse oder ein CIDR-Bereich |
| **Gesperrte Mailserver** | leer | Gleiche Schreibweise; gewinnt gegen die Liste oben |

Eine Verbindung ohne Daten endet nach 30 Minuten, ein Verbindungsaufbau nach 15 Sekunden. Endet die Sitzung der Person oder wird der Mail-Client ausgeschaltet, schließt das Relay ihre Verbindungen innerhalb weniger Minuten.

Ein Reverse Proxy vor Flowplan muss WebSockets unter `/api/mail/relay` durchlassen (Header `Upgrade` und `Connection`); die meisten tun das von selbst.
