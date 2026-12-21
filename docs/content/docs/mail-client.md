---
keywords: Mail, E-Mail, Mail-Client, Postfach, IMAP, SMTP, Gmail, Outlook, Microsoft 365, OAuth, Datenschutz, Verschlüsselung, Relay, Passphrase, geteiltes Postfach, Mail-Karte
---

# Mail-Client

Mit dem Mail-Client liest und schreibt jede Person ihre eigenen E-Mails in Flowplan – so gebaut, dass der Server und die Admins der Instanz weder Mails noch Zugangsdaten lesen können.

**Mehr zum Thema:** [Aufgaben](/tasks-in-documents) · [Die Instanz verwalten](/administration) · [Funktionen der Instanz](/instance-features) · [Verschlüsselte Bereiche](/encrypted-spaces) · [KI](/ai)

## Einschalten {since=0.15.1}

Der Mail-Client ist auf jeder Instanz zunächst **aus**. Admins schalten ihn unter **Einstellungen → Instanz → Name & Version → Mail → Mail-Client einschalten** ein. Dann bekommt jede Person einen Tab **Mail** neben **Seiten**, **Chat** und **Kalender** und verbindet dort ihre eigenen Mailkonten. Wer den Tab nicht braucht, blendet ihn im Menü der Tab-Leiste (Rechtsklick oder lange drücken) für sich aus.

Ausgeschaltet gibt es keinen Tab, und der Server beantwortet jede Anfrage an den Mail-Client mit „nicht gefunden“. Die Umgebungsvariable `FLOWPLAN_MAIL_CLIENT=off` schaltet ihn fest aus, auch wenn er in den Einstellungen an ist. Demo-Konten bekommen den Mail-Client nie.

## Mail einrichten {since=0.15.1}

Öffne den Tab **Mail** in der Seitenleiste (oder **Mail öffnen** in der Suche). Beim ersten Mal führt Flowplan durch **Mail einrichten**:

1. Wähle eine **Mail-Passphrase** – mindestens 10 Zeichen, nicht dein Anmeldepasswort. Ein Hinweis unter dem Feld zeigt, wie stark sie ist; ein Satz aus mehreren Wörtern ist gut zu merken und stark.
2. Flowplan zeigt einmal deinen **Wiederherstellungsschlüssel**. Kopiere ihn oder lade ihn herunter und bewahre ihn sicher auf, dann bestätige und schließe die Einrichtung ab.
3. Mit **Konto hinzufügen** verbindest du dein erstes Postfach.

Nach dem Neuladen und nach einer Weile ohne Aktivität ist Mail **gesperrt**: Die Schlüssel sind dann aus dem Speicher des Browsers verschwunden. Entsperre mit der Passphrase, einem Passkey oder – bei vergessener Passphrase – mit dem Wiederherstellungsschlüssel und einer neuen Passphrase. Nach wie vielen Minuten Mail sich sperrt, stellst du in den **Mail-Einstellungen** (Zahnrad) ein, Standard sind 30 Minuten. Dort änderst du auch die Passphrase, erzeugst einen neuen Wiederherstellungsschlüssel, fügst einen **Passkey zum Entsperren** hinzu oder löschst den Tresor.

**Schneller entsperren mit Touch ID, Face ID oder Windows Hello:** Hat dein Gerät eine eingebaute Anmeldung per Fingerabdruck oder Gesicht, fragt Flowplan nach dem Entsperren mit der Passphrase einmal **Nächstes Mal mit … entsperren?**. **Einrichten** legt auf diesem Gerät einen Passkey an, der den Tresor öffnet; danach erscheint auf dem Sperrbildschirm **Mit Passkey entsperren**. **Später** fragt beim nächsten Entsperren wieder, **Nicht mehr fragen** merkt sich das Gerät für dich. Solange kein Passkey eingerichtet ist, führt eine Zeile auf dem Sperrbildschirm zur Einstellung. Der Passkey braucht die PRF-Erweiterung von WebAuthn (die meisten aktuellen Browser können sie); kann er sie nicht, sagt Flowplan das, und die Passphrase bleibt der Weg. In der iPhone- und Android-App fragt Flowplan nicht: Ihre Web-Ansicht kann solche Passkeys nicht nutzen. {since=0.15.1}

## Konten hinzufügen {since=0.15.1}

Gib deine Mailadresse ein: Flowplan sucht die Servereinstellungen in deinem Browser – in einer eingebauten Liste bekannter Anbieter und in der öffentlichen Anbieterdatenbank von Thunderbird. Findet es nichts, rät es (`imap.` und `smtp.` vor der Domain); mit **Manuell einrichten** trägst du die Server selbst ein.

