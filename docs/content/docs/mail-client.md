---
keywords: Mail, E-Mail, Mail-Client, Postfach, IMAP, SMTP, Gmail, Outlook, Microsoft 365, OAuth, Datenschutz, Verschlüsselung, Relay, Passphrase, geteiltes Postfach, Mail-Karte, Später senden, Zurückstellen, Filterregeln, Newsletter abmelden, Einladung
---

# Mail-Client

Mit dem Mail-Client liest und schreibt jede Person ihre eigenen E-Mails in Flowplan – so gebaut, dass der Server und die Admins der Instanz weder Mails noch Zugangsdaten lesen können.

**Mehr zum Thema:** [Mail: Datenschutz und Relay](/mail-privacy) · [Aufgaben](/tasks-in-documents) · [Die Instanz verwalten](/administration) · [Funktionen der Instanz](/instance-features) · [Verschlüsselte Bereiche](/encrypted-spaces) · [KI](/ai)

## Einschalten {since=0.16.0}

Der Mail-Client ist auf jeder Instanz zunächst **aus**. Admins schalten ihn unter **Einstellungen → Instanz → Name & Version → Mail → Mail-Client einschalten** ein. Dann bekommt jede Person einen Tab **Mail** neben **Seiten**, **Chat** und **Kalender** und verbindet dort ihre eigenen Mailkonten. Wer den Tab nicht braucht, blendet ihn im Menü der Tab-Leiste (Rechtsklick oder lange drücken) für sich aus.

Ausgeschaltet gibt es keinen Tab, und der Server beantwortet jede Anfrage an den Mail-Client mit „nicht gefunden“. Die Umgebungsvariable `FLOWPLAN_MAIL_CLIENT=off` schaltet ihn fest aus, auch wenn er in den Einstellungen an ist. Demo-Konten bekommen den Mail-Client nie, ebenso Konten, die die Zwei-Faktor-Anmeldung noch einrichten müssen.

Mail ist außerdem der Baustein **E-Mail**: Admins schalten ihn unter **Einstellungen → Instanz → Funktionen dieser Instanz** aus ([Funktionen der Instanz](/instance-features)), Eigentümer blenden ihn für ihren Arbeitsbereich aus, jede Person für sich unter **Einstellungen → Funktionen**. Ausblenden löscht nichts.

## Mail einrichten {since=0.16.0}

Öffne den Tab **Mail** in der Seitenleiste (oder **Mail öffnen** in der Suche). Beim ersten Mal führt Flowplan durch **Mail einrichten**:

1. Wähle eine **Mail-Passphrase** – mindestens 10 Zeichen, nicht dein Anmeldepasswort. Ein Satz aus mehreren Wörtern ist gut zu merken und stark.
2. Flowplan zeigt einmal deinen **Wiederherstellungsschlüssel**. Kopiere ihn oder lade ihn herunter und bewahre ihn sicher auf, dann bestätige.
3. Mit **Konto hinzufügen** verbindest du dein erstes Postfach.

Nach dem Neuladen und nach einer Weile ohne Aktivität ist Mail **gesperrt**: Die Schlüssel sind dann aus dem Speicher des Browsers verschwunden. Entsperre mit der Passphrase, einem Passkey oder – bei vergessener Passphrase – mit dem Wiederherstellungsschlüssel und einer neuen Passphrase. Nach wie vielen Minuten Mail sich sperrt, stellst du in den **Mail-Einstellungen** (Zahnrad) ein, Standard sind 30 Minuten. Dort änderst du auch die Passphrase, erzeugst einen neuen Wiederherstellungsschlüssel, fügst einen **Passkey zum Entsperren** hinzu oder löschst den Tresor.

