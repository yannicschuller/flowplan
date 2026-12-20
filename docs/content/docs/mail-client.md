---
keywords: Mail, E-Mail, Mail-Client, Postfach, IMAP, SMTP, Gmail, Outlook, Microsoft 365, OAuth, Datenschutz, Verschlüsselung, Relay, Passphrase
---

# Mail-Client

Mit dem Mail-Client liest und schreibt jede Person ihre eigenen E-Mails in Flowplan – so gebaut, dass der Server und die Admins der Instanz weder Mails noch Zugangsdaten lesen können.

**Mehr zum Thema:** [Die Instanz verwalten](/administration) · [Funktionen der Instanz](/instance-features) · [Verschlüsselte Bereiche](/encrypted-spaces) · [KI](/ai)

## Einschalten {since=0.15.1}

Der Mail-Client ist auf jeder Instanz zunächst **aus**. Admins schalten ihn unter **Einstellungen → Instanz → Name & Version → Mail → Mail-Client einschalten** ein. Dann bekommt jede Person einen Tab **Mail** neben **Seiten**, **Chat** und **Kalender** und verbindet dort ihre eigenen Mailkonten. Wer den Tab nicht braucht, blendet ihn im Menü der Tab-Leiste (Rechtsklick oder lange drücken) für sich aus.

Ausgeschaltet gibt es keinen Tab, und der Server beantwortet jede Anfrage an den Mail-Client mit „nicht gefunden“. Die Umgebungsvariable `FLOWPLAN_MAIL_CLIENT=off` schaltet ihn fest aus, auch wenn er in den Einstellungen an ist. Demo-Konten bekommen den Mail-Client nie.

## Was der Server sieht – und was nicht {since=0.15.1}

Browser können nicht selbst mit einem Mailserver sprechen. Flowplan leitet die Verbindung deshalb über den eigenen Server weiter (ein **Relay**) – aber verschlüsselt: Der Browser baut die TLS-Verbindung zum Mailserver selbst auf, der Server reicht nur die verschlüsselten Bytes durch.

| | Für den Server sichtbar |
| --- | --- |
| Inhalt der Mails, Betreff, Absender, Empfänger, Anhänge | nein |
| Passwörter und Anmeldetoken der Mailkonten | nein |
| Dass eine Person den Mail-Client nutzt | ja |
| Wann eine Verbindung besteht und wie viele Bytes fließen | ja |
| Mit welchem Mailserver (Hostname) verbunden wird | ja, beim Verbindungsaufbau – im Arbeitsspeicher, nicht pro Person gespeichert |
| Größe des verschlüsselten Tresors | ja |

Die Mailkonten einer Person stehen in ihrem **Mail-Tresor**: verschlüsselt im Browser mit einer eigenen **Mail-Passphrase**, die der Server nie erfährt – nicht das Anmeldepasswort, so dass auch ein Admin, der das Passwort zurücksetzt, nichts öffnen kann. Beim Einrichten zeigt Flowplan einmal einen **Wiederherstellungsschlüssel**; ein Passkey kann den Tresor ebenfalls öffnen. Wer Passphrase und Wiederherstellungsschlüssel verliert, setzt den Tresor zurück und verbindet die Konten neu – die Mails selbst bleiben beim Mailanbieter. Zwischengespeicherte Mails liegen nur auf dem Gerät, ebenfalls verschlüsselt.

> [!IMPORTANT]
> Wie bei [verschlüsselten Bereichen](/encrypted-spaces) gilt: Eine Web-App führt den Code aus, den der Server ausliefert. Gegen eine Instanz, die absichtlich veränderten Code verteilt, schützt die Verschlüsselung nicht. Sie schützt gegen das Mitlesen auf dem Server, in Logs und in Sicherungen. Wer dem Betreiber einer Instanz gar nicht vertraut, verbindet dort keine Mailkonten.

## KI für Mail {since=0.15.1}

Mit **KI für Mail** (Standard: aus) kann eine Person aus einer Mail eine Zusammenfassung, Aufgaben oder einen Antwortentwurf machen lassen. Das geschieht nur auf Klick und nach einem Hinweis: Dann geht der Text dieser einen Mail über den Server an den [KI-Anbieter](/ai) der Instanz – für genau diese Aktion verlässt er also die Verschlüsselung. Ohne den Schalter bietet der Mail-Client keine KI an.

## Anmeldung mit Google und Microsoft {since=0.15.1}

Ohne weitere Einrichtung verbinden Personen ihre Konten mit IMAP und SMTP und einem Passwort (bei Gmail und Microsoft ein App-Passwort). Für **Mit Google anmelden** und **Mit Microsoft anmelden** tragen Admins die **öffentliche Client-ID** einer eigenen OAuth-App ein:

- **Google: öffentliche Client-ID** – eine ID der Form `…apps.googleusercontent.com`.
- **Microsoft: Anwendungs-ID** – die GUID der App-Registrierung, als öffentlicher Client.

Die Anmeldung läuft ganz im Browser (OAuth mit PKCE); ein Client-Secret wird nie gebraucht und lässt sich nicht eintragen. Erst mit einer Client-ID erlaubt die Content Security Policy der Seiten Anfragen an `https://oauth2.googleapis.com` bzw. `https://login.microsoftonline.com`.

## Grenzen des Relays {since=0.15.1}

Damit das Relay kein offener Proxy wird, verbindet es nur zu den Mail-Ports **993** (IMAP), **465** und **587** (SMTP) und nur zu öffentlichen Adressen: Interne Netze, Loopback, Link-local (auch `169.254.169.254`), CGNAT, Multicast und reservierte Bereiche – auch als IPv4-in-IPv6 – sind immer gesperrt. Der Server löst den Hostnamen selbst auf und verbindet zu genau der geprüften Adresse.

| Einstellung | Standard | |
| --- | --- | --- |
| **Verbindungen je Person** | 4 | Gleichzeitige Verbindungen zu Mailservern, je Serverprozess |
| **Datenmenge je Person und Tag** | 2048 MB | Beide Richtungen zusammen; 0 = unbegrenzt |
| **Nur diese Mailserver** | leer | Leer: alle öffentlichen. Sonst je Zeile ein Hostname (gilt auch für Subdomains), `*.domain`, eine IP-Adresse oder ein CIDR-Bereich |
| **Gesperrte Mailserver** | leer | Gleiche Schreibweise; gewinnt gegen die Liste oben |

Eine Verbindung ohne Daten endet nach 30 Minuten, ein Verbindungsaufbau nach 15 Sekunden. Endet die Sitzung der Person oder wird der Mail-Client ausgeschaltet, schließt das Relay ihre Verbindungen innerhalb weniger Minuten.

Ein Reverse Proxy vor Flowplan muss WebSockets unter `/api/mail/relay` durchlassen (Header `Upgrade` und `Connection`); die meisten tun das von selbst.