- **Passwort:** Viele Anbieter (Gmail, iCloud, Yahoo, Fastmail) verlangen für Mailprogramme ein **App-Passwort**, das du in den Sicherheitseinstellungen deines Mailkontos erstellst. Bei GMX und WEB.DE musst du IMAP zuerst einschalten.
- **Gmail:** nur mit einem **App-Passwort**. Schalte in deinem Google-Konto die Bestätigung in zwei Schritten ein, erstelle unter `myaccount.google.com/apppasswords` ein App-Passwort und trage es als Passwort ein; IMAP muss in den Gmail-Einstellungen an sein. Flowplan zeigt das beim Einrichten an.
- **Mit Microsoft anmelden:** nur, wenn die Admins eine Anwendungs-ID eingetragen haben (siehe unten). Ein Fenster von Microsoft öffnet sich; Flowplan bekommt nur das Anmeldetoken, nicht dein Passwort.

**Verbindung testen und speichern** meldet sich zur Probe bei IMAP und SMTP an und legt das Konto erst danach in deinen Tresor. Du kannst mehrere Konten verbinden; **Alle Posteingänge** zeigt dann ihre Posteingänge zusammen. Über **…** neben einem Konto bearbeitest du es (eigener Name, Signatur, Passwort) oder entfernst es – die Mails beim Anbieter bleiben.

## Mails lesen {since=0.15.1}

Die Liste zeigt die neuesten Mails zuerst, Antworten zu einer Unterhaltung zusammengefasst, mit Absender, Betreff, Anfang des Textes, Datum, Markierung und Büroklammer für Anhänge. Ungelesene sind fett; ihre Zahl steht am Ordner, am Tab **Mail** und auf dem Handy am Menü. **Ältere laden** holt weitere. Solange Mail entsperrt ist, kommen neue Mails von selbst dazu.

Zum Schutz zeigt Flowplan HTML-Mails bereinigt und in einem abgeschotteten Rahmen: Skripte laufen nie, Formulare gibt es nicht, Links öffnen in einem neuen Tab. **Externe Bilder** sind zunächst blockiert, weil Absender damit sehen könnten, wann du die Mail öffnest. Mit **Einmal laden** oder **Immer für diesen Absender** lässt du sie zu. Anhänge lädst du einzeln herunter, Bilder zeigt Flowplan als Vorschau. Bei großen Mails (über 1 MB) holt Flowplan zuerst nur den Text und die eingebetteten Bilder, damit sie schnell aufgehen; größere Anhänge kommen erst beim Herunterladen oder Weiterleiten vom Server.

Über die Leiste der Mail antwortest du, leitest weiter, archivierst, löschst (in den Papierkorb), markierst oder verschiebst sie. Ob eine geöffnete Mail als gelesen gilt, stellst du in den Mail-Einstellungen ein.

Ein Rechtsklick auf eine Mail in der Liste (auf dem Handy langes Drücken, mit der Tastatur die Kontextmenü-Taste oder `Umschalt`+`F10`) öffnet dieselben Aktionen als Menü, ohne die Mail zu öffnen – dazu **Als gelesen markieren**, **Als Aufgabe …**, **Als Seite …** und **Als .eml herunterladen**. Bei einer Unterhaltung gelten Als gelesen markieren, Markieren, Verschieben, Archivieren und Löschen für alle ihre Mails. {since=0.15.1}

| Taste | |
| --- | --- |
| `J` / `K` | Nächste / vorige Mail |
| `R` / `A` / `F` | Antworten / allen antworten / weiterleiten |
| `E` / `#` | Archivieren / löschen |
| `S` / `U` | Markieren / als ungelesen markieren |
| `C` / `/` | Neue Mail / suchen |

## Unterhaltungen {since=0.15.1}

Antworten stehen mit ihren Vorgängern in einer Zeile, mit der Zahl der Mails und allen Beteiligten. Flowplan erkennt sie an den Kopfzeilen der Mails und, wo der Server es kann, an seiner Gruppierung; sonst gehört eine Antwort („Re:“, „AW:“) mit gleichem Betreff dazu, wenn die Unterhaltung höchstens 14 Tage ruhte.

Geöffnet sind gelesene ältere Mails auf eine Zeile zugeklappt; ein Klick öffnet sie, ein Klick auf den Absender klappt sie zu. Zitierter Text liegt hinter **…**. Die Leiste einer geöffneten Mail gilt nur für sie; in der Liste und im Rechtsklick-Menü gelten Markieren, Verschieben, Archivieren und Löschen für die ganze Unterhaltung. **Als Unterhaltungen anzeigen** in den Mail-Einstellungen schaltet das für dich auf diesem Gerät aus.