**Schneller entsperren mit Touch ID, Face ID oder Windows Hello:** Hat dein Gerät eine eingebaute Anmeldung per Fingerabdruck oder Gesicht, fragt Flowplan nach dem Entsperren mit der Passphrase einmal **Nächstes Mal mit … entsperren?**. **Einrichten** legt auf diesem Gerät einen Passkey an, der den Tresor öffnet; danach erscheint auf dem Sperrbildschirm **Mit Passkey entsperren**. **Später** fragt beim nächsten Entsperren wieder, **Nicht mehr fragen** merkt sich das Gerät für dich. Solange kein Passkey eingerichtet ist, führt eine Zeile auf dem Sperrbildschirm zur Einstellung. Der Passkey braucht die PRF-Erweiterung von WebAuthn (die meisten aktuellen Browser können sie); kann er sie nicht, sagt Flowplan das, und die Passphrase bleibt der Weg.

In der App für iPhone, iPad und Android, deren Fenster keine Passkeys anbietet, öffnen **Face ID**, **Touch ID** oder der **Fingerabdruck** den Tresor: beim Entsperren mit der Passphrase **In dieser App künftig mit Face ID entsperren** ankreuzen oder in den Mail-Einstellungen **In dieser App mit Face ID entsperren** wählen. Die App bewahrt einen zufälligen Schlüssel hinter der Biometrie des Geräts auf, der den Tresorschlüssel öffnet – der Server sieht ihn nie. Die Mail-Einstellungen listen die Apps; **Entfernen** nimmt einer App den Zugang. Genauso arbeitet die Desktop-App ab 1.6.0 auf einem Mac mit **Touch ID**, denn Passkeys können den Tresor dort nicht öffnen.

## Konten hinzufügen {since=0.16.0}

Gib deine Mailadresse ein: Flowplan sucht die Servereinstellungen in deinem Browser – in einer eingebauten Liste bekannter Anbieter und in der öffentlichen Anbieterdatenbank von Thunderbird. Findet es nichts, rät es (`imap.` und `smtp.` vor der Domain); mit **Manuell einrichten** trägst du die Server selbst ein.

