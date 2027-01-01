---
keywords: Desktop, Mac, macOS, Windows, Linux, App, Mitteilung, Profile, Fenster, Offline-Kopie, Sicherung, Speicherort, Datenordner, Laufwerk
---

# Desktop-App für macOS, Windows und Linux

Eine schlanke Desktop-App umschließt deine Flowplan-Instanz. Beim ersten Start fragt sie nach der Adresse und schlägt `https://app.flowplan.org` vor – für die eigene Instanz einfach deren Adresse eintragen (z. B. `https://flowplan.example.com`). Weitere Instanzen legst du als [Profile](#mehrere-instanzen-profile) an.

- Alle Daten bleiben auf dem Server.
- Die App merkt sich Fenstergröße und -position, bietet deutsche Menüs und öffnet externe Links im Standardbrowser. Rechtsklick-Menü mit Rechtschreibvorschlägen, [Schnell erfassen von überall](/desktop-capture), Symbol in Menüleiste oder Infobereich, Seiten in eigenen Fenstern und mehr: siehe [Mehr aus der Desktop-App](#mehr-aus-der-desktop-app).
- Die Offline-Nutzung funktioniert auch in der Desktop-App: **Einstellungen → Offline & Geräte** in der App einschalten – die App hat eigene Offline-Kopien, getrennt von Browser oder installierter Web-App. Ohne Verbindung öffnet sie dann die gespeicherte Kopie; ihre eigene Offline-Seite (**Erneut versuchen**, **Profile**) erscheint nur, wenn auf dem Gerät keine Kopie liegt. Die App bewahrt die Kopie dauerhaft auf (Chromium löscht sie nicht, wenn die Festplatte voll wird), und das [Speicherbudget](/what-works-offline#speicherbudget) für Eintragsinhalte und Dateien liegt hier bei 2 GB. Sie ist eine Arbeitskopie, [keine Sicherung](/storage-and-backups#offline-kopien-sind-keine-sicherung) des Servers. Ist das Systemlaufwerk knapp, legst du die Daten der App auf ein anderes Laufwerk: [Speicherort der App-Daten](#speicherort-der-app-daten).
- **Benachrichtigungen:** Die App zeigt neue Benachrichtigungen aus dem Posteingang über das System und die Zahl der ungelesenen am App-Symbol – auch bei minimiertem oder ausgeblendetem Fenster. Mehr unter [Benachrichtigungen in der Desktop-App](#benachrichtigungen-in-der-desktop-app).
- Sie akzeptiert nur echte Flowplan-Instanzen – eine Adresse, hinter der etwas anderes läuft oder die auf eine andere Seite weiterleitet, wird abgelehnt.
- **Handoff (Mac):** Die Seite im Fenster erscheint auf deinem iPad und iPhone (gleicher Apple Account, Handoff an) und öffnet sich dort in der Flowplan-App – ohne App im Browser. Eine Seite, die in der iPad- oder iPhone-App offen ist, erscheint im Dock des Mac und öffnet sich in der Desktop-App, im Profil ihrer Instanz. Siehe [iPad: Fenster, Tastatur und Handoff](/mobile-capture#ipad-fenster-tastatur-und-handoff).
- **Mit Passkey anmelden** und **Mit SSO anmelden** öffnen die Anmeldung im Standardbrowser, wo Passkeys (iCloud-Schlüsselbund, Windows Hello, Passwortmanager) zur Verfügung stehen. Nach **In der App anmelden** übernimmt die App die Anmeldung; E-Mail und Passwort gehen direkt in der App (**Mit E-Mail und Passwort** öffnet das Formular). Das braucht Flowplan 0.3.3 oder neuer. Füllt dein Passwort-Manager in der App nichts aus, meldet dich **Im Browser anmelden** unter dem Formular ebenfalls über den Browser an (ab Flowplan 0.8.8).
- **Windows:** Mit einer aktuellen Desktop-App und Flowplan nach 0.8.13 meldet **Mit Passkey anmelden** direkt im App-Fenster mit Windows Hello an (Gesicht, Fingerabdruck, PIN oder Sicherheitsschlüssel). Klappt das nicht oder brichst du ab, führt **Im Browser anmelden** darunter über den Browser wie bisher. SSO läuft weiter über den Browser, ebenso Passkeys unter macOS und Linux.
- **Passkey hinzufügen** {since=0.10.0} (Einstellungen → Konto & Sicherheit) unter macOS und Linux: Das App-Fenster kann keine Passkeys anlegen. Die Einstellungen sagen deshalb, die Seite mit **Navigation → Im Browser öffnen** im Browser zu öffnen und den Passkey dort hinzuzufügen. Anmelden damit geht danach in der App über den Browser.
- **Im iCloud-Schlüsselbund** {since=0.11.0} (Mac, Desktop-App nach 1.3.11): **Passkey hinzufügen** → **Im Schlüsselbund (iCloud)** öffnet einen Einmal-Link (fünf Minuten gültig) im Standardbrowser, der den Passkey im iCloud-Schlüsselbund speichert – nutzbar auch in Safari und auf dem iPhone. Danach schließt du das Browserfenster; die App zeigt den neuen Passkey von selbst. Mit Touch ID im App-Fenster gibt es daneben **Nur in dieser App (Touch ID)**.
- **Anmelden mit Passkey auf dem Mac** {since=0.11.0}: **Mit Passkey anmelden** öffnet immer deinen Browser – dort sind die Passkeys aus deinem iCloud-Schlüsselbund und deinem Passwort-Manager, dieselben wie in Safari, Chrome und auf dem iPhone. Hat die App Touch ID im Fenster, steht darunter **Mit Touch ID dieser App** für Passkeys, die du nur in dieser App angelegt hast (das App-Fenster sieht den Schlüsselbund nicht, auch wenn macOS „Flowplan“ nach deinem Passkey fragen lässt). Meldet die Seite dann **Dieser Passkey ist hier nicht bekannt.**, führt **Passkey aus dem Schlüsselbund? Im Browser anmelden** direkt in der Meldung über den Browser.

Die Apps für macOS, Windows und Linux gibt es unter [flowplan.org/download](https://flowplan.org/download) – die Seite erkennt dein System. Updates installieren sich von selbst (macOS, Windows-Installer, Linux-AppImage). Die Mac-App ist signiert und notarisiert; wer noch 1.0.5 oder älter hat, lädt einmal die aktuelle Version herunter, danach aktualisiert sie sich selbst. Windows zeigt SmartScreen. Mehr unter [Betrieb und Fehlersuche](/operations#desktop-apps).

**NixOS und Nix:** Das AppImage startet unter NixOS nicht ohne Weiteres. Dafür ist das Repository der Desktop-App auch ein Flake, das das AppImage des aktuellen Releases für x86_64 und ARM verpackt – mit dem Befehl `flowplan`, einem Eintrag im Anwendungsmenü und `flowplan://`-Links. Zum Ausprobieren reicht `nix run github:yannicschuller/flowplan-desktop`; installieren kannst du es mit `nix profile add github:yannicschuller/flowplan-desktop` (ältere Nix-Versionen: `nix profile install`) oder als Flake-Input deiner NixOS-Konfiguration – ein Beispiel steht in der [README der Desktop-App](https://github.com/yannicschuller/flowplan-desktop#nix-and-nixos). Das Flake folgt den GitHub-Releases. Updates kommen hier über Nix (`nix flake update` und neu bauen, oder `nix profile upgrade flowplan-desktop`); die App aktualisiert sich nicht selbst.

> [!NOTE]
> Die Umgebungsvariable `FLOWPLAN_UPDATE_URL` gibt es zweimal: Auf dem Rechner mit der Desktop-App nennt sie eine andere Quelle für App-Updates (siehe [Updates](/operations#updates)); auf dem Server nennt die gleichnamige Variable den Spiegel für den Release-Check der Instanz (siehe [Konfiguration](/configuration#betrieb)). Beide meinen verschiedene Dinge und gehören an verschiedene Orte.

## Mehrere Instanzen (Profile)

Arbeitest du mit mehr als einer Flowplan-Instanz, etwa **Arbeit – flowplan.firma.de** und **Privat – notizen.example**, speichert die Desktop-App jede als eigenes Profil:

- **Hinzufügen:** Menü **Profile → Profil hinzufügen …**, Adresse eintragen und optional einen Namen (ohne Namen zeigt die App die Adresse). Die Adresse wird geprüft wie beim ersten Start.
- **Wechseln:** im Menü **Profile** (macOS: im Menü *Flowplan*, Windows und Linux: im Menü *Datei*), mit **Nächstes Profil** (++⌘ ⇧ P++ bzw. ++Strg Umschalt P++), auf dem Mac über das Dock-Symbol und unter Windows über die Sprungliste in der Taskleiste.
- **Umbenennen und entfernen:** **Profile → Profile verwalten …** (auch von der Offline-Seite aus). Entfernen fragt nach, meldet das Profil ab und löscht, was es auf diesem Computer gespeichert hat. Deine Daten bleiben auf dem Server.

Jedes Profil hat seine eigene Anmeldung, seine eigene Offline-Kopie und eigene Cookies – auch zwei Profile auf derselben Instanz, etwa für zwei Konten. Im Fenster öffnet sich nur die Instanz des aktiven Profils; Links auf eine andere Instanz gehen in den Browser. Bei mehr als einem Profil steht der Profilname im Fenstertitel.

Wer bisher eine Adresse eingerichtet hatte, findet sie nach dem Update als erstes Profil wieder – angemeldet und mit der bisherigen Offline-Kopie.

## Benachrichtigungen in der Desktop-App

Browser bekommen Benachrichtigungen per Web-Push – das gibt es in der Desktop-App nicht. Sie fragt deshalb selbst bei deiner Instanz nach, etwa einmal pro Minute, solange sie läuft:

- **Was erscheint:** jede neue ungelesene Benachrichtigung einmal, mit der Zeile aus dem Posteingang als Titel und dem Eintrag darunter (bei mehreren Profilen auch der Profilname). Es gelten deine **Benachrichtigungsarten** unter **Einstellungen → Benachrichtigungen**: Benachrichtigungen gibt es nur für Arten, bei denen **Push** eingeschaltet ist. Kommen mehr als drei auf einmal, fasst die App sie zu einer Benachrichtigung zusammen, die den Posteingang öffnet.
- **Klick:** holt das Fenster nach vorn, wechselt bei Bedarf ins richtige Profil und öffnet die Seite.
- **Zahl am Symbol:** die ungelesenen Benachrichtigungen – im Dock (macOS), im Starter (Linux, wenn der Desktop Zahlen anzeigt) und als roter Punkt an der Taskleisten-Schaltfläche (Windows).
- **Einstellungen:** im Menü **Benachrichtigungen** (macOS: im Menü *Flowplan*, Windows und Linux: im Menü *Datei*): **Benachrichtigungen anzeigen**, **Nicht stören** für eine Stunde oder bis morgen früh und **Alle Profile** (sonst nur das aktive Profil); nach 1.6.3 auch in den **Einstellungen** der App. In Flowplan zeigt **Einstellungen → Benachrichtigungen** statt Web-Push denselben Schalter.

Für das Fenster im Vordergrund erscheinen keine Benachrichtigungen – dort siehst du den Posteingang ohnehin. Was beim ersten Start schon da war, zeigt die App nicht noch einmal, auch nicht nach einem Neustart.

Auf dem Mac läuft die App nach dem Schließen des Fensters im Dock weiter und meldet sich weiter. Unter Windows und Linux beendet das Schließen des Fensters die App; Benachrichtigungen kommen, solange sie läuft (minimiert reicht) – oder mit dem [Symbol im Infobereich](#mehr-aus-der-desktop-app) auch ohne Fenster.

Das braucht einen Flowplan-Server ab 0.7.0 und die Desktop-App 1.0.7 oder neuer. Die App fragt nur die eigene Instanz des Profils, mit dessen Anmeldung; auf dem Server wird dafür nichts hinterlegt.

## Anrufe in der Desktop-App

[Anrufe](/calls) laufen im Fenster, mit Kamera und Mikrofon. **Bildschirm teilen** fragt mit einer Vorschau, welcher Bildschirm oder welches Fenster geteilt wird. Solange das Fenster nicht vorn ist, erscheint ein eingehender Anruf als Benachrichtigung mit **Annehmen** und **Ablehnen** und im Symbol in der Menüleiste bzw. im Infobereich. Auch Chatnachrichten und Erwähnungen kommen als Benachrichtigung. Braucht Desktop-App 1.4.4 oder neuer.

## Selbstsignierte Zertifikate

Die Desktop-App verbindet sich wie Chrome mit deinem Server: Sie vertraut allen Zertifikaten, denen dein System vertraut. Nutzt dein Server eine eigene Zertifizierungsstelle (CA), installiere sie einmal in der Zertifikatsverwaltung deines Systems – dann funktioniert alles ohne Rückfrage:

- **macOS:** Doppelklicke die CA-Datei (`.crt`/`.pem`), füge sie in der Schlüsselbundverwaltung zum Schlüsselbund „System“ hinzu, öffne sie dort und stelle unter „Vertrauen“ „Immer vertrauen“ ein.
- **Windows:** Doppelklicke die CA-Datei → „Zertifikat installieren“ → „Aktueller Benutzer“ → „Alle Zertifikate in folgendem Speicher speichern“ → „Vertrauenswürdige Stammzertifizierungsstellen“.
- **Linux:** `certutil -d sql:$HOME/.pki/nssdb -A -t "C,," -n "Meine CA" -i ca.crt` (Paket `libnss3-tools` bzw. `nss-tools`), danach Flowplan neu starten.

Vertraut dein System dem Zertifikat nicht – zum Beispiel einem selbstsignierten –, zeigt dir die App beim Hinzufügen des Servers das Zertifikat: Server, ausgestellt für, ausgestellt von, Gültigkeit und SHA-256-Fingerabdruck. Vergleiche den Fingerabdruck mit dem auf deinem Server (`openssl x509 -in cert.pem -noout -fingerprint -sha256`) und wähle **Diesem Zertifikat vertrauen**. Flowplan vertraut dann genau diesem Zertifikat für genau diesen Server in diesem Profil. Abgelaufene oder widerrufene Zertifikate werden nie akzeptiert.

Zeigt der Server später ein anderes Zertifikat, lädt die App nichts und warnt dich mit dem alten und dem neuen Fingerabdruck. Vertraue dem neuen nur, wenn du weißt, dass das Zertifikat erneuert wurde. Unter **Profile verwalten …** siehst du, welchem Zertifikat ein Profil vertraut, und entfernst es mit **Zertifikat nicht mehr vertrauen** (Flowplan startet dafür neu). Ab Version 1.3.9.

## Speicherort der App-Daten

Die Desktop-App speichert ihre Daten – Offline-Kopien, Anmeldungen, Profile und Einstellungen – im Ordner des Systems für App-Daten: `%APPDATA%\Flowplan` unter Windows (auch für die ZIP-Version), `~/Library/Application Support/Flowplan` auf dem Mac, `~/.config/Flowplan` unter Linux. Ist das Systemlaufwerk fast voll, speichert Chromium große Offline-Kopien nicht mehr. Dann legst du die Daten auf ein anderes Laufwerk:

1. **Einstellungen …** → **Speicherort der App-Daten** zeigt den aktuellen Ordner.
2. **Anderen Ordner wählen …** und einen leeren Ordner wählen, etwa `D:\Flowplan` (nicht das Hauptverzeichnis eines Laufwerks).
3. Die App zeigt, wie viel Platz nötig und dort frei ist. **Neu starten** kopiert die Daten beim nächsten Start, prüft die Kopie und nutzt dann den neuen Ordner. Ein Fenster zeigt den Fortschritt; **Abbrechen** lässt alles im alten Ordner.

Du bleibst angemeldet, die Offline-Kopien ziehen mit um. Den alten Ordner löscht die App erst nach einem erfolgreichen Start aus dem neuen; scheitert das Kopieren, bleibt sie beim alten Ordner und sagt dir, warum. **Standardordner** holt die Daten zurück. Einen Ordner, der schon Daten der App enthält (etwa nach einer Neuinstallation von Windows), kannst du direkt verwenden.

Die Wahl steht in `data-location.json` im Standardordner. Fehlt der gewählte Ordner beim Start (externe Festplatte nicht angeschlossen), fragt die App: **Erneut versuchen**, **Standardordner nutzen** (nur dieses Mal) oder **Beenden**. Ab Desktop-App 1.4.1.

## Mehr aus der Desktop-App

Seit der Desktop-App 1.1.0 kommt rund um das Fenster einiges dazu. Die Schalter dafür stehen unter **Einstellungen …**: im Menü *Flowplan* (macOS) bzw. *Datei* (Windows, Linux), im Rechtsklick-Menü einer Kachel der Leiste, im Symbol im Infobereich und in Flowplan unter **Einstellungen → Offline & Geräte → Desktop-App** {since=0.15.0}, deren Suche sie auch findet.

- **Rechtsklick und Rechtschreibung:** Ein Rechtsklick in Feldern, auf Links und Bildern zeigt ein Menü des Systems – Vorschläge für ein falsch geschriebenes Wort, **Zum Wörterbuch hinzufügen**, Ausschneiden, Kopieren, Einsetzen, **Als reinen Text einsetzen**, Link im Browser oder in neuem Fenster öffnen, Bild kopieren oder sichern, auf dem Mac **Nachschlagen**. Im Editor bleibt das Textmenü von Flowplan; dort stehen die Vorschläge der App oben in diesem Menü (braucht einen Flowplan-Server ab 0.7.0). Die Sprachen der Prüfung – Deutsch, Englisch, Französisch, Polnisch, Portugiesisch, Russisch – wählst du unter **Rechtschreibung** im Rechtsklick-Menü, im Menü *Bearbeiten* oder in den Einstellungen. Bis du das tust, folgt die Prüfung unter Windows und Linux deiner App- und Systemsprache (sonst Englisch); auf dem Mac wählt die Rechtschreibprüfung von macOS die Sprachen selbst. Für Chinesisch hat Chromium, auf dem die Desktop-App aufbaut, kein Wörterbuch.
- **Schnell erfassen von überall:** ++Strg Umschalt Leertaste++ (Mac: ++⇧ ⌘ Leertaste++) öffnet über jeder App ein kleines Fenster – in den Eingang, eine Datenbank, den heutigen Journal-Eintrag oder an eine Seite, mit Kürzeln, Dateien, Bildschirmausschnitten und Sprachnotizen; ohne Verbindung wartet die Erfassung in einer Warteschlange. Alles dazu: [Schnell erfassen (Desktop)](/desktop-capture).
- **Symbol in der Menüleiste (Mac) bzw. im Infobereich (Windows, Linux):** **Schnell erfassen**, die heute fälligen und überfälligen Aufgaben aus **Meine Aufgaben** (nach 1.6.3 mit **Rückgängig** nach dem Abhaken), die ungelesenen Benachrichtigungen, Flowplan öffnen, die Profile und Beenden. Auf dem Mac standardmäßig an, unter Windows und Linux in den Einstellungen einzuschalten; dann läuft die App nach dem Schließen des Fensters im Infobereich weiter.
- **Seiten aus Links öffnen:** [Links](/open-in-app) der Form `flowplan://open?instance=…&page=…` öffnen die Seite in der App, im Profil ihrer Instanz. Im Browser auf dem Computer steht dafür in den **Seitenaktionen** (**…** oben rechts) **In Desktop-App öffnen**. Für eine Instanz ohne Profil fragt die App erst, ob sie sie hinzufügen soll.
- **Seiten in eigenen Fenstern:** **Seite in neuem Fenster öffnen** (++⌘ ⇧ N++ bzw. ++Strg Umschalt N++), ein Klick mit <kbd>Umschalt</kbd> oder der mittleren Maustaste auf einen Link, oder **In neuem Fenster öffnen** im Menü einer Seite. Die App merkt sich diese Fenster mit Größe und Platz und öffnet sie beim nächsten Start wieder.
- **Zurück und vorwärts:** Menü *Navigation* → **Zurück** / **Vorwärts** (++⌘ [++ / ++⌘ ]++, Windows und Linux: ++Alt ←++ / ++Alt →++), die Seitentasten der Maus und auf dem Mac das Streichen mit drei Fingern gehen dieselben Schritte wie die [Pfeile oben links](/first-steps#zurueck-und-vorwaerts); die Menüpunkte sind ausgegraut, wenn es in der Richtung nichts gibt. Für das Streichen unter **Systemeinstellungen → Trackpad → Weitere Gesten → Zwischen Seiten streichen** die Einstellung **Mit zwei oder drei Fingern streichen** wählen.
- **Ohne Maus:** ++F6++ geht ab der Version nach 1.6.3 reihum durch Seite, Profilleiste und Hinweise des Fensters, ++Umschalt F6++ andersherum; <kbd>Esc</kbd> führt aus der Leiste zurück zur Seite.
- **Zoomen:** Ab Desktop-App 1.4.5 zoomen ++Strg++ + Mausrad und das Zusammenziehen auf dem Touchpad das ganze Fenster, wie **Vergrößern** im Menü *Ansicht*.
- **Eigene Titelleiste** {since=0.16.0} (Windows, Linux, App 1.6.0): Fensterknöpfe in der oberen Leiste statt eigener Leiste des Systems (aus: **Titelleiste des Systems verwenden**).
- **Dateien hineinziehen:** PDFs, Bilder, Markdown- und Textdateien auf das Dock-Symbol ziehen, mit **Öffnen mit → Flowplan** öffnen oder ins Fenster ziehen, wo Flowplan sie nicht selbst annimmt. Die App fragt, wohin: **In den Eingang** (ein Eintrag je Datei) oder **Als neue Seiten** (Markdown wird eine echte Seite). Bilder und PDFs bis 50 MB, Text bis 5 MB, höchstens 10 Dateien auf einmal.
- **Beim Anmelden öffnen:** in den Einstellungen, auf Wunsch **Ohne Fenster starten**.
- **Drucken und PDF:** **Drucken …** zeigt eine Vorschau und druckt über den Dialog des Systems, **Als PDF sichern …** speichert die Seite als PDF (nach 1.6.3 mit einer Benachrichtigung, die die Datei zeigt) – beides ohne Seitenleiste und Werkzeuge, wie beim Drucken im Browser.
- **Updates ohne Unterbrechung:** Ein neues Update lädt im Hintergrund; ein kleiner Hinweis unten im Fenster zeigt Fortschritt, Größe und Geschwindigkeit, der Fortschritt erscheint auch am App-Symbol. Ist es fertig, bietet der Hinweis (und das Menü) **Neu starten**; sonst wird es beim Beenden installiert. Kein Dialog unterbricht das Tippen. **Was ist neu?** im Hinweis klappt die Versionshinweise aller Versionen zwischen der installierten und der neuen auf, Breaking Changes hervorgehoben. Ob und was der Knopf zeigt, stellst du in den **Einstellungen** der App unter **Updates → Neuigkeiten nach Updates** ein: **Alle anzeigen**, **Nur Breaking Changes** oder **Nie**. Neuigkeiten von Flowplan selbst zeigt die Instanz nach ihrem Update ([Neuigkeiten nach Updates](/offline-and-apps#hell-und-dunkel)).