## Schreiben und senden {since=0.15.1}

**Verfassen** öffnet ein Fenster (auf dem Handy den ganzen Bildschirm). Bei **An**, **Cc** und **Bcc** schlägt Flowplan Personen deines Arbeitsbereichs und Adressen vor, an die du schon geschrieben hast. Anhänge ziehst du hinein oder wählst sie aus, zusammen bis 20 MB. Deine Signatur steht schon darin. Während du schreibst, speichert Flowplan den Entwurf im Ordner **Entwürfe** deines Kontos.

Nach **Senden** (`Strg`/`⌘` + `Enter`) wartet die Mail einige Sekunden – Standard 5 – und lässt sich mit **Rückgängig** zurückholen. Dann geht sie über SMTP hinaus, und eine Kopie landet in **Gesendet** (bei Gmail und Microsoft legt der Anbieter sie selbst ab).

## Signatur, Textbausteine und Kontakte {since=0.15.1}

Die **Signatur** legst du je Konto unter **Konto bearbeiten** fest, als Text oder HTML. In Antworten steht sie über dem Zitat oder, mit **Unter dem Zitat**, am Ende. Eine HTML-Signatur geht als HTML-Teil der Mail hinaus.

**Textbausteine** legst du in den Mail-Einstellungen an. Beim Schreiben tippst du `/` und den Anfang des Namens, oder du klickst auf **Textbaustein einfügen**. Unter **Kontakte aus Datenbank** wählst du eine Datenbank, deren Datensätze (Titel und E-Mail-Eigenschaften) als Empfänger vorgeschlagen werden. All das liegt verschlüsselt in deinem Mail-Tresor.

## Suchen {since=0.15.1}

Das Suchfeld über der Liste durchsucht den Ordner: sofort die Mails, die schon auf dem Gerät liegen, danach der Mailserver selbst. Die Suche läuft ohne Umweg über Flowplan.

## Mails in Flowplan verwenden {since=0.15.1}

Im Menü **…** einer Mail:

- **Als Aufgabe …** erstellt eine Aufgabe in **Meine Aufgaben** mit dem Betreff als Titel, auf Wunsch mit Fälligkeit. Nur der Titel wird gespeichert.
- **Als Seite …** erstellt eine Seite mit Absender, Datum und dem Text der Mail als Zitat.
- **Zu Datensatz …** macht daraus einen Eintrag einer Datenbank deiner Wahl.
- **In Seite einfügen …** fügt eine Mail-Karte in ein Dokument ein (siehe unten).

Was du so in Flowplan speicherst, ist eine **normale Seite oder Aufgabe**: Sie liegt unverschlüsselt auf dem Server und ist für alle sichtbar, die Zugriff auf den Ort haben. Der Dialog sagt das jedes Mal.

## Mail-Karten in Seiten {since=0.15.1}

**In Seite einfügen …** zeigt eine Vorschau der Karte: Betreff, Absender und Datum. Einen **kurzen Auszug des Textes** zeigt sie nur, wenn du das Häkchen setzt (Standard: aus). Wähle ein Dokument und **Einfügen** – die Karte landet am Ende der Seite. **Kopieren** legt sie in die Zwischenablage, sodass du sie an beliebiger Stelle in jede Seite einfügst, die Blöcke hat.

Was die Karte zeigt, wird wie normaler Seiteninhalt gespeichert und ist für alle mit Zugriff auf die Seite sichtbar. Ordner und Message-ID speichert Flowplan nur als Prüfsumme. Wer das Postfach hat – das eigene oder ein geteiltes –, öffnet mit **Mail öffnen** die ganze Mail (ist Mail gesperrt, erst nach dem Entsperren). Alle anderen sehen nur die Karte mit dem Hinweis, dass die Mail im Postfach einer Person liegt. Im Markdown-Export wird die Karte ein Zitat mit Betreff, Absender und Datum.

## Postfächer teilen {since=0.15.1}

Ein Konto, das du verbunden hast, teilst du mit einzelnen Personen oder einem ganzen Arbeitsbereich: **…** neben dem Konto → **Teilen …**. Alle mit Zugriff lesen die Mails, senden als diese Adresse, verschieben und markieren Mails. Ändern, weiter teilen und löschen darf nur, wer es geteilt hat.