Viele Anbieter verlangen für Mailprogramme ein **App-Passwort**, das du in den Sicherheitseinstellungen deines Mailkontos erstellst ([Bekannte Anbieter](/mail-privacy#bekannte-anbieter)). **Mit Microsoft anmelden** öffnet ein Fenster von Microsoft; Flowplan bekommt nur das Anmelde-Token, nicht dein Passwort.

**Verbindung testen und speichern** meldet sich zur Probe bei IMAP und SMTP an und legt das Konto erst danach in deinen Tresor. Du kannst mehrere Konten verbinden; **Alle Posteingänge** zeigt dann ihre Posteingänge zusammen. Über **…** neben einem Konto bearbeitest du es (eigener Name, Signatur, Passwort) oder entfernst es – die Mails beim Anbieter bleiben.

### Konten einklappen {since=0.17.1}

Ein Klick auf die Überschrift eines Kontos im Tab **Mail** klappt es ein: Nur Posteingang und geöffneter Ordner bleiben. Andere Ordner wählst du mit **…** → **Ordner beim Einklappen …**. Die Zahl neben dem Namen zählt Ungelesene in ausgeblendeten Ordnern. Beides gilt nur für dich, auch bei geteilten Postfächern. Die Ordnerwahl liegt im Tresor; was eingeklappt ist, merkt sich jedes Gerät.

## Mails lesen {since=0.16.0}

Die Liste zeigt die neuesten Mails zuerst, Antworten zu einer Unterhaltung zusammengefasst, mit Absender, Betreff, Anfang des Textes, Datum, Markierung und Büroklammer für Anhänge. Ungelesene sind fett; ihre Zahl steht am Ordner, am Tab **Mail** und auf dem Handy am Menü. **Ältere laden** holt weitere. Neue Mails kommen von selbst dazu, solange Mail entsperrt ist.

Flowplan zeigt HTML-Mails bereinigt in einem abgeschotteten Rahmen: keine Skripte, keine Formulare, Links öffnen in einem neuen Tab. **Externe Bilder** sind zunächst blockiert: Absender könnten sonst sehen, wann du die Mail öffnest. **Einmal laden** oder **Immer für diesen Absender** erlaubt sie. Anhänge lädst du einzeln herunter. {since=0.17.2} Ein Klick auf Namen oder Vorschau öffnet Bilder und PDFs, alles andere speichert er. Bei großen Mails (über 1 MB) holt Flowplan zuerst nur Text und eingebettete Bilder; größere Anhänge kommen beim Öffnen, Herunterladen oder Weiterleiten.

Über die Leiste der Mail antwortest du, leitest weiter, archivierst, löschst (in den Papierkorb), markierst oder verschiebst sie. {since=0.17.1} Danach holt **Rückgängig** sie zurück. Ob Öffnen sie als gelesen markiert, regeln die Mail-Einstellungen.

Ein Rechtsklick auf eine Mail in der Liste (auf dem Handy lange drücken, dann **Mehr**; mit der Tastatur die Kontextmenü-Taste oder `Umschalt`+`F10`) öffnet dieselben Aktionen als Menü, dazu **Als gelesen markieren**, **Als Aufgabe …**, **Als Seite …** und **Als .eml herunterladen**.

| Taste | |
| --- | --- |
| `J` / `K` | Nächste / vorige Mail |
| `R` / `A` / `F` | Antworten / allen antworten / weiterleiten |
| `E` / `#` | Archivieren / löschen |
| `S` / `U` | Markieren / als ungelesen markieren |
| `C` / `/` | Neue Mail / suchen |
| `Enter` | Offenen Entwurf weiter bearbeiten |

### Mehrere Mails auswählen {since=0.17.1}

`Strg`-Klick (Mac: `⌘`) wählt eine Zeile aus, `Umschalt`-Klick einen Bereich; mit der Tastatur `X` und `Umschalt`+`X`. `Entf` oder `#` löscht die Auswahl, `E` archiviert sie, sonst die offene Mail. `Esc` hebt sie auf. Endgültig löscht Flowplan nur nach Rückfrage.

Auf dem Handy: langes Drücken wählt eine Mail aus, Tippen weitere. Unten: **Verschieben**, **Mehr** und **Löschen**. Zurück beendet die Auswahl.

Siehe auch: [Neue Mails trotz Sperre](/mail-privacy#neue-mails-die-der-server-abruft), [Website-Symbole](/mail-privacy#website-symbole-neben-mails).

## Unterhaltungen {since=0.16.0}

Antworten stehen mit ihren Vorgängern in einer Zeile, mit der Zahl der Mails und allen Beteiligten. Flowplan erkennt sie an den Kopfzeilen der Mails und, wo der Server es kann, an seiner Gruppierung; sonst gehört eine Antwort („Re:“, „AW:“) mit gleichem Betreff dazu, wenn die Unterhaltung höchstens 14 Tage ruhte.

Geöffnet sind gelesene ältere Mails auf eine Zeile zugeklappt; ein Klick öffnet sie, ein Klick auf den Absender klappt sie zu. Zitierter Text liegt hinter **…**. Die Leiste einer geöffneten Mail gilt nur für sie; in der Liste und im Rechtsklick-Menü gelten Als gelesen markieren, Markieren, Verschieben, Archivieren und Löschen für die ganze Unterhaltung. **Als Unterhaltungen anzeigen** in den Mail-Einstellungen schaltet das für dich auf diesem Gerät aus.

## Schreiben und senden {since=0.16.0}

**Verfassen** öffnet ein Fenster (auf dem Handy den ganzen Bildschirm). Bei **An**, **Cc** und **Bcc** schlägt Flowplan Personen deines Arbeitsbereichs und Adressen vor, an die du schon geschrieben hast. Anhänge ziehst du hinein oder wählst sie aus, zusammen bis 20 MB. Deine Signatur steht schon darin. Während du schreibst, speichert Flowplan den Entwurf im Ordner **Entwürfe** deines Kontos.

Einen gespeicherten Entwurf schreibst du weiter, indem du ihn in **Entwürfe** anklickst: Er öffnet sich im Fenster zum Schreiben, mit Empfängern (auch Bcc), Betreff, Text und Anhängen. Ist er schon im Lesebereich offen, nimmst du **Bearbeiten** oder `Enter`. Beim nächsten Speichern ersetzt Flowplan den alten Entwurf, nach dem Senden ist er weg. Entwürfe aus anderen Mailprogrammen mit HTML übernimmt Flowplan als Text.

Nach **Senden** (`Strg`/`⌘` + `Enter`) wartet die Mail einige Sekunden – Standard 5 – und lässt sich mit **Rückgängig** zurückholen. Dann geht sie über SMTP hinaus, und eine Kopie landet in **Gesendet** (bei Gmail und Microsoft legt der Anbieter sie selbst ab). Die Wartezeit stellst du unter **Senden rückgängig machen** ein.

### Von einem Alias senden {since=0.17.0}

**Von** zeigt beim Schreiben, von welcher Adresse die Mail kommt. Weitere Adressen desselben Postfachs trägst du mit **…** neben dem Konto → **Konto bearbeiten** unter **Weitere Absenderadressen (Aliase)** ein, eine pro Zeile, und wählst sie dann unter **Von**. Antworten gehen automatisch von der Adresse hinaus, an die dir geschrieben wurde. Der Alias muss beim Anbieter eingerichtet sein, bei Gmail und Google Workspace unter **Senden als**; sonst lehnt er die Mail ab oder setzt deine Hauptadresse ein.

## Später senden, zurückstellen, filtern {since=0.16.0}

Der Pfeil neben **Senden** bietet **Später senden …** (die Mail wartet in **Entwürfe**) und **Erinnern, wenn keine Antwort**. **Zurückstellen …** im Menü einer Mail parkt sie bis zur gewählten Zeit im Ordner **Zurückgestellt**. **Geplant** (die Uhr neben dem Zahnrad) zeigt, was wartet. **Mail-Einstellungen → Filterregeln …** markieren, labeln oder verschieben neue Mails im Posteingang nach Absender, Empfänger, Betreff, Text oder List-Id; **Auf vorhandene Mails anwenden** führt eine Regel einmal aus.

> [!IMPORTANT]
> Zeiten und Regeln stehen verschlüsselt in deinem Mail-Tresor; der Server kann nichts davon ausführen. Sie laufen nur, wenn ein Gerät **Flowplan offen und Mail entsperrt** hat; überfällige Mails gehen erst nach Rückfrage raus.

## Newsletter und Einladungen {since=0.16.0}

**Abmelden** über einem Newsletter schickt genau die verlangte Abmelde-Mail oder öffnet seine Abmeldeseite in einem neuen Tab. Abmelden mit einem Klick (RFC 8058) geht nicht: Flowplan-Seiten sprechen nur mit dem eigenen Server, und der bekommt den Link nie. Eine Kalendereinladung (`.ics`) erscheint als Karte; **In Kalender übernehmen** macht daraus einen Eintrag einer Datenbank mit Kalenderansicht und verknüpft die Teilnehmer auf Wunsch mit deinen Kontakten (siehe [CRM mit Flowplan](/crm#einladungen-mit-kontakten-verknuepfen)).

## Signatur, Textbausteine und Kontakte {since=0.16.0}

Die **Signatur** legst du je Konto unter **Konto bearbeiten** fest, als Text oder HTML. In Antworten steht sie über dem Zitat oder, mit **Unter dem Zitat**, am Ende. Eine HTML-Signatur geht als HTML-Teil der Mail hinaus.

**Textbausteine** legst du in den Mail-Einstellungen an. Beim Schreiben tippst du `/` und den Anfang des Namens, oder du klickst auf **Textbaustein einfügen**. Unter **Kontakte aus Datenbank** wählst du eine Datenbank, deren Datensätze (Titel und E-Mail-Eigenschaften) als Empfänger vorgeschlagen werden. All das liegt verschlüsselt in deinem Mail-Tresor.

## Suchen {since=0.16.0}

Das Suchfeld über der Liste durchsucht den Ordner: sofort die Mails, die schon auf dem Gerät liegen, danach der Mailserver selbst. **In allen Ordnern suchen** nimmt jeden Ordner dazu. Die Suche läuft ohne Umweg über Flowplan.

## Mails in Flowplan verwenden {since=0.16.0}

Im Menü **…** einer Mail:

- **Als Aufgabe …** erstellt eine Aufgabe in **Meine Aufgaben** mit dem Betreff als Titel, auf Wunsch mit Fälligkeit. Nur der Titel wird gespeichert.
- **Als Seite …** erstellt eine Seite mit Absender, Datum und dem Text der Mail als Zitat.
- **Zu Datensatz …** macht daraus einen Eintrag einer Datenbank deiner Wahl.
- **In Seite einfügen …** fügt eine Mail-Karte in ein Dokument ein (siehe unten).

Was du so in Flowplan speicherst, ist eine **normale Seite oder Aufgabe**: Sie liegt unverschlüsselt auf dem Server und ist für alle sichtbar, die Zugriff auf den Ort haben. Der Dialog sagt das jedes Mal.

Am Datensatz eines Kontakts siehst du die Mails mit ihm und hängst einzelne an ([CRM mit Flowplan](/crm#mails-am-datensatz)).

## Mail-Karten in Seiten {since=0.16.0}

**In Seite einfügen …** zeigt eine Vorschau der Karte: Betreff, Absender und Datum. Einen **kurzen Auszug des Textes** zeigt sie nur, wenn du das Häkchen setzt (Standard: aus). Wähle ein Dokument und **Einfügen** – die Karte landet am Ende der Seite. **Kopieren** legt sie in die Zwischenablage, sodass du sie an beliebiger Stelle in jede Seite einfügst, die Blöcke hat.

Was die Karte zeigt, wird wie normaler Seiteninhalt gespeichert und ist für alle mit Zugriff auf die Seite sichtbar. Ordner und Message-ID speichert Flowplan nur als Prüfsumme. Wer das Postfach hat – das eigene oder ein geteiltes –, öffnet mit **Mail öffnen** die ganze Mail (ist Mail gesperrt, erst nach dem Entsperren). Alle anderen sehen nur die Karte mit dem Hinweis, dass die Mail im Postfach einer Person liegt. Im Markdown-Export wird die Karte ein Zitat mit Betreff, Absender und Datum.

## Postfächer teilen {since=0.16.0}

Ein Konto, das du verbunden hast, teilst du mit einzelnen Personen oder einem ganzen Arbeitsbereich: **…** neben dem Konto → **Teilen …**. Alle mit Zugriff lesen die Mails, senden als diese Adresse, verschieben und markieren Mails. Ändern, weiter teilen und löschen darf nur, wer es geteilt hat.

Geteilte Postfächer stehen im Tab **Mail** unter **Geteilte Postfächer**, mit „Geteilt von …“ oder „Geteilt mit …“; **Alle Posteingänge** zeigt sie mit. Gesendet wird als die Adresse des Postfachs, wer gesendet hat, speichert Flowplan nicht.

Auch geteilt sieht der Server die Zugangsdaten nie: Dein Browser verschlüsselt das Konto mit einem eigenen Schlüssel des Postfachs und verschließt diesen für den Mail-Tresor jeder Person einzeln. Wer noch keinen Mail-Tresor hat, bekommt den Zugang, sobald die Person Mail eingerichtet hat und jemand mit Zugriff Mail öffnet. Gäste nie.

**Freigabe verwalten …** entfernt Personen. Das Postfach bekommt dann sofort einen neuen Schlüssel. Wer es hatte, kann das Passwort aber schon kennen: Ändere es beim Anbieter und trage es unter **Konto bearbeiten** neu ein (bei **Mit Microsoft anmelden**: neu anmelden und alte Sitzungen beenden). **Teilen beenden** legt das Konto zurück in deinen Tresor; Mitglieder können ein Postfach **verlassen**.

Zuweisen, Status und interne Notizen: [Team-Postfach](/crm#team-postfach).

Admins schalten das Teilen unter **Mail** mit **Postfächer teilen erlauben** ab (Standard: an). Dann wird nichts Neues geteilt; bestehende geteilte Postfächer bleiben, bis ihre Eigentümer das Teilen beenden.

## Benachrichtigungen {since=0.16.0}

Schalte in den Mail-Einstellungen **Neue Mails melden** ein, und erlaube dem Browser Benachrichtigungen. Solange Flowplan offen und Mail entsperrt ist, meldet der Browser neue Mails mit Absender und Betreff – zusammengestellt im Browser, nichts davon geht an den Server. Mit **Nicht stören** im Chat bleiben die Meldungen aus.

In der [Desktop-App](/desktop-app) (ab 1.6.0) meldet Flowplan neue Mails auch, wenn das Fenster geschlossen oder Mail gesperrt ist: Schalte dafür je Konto in den Mail-Einstellungen **Neue Mails auch melden, wenn Flowplan geschlossen ist (nur auf diesem Mac/PC)** ein. Die Seite gibt dann die Anmeldung dieses einen Kontos (IMAP-Server, Benutzername und Passwort, bei Microsoft das Anmeldetoken) direkt an die App auf diesem Computer, nie an den Server. Die App bewahrt sie verschlüsselt im Schlüsselspeicher des Systems auf und verbindet sich selbst mit dem Mailserver. Solange sie läuft, auch nur in der Menüleiste oder im Infobereich, meldet sie neue Mails mit Absender und Betreff; ein Klick öffnet die Mail, und das App-Symbol zählt die ungelesenen dieser Posteingänge mit. Den Inhalt einer Mail lädt sie nie.

Still bleibt sie bei **Nicht stören** im Chat, in der App oder im Fokus des Systems, und solange Flowplan offen und Mail entsperrt ist. Beim Ausschalten, **Abmelden**, **Tresor löschen** und wenn du das Profil in der App entfernst, löscht die App die gespeicherte Anmeldung. Ohne Schlüsselspeicher (etwa Linux ohne Secret Service) lässt sie sich nicht einschalten.

Auf Handys und Tablets: [Prüfung im Hintergrund](/mail-privacy#neue-mails-im-hintergrund-auf-handy-und-tablet).

## KI im Mail-Client {since=0.16.0}

Haben die Admins **KI für Mail** eingeschaltet, stehen über einer geöffneten Mail **Zusammenfassen**, **Aufgaben vorschlagen** (du hakst an, welche erstellt werden) und **Antwort entwerfen** (freundlich, kurz oder förmlich); beim Schreiben hilft **Mit KI schreiben oder verbessern**. Vor der ersten Aktion zu einer Mail erscheint: „Diese Mail wird an den KI-Dienst der Instanz geschickt. Flowplan speichert sie nicht.“ Mit **Nicht mehr fragen** schaltest du den Hinweis ab. Gezählt werden nur die Tokens für das [KI-Kontingent](/ai).

## Offline {since=0.16.0}

Mail braucht eine Verbindung zum Flowplan-Server. Listen und geöffnete Mails bleiben verschlüsselt auf dem Gerät zwischengespeichert; offline gibt es keine neuen Mails, und nichts wird gesendet. **Tresor löschen** leert auch den Zwischenspeicher.

## Grenzen {since=0.16.0}

- Der Mailserver muss **TLS 1.3** können; ältere Server, die nur TLS 1.2 sprechen, lassen sich nicht verbinden.
- IMAP nur über Port **993** (TLS), SMTP über **465** (TLS) oder **587** (STARTTLS). Nie unverschlüsselt.
- Mails schreibst du als reinen Text; HTML-Mails liest du, beantwortest sie aber als Text.
- Mail funktioniert nur, solange Flowplan offen ist. Nur die Apps können neue Mails auch bei geschlossenem Flowplan melden (siehe [Benachrichtigungen](#benachrichtigungen)).

## Datenschutz und Relay {since=0.16.0}

Was der Server sieht, der Mail-Tresor, KI für Mail, die Anmeldung mit Microsoft und die Grenzen des Relays: [Mail: Datenschutz und Relay](/mail-privacy).