Geteilte Postfächer stehen im Tab **Mail** unter **Geteilte Postfächer**, mit „Geteilt von …“ oder „Geteilt mit …“; **Alle Posteingänge** zeigt sie mit. Gesendet wird als die Adresse des Postfachs, wer gesendet hat, speichert Flowplan nicht. Die Grenzen des Relays zählen weiter je Person.

Auch geteilt sieht der Server die Zugangsdaten nie: Dein Browser verschlüsselt das Konto mit einem eigenen Schlüssel des Postfachs und verschließt diesen für den Mail-Tresor jeder Person einzeln. Wer noch keinen Mail-Tresor hat, bekommt den Zugang, sobald die Person Mail eingerichtet hat und jemand mit Zugriff Mail öffnet – ebenso neue Mitglieder eines geteilten Arbeitsbereichs. Gäste nie.

**Freigabe verwalten …** entfernt Personen. Das Postfach bekommt dann sofort einen neuen Schlüssel. Wer es hatte, kann das Passwort aber schon kennen: Ändere es beim Anbieter und trage es unter **Konto bearbeiten** neu ein (bei **Mit Microsoft anmelden**: neu anmelden und alte Sitzungen beenden). **Teilen beenden** legt das Konto zurück in deinen Tresor; Mitglieder können ein Postfach **verlassen**.

Zuweisen, Status und interne Notizen: [Team-Postfach](/crm#team-postfach).

Admins schalten das Teilen unter **Mail** mit **Postfächer teilen erlauben** ab (Standard: an). Dann wird nichts Neues geteilt; bestehende geteilte Postfächer bleiben, bis ihre Eigentümer das Teilen beenden.

## Benachrichtigungen {since=0.15.1}

Schalte in den Mail-Einstellungen **Neue Mails melden** ein, und erlaube dem Browser Benachrichtigungen. Solange Flowplan offen und Mail entsperrt ist, meldet der Browser neue Mails mit Absender und Betreff – zusammengestellt im Browser, nichts davon geht an den Server. Mit **Nicht stören** im Chat bleiben die Meldungen aus.

## KI im Mail-Client {since=0.15.1}

Haben die Admins **KI für Mail** eingeschaltet, stehen über einer geöffneten Mail **Zusammenfassen**, **Aufgaben vorschlagen** (du hakst an, welche erstellt werden) und **Antwort entwerfen** (freundlich, kurz oder förmlich); beim Schreiben hilft **Mit KI schreiben oder verbessern**. Vor der ersten Aktion zu einer Mail erscheint: „Diese Mail wird an den KI-Dienst der Instanz geschickt. Flowplan speichert sie nicht.“ Mit **Nicht mehr fragen** schaltest du den Hinweis ab. Gezählt werden nur die Tokens für das [KI-Kontingent](/ai).

## Grenzen {since=0.15.1}

- Der Mailserver muss **TLS 1.3** können; ältere Server, die nur TLS 1.2 sprechen, lassen sich nicht verbinden.
- IMAP nur über Port **993** (TLS), SMTP über **465** (TLS) oder **587** (STARTTLS). Unverschlüsselte Verbindungen gibt es nicht.
- Mails schreibst du als reinen Text; HTML-Mails liest du, beantwortest sie aber als Text.
- Mail funktioniert nur, solange Flowplan offen ist – es gibt keinen Abruf im Hintergrund und keine Push-Mitteilungen über den Server.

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

## Anmeldung mit Microsoft, Gmail mit App-Passwort {since=0.15.1}

Ohne weitere Einrichtung verbinden Personen ihre Konten mit IMAP und SMTP und einem Passwort (bei Gmail ein App-Passwort). Für **Mit Microsoft anmelden** tragen Admins die **Anwendungs-ID** einer eigenen App-Registrierung ein – die GUID, als öffentlicher Client (Plattform „Single-Page-Anwendung“, Umleitungs-URI `https://<deine Instanz>/mail/oauth`).

Die Anmeldung läuft ganz im Browser (OAuth mit PKCE); ein Client-Secret wird nie gebraucht und lässt sich nicht eintragen. Erst mit einer Anwendungs-ID erlaubt die Content Security Policy der Seiten Anfragen an `https://login.microsoftonline.com`.

Eine Anmeldung mit Google gibt es bewusst nicht: Google verlangt für Web-Apps ein Client-Secret, der Tausch gegen das Token müsste dann über den Server laufen – und der Server sähe das Token. Gmail verbindet sich deshalb mit einem App-Passwort, das nur verschlüsselt im Tresor liegt.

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
