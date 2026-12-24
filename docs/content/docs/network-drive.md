---
keywords: Netzlaufwerk, WebDAV, Finder, Windows-Explorer, Netzlaufwerk verbinden, Laufwerk, davfs2, Nautilus, Dolphin, rclone, App-Passwort, Ordner einbinden, Dateien synchronisieren
---

# Ordner als Netzlaufwerk

Öffne deine [Ordner](/folders) im Finder, im Windows-Explorer, unter Linux oder mit Programmen wie rclone. Dateien liegen dort wie auf einem Laufwerk: öffnen, speichern, verschieben, kopieren und löschen.

Oben stehen deine Bereiche, darunter ihre Ordner und Unterordner. Andere Seiten erscheinen nicht.

## Einschalten {since=0.17.0}

Die Funktion ist anfangs aus. Die Administration schaltet sie unter **Einstellungen → Instanz → Erweiterungen & Domains → Netzlaufwerk (WebDAV)** mit **Ordner als Netzlaufwerk erlauben** ein. Danach hat jede Person in ihren Einstellungen den Abschnitt **Netzlaufwerk**. Ausgeschaltet antwortet die Adresse nicht mehr; die App-Passwörter bleiben für später erhalten.

Steht ein Reverse Proxy vor Flowplan, muss er

- **alle WebDAV-Methoden** durchlassen: `PROPFIND`, `PROPPATCH`, `MKCOL`, `COPY`, `MOVE`, `LOCK`, `UNLOCK`. Caddy, Traefik und nginx tun das von selbst, eine Firewall für Webanwendungen oft nicht.
- **große Dateien in einer Anfrage** annehmen. Netzlaufwerke senden nicht in Teilen, bei Cloudflare ist deshalb bei 100 MB Schluss. Mehr unter [Große Dateien hochladen](/coolify-and-proxy#grosse-dateien-hochladen).
- `/api/webdav/` von einer **eigenen Anmeldung** ausnehmen (Cloudflare Access, Pangolin): Finder und Explorer können sie nicht ausfüllen.

## App-Passwort erstellen {since=0.17.0}

Am Netzlaufwerk meldest du dich nie mit dem Passwort deines Kontos an, sondern mit einem App-Passwort.

1. Öffne **Einstellungen → Netzlaufwerk**.
2. Gib unter **App-Passwörter** einen Namen ein, zum Beispiel den des Geräts. Wähle, ob es nur lesen oder auch schreiben darf, wie lange es gilt und welche Bereiche es öffnet.
3. Wähle **App-Passwort erstellen** und kopiere es gleich. Es ist nur dieses eine Mal zu sehen.

Adresse und Benutzername stehen auf derselben Seite. Die Adresse endet auf `/api/webdav/`.

Nimm für jedes Gerät ein eigenes. Geht eines verloren, widerrufst du nur dessen Passwort. Möglich sind 20 pro Person. Wird dein Konto gesperrt, enden alle.

## Verbinden {since=0.17.0}

### macOS (Finder)

1. Wähle im Finder **Gehe zu → Mit Server verbinden …** (⌘ K).
2. Füge die Adresse ein und wähle **Verbinden**.
3. Melde dich als **registrierter Benutzer** mit Benutzername und App-Passwort an.

### Windows (Explorer)

Windows verbindet sich nur über **HTTPS**.

1. Klicke im Explorer mit der rechten Maustaste auf **Dieser PC** und wähle **Netzlaufwerk verbinden …**.
2. Füge die Adresse als Ordner ein und setze den Haken bei **Verbindung mit anderen Anmeldeinformationen herstellen**.
3. Melde dich mit Benutzername und App-Passwort an.

Findet Windows die Adresse nicht, starte den Dienst **WebClient** (`services.msc`). Dateien über 50 MB lädt Windows erst, wenn der Registrierungswert `FileSizeLimitInBytes` unter `HKLM\SYSTEM\CurrentControlSet\Services\WebClient\Parameters` höher steht.

### Linux

In **Dateien** (GNOME) trägst du die Adresse unter **Andere Orte** oder **Netzwerk** ein, mit `davs://` statt `https://`. In **Dolphin** (KDE) beginnt sie mit `webdavs://`.

Mit davfs2 im Terminal:

```bash
sudo mount -t davfs https://flowplan.example.com/api/webdav/ /mnt/flowplan
```

### rclone

`rclone config` legt den Zugang an: Typ `webdav`, die Adresse, Anbieter `other`, Benutzername und App-Passwort. Danach zum Beispiel:

```bash
rclone copy ./Fotos "flowplan:Projekte/Fotos"
rclone sync "flowplan:Projekte" ./sicherung
```

rclone kennt bei Flowplan keine Änderungszeiten und vergleicht deshalb nur die Größe. Bleibt die Größe gleich, übersieht `sync` eine Änderung; mit `--ignore-times` überträgt es alles neu.

## Was wie in Flowplan gilt {since=0.17.0}

- **Rechte**: Du siehst und änderst, was du auch in Flowplan darfst. Wer nur lesen darf, kann auch hier nur lesen.
- **Versionen**: Überschreibst du eine Datei, wird das eine neue [Version](/media-library#versionen-einer-datei). Das gilt auch für Programme, die erst eine Zwischendatei schreiben und sie dann umbenennen.
- **Löschen**: Dateien und Ordner kommen in den [Papierkorb](/pages-and-spaces#papierkorb).
- **Grenzen**: Größte Datei, Speicherplatz und die Prüfung von Dateien gelten wie beim Hochladen. Fotos verlieren ihren Aufnahmeort.
- **Sperren**: Öffnet ein Programm eine Datei zum Bearbeiten, kann sie über das Netzlaufwerk und im [Office-Editor](/office-editing) niemand sonst ändern. Umgekehrt ist eine Datei gesperrt, solange sie jemand im Office-Editor bearbeitet. Die Web-App selbst beachtet diese Sperren nicht. Eine vergessene Sperre endet nach höchstens einer Stunde.

## Was nicht geht {since=0.17.0}

- **[Verschlüsselte Bereiche](/encrypted-spaces)** erscheinen nicht, ebenso wenig **geschützte Seiten** und Journale mit PIN.
- **Bereiche** legst du nur in Flowplan an. Dateien kommen in einen Ordner, nicht direkt in einen Bereich.
- **Verschieben zwischen Arbeitsbereichen** wird abgelehnt. Kopieren geht.
- **Ordner mit anderen Seiten darin** löschst du in Flowplan, weil das Netzlaufwerk diese Seiten nicht zeigt.
- **Groß- und Kleinschreibung** unterscheidet keine Dateien: `Brief.txt` und `brief.txt` sind dieselbe. Liegen in Flowplan zwei Dateien mit demselben Namen in einem Ordner, bekommt eine hier eine Nummer.
- **Namen** mit `\`, mit Leerzeichen am Anfang oder mit mehr als 200 Zeichen werden abgelehnt.
- **Änderungszeiten und eigene Eigenschaften** von Dateien speichert Flowplan nicht. Es zählt, wann die Datei ankam.
- **Offline** gibt es das Laufwerk nicht.

### Dateien des Systems

macOS, Windows und Office legen Hilfsdateien an, zum Beispiel `._Brief.docx`, `.DS_Store`, `Thumbs.db`, `desktop.ini` oder `~$Brief.docx`. Flowplan nimmt sie an, damit das Kopieren nicht abbricht, zeigt sie aber nirgends und löscht sie nach einem Tag.

## Sicherheit {since=0.17.0}

- Flowplan speichert von einem App-Passwort nur einen Hash. Es öffnet nur das Netzlaufwerk, nicht die Web-App oder die API.
- Erstellen und Widerrufen stehen bei den Sicherheitsereignissen deines Kontos, abgewiesene Anmeldungen in der [Sicherheitszentrale](/security-monitoring).
- Nach 30 falschen Anmeldungen in 15 Minuten weist Flowplan eine Adresse vorübergehend ab.
- Ohne HTTPS geht das App-Passwort unverschlüsselt durchs Netz.

## Wenn es nicht klappt {since=0.17.0}

| Was du siehst | Woran es liegt |
| --- | --- |
| Der Abschnitt **Netzlaufwerk** fehlt | Die Administration hat es nicht eingeschaltet. |
| Die Anmeldung wird immer wieder verlangt | Das App-Passwort ist falsch, abgelaufen oder widerrufen, oder es ist das Passwort deines Kontos. |
| Finder oder Explorer findet keinen Server | Der Proxy lässt WebDAV-Methoden nicht durch oder verlangt eine eigene Anmeldung. Windows braucht zusätzlich HTTPS und den Dienst **WebClient**. |
| Eine Datei lässt sich nicht speichern | Jemand bearbeitet sie gerade, das App-Passwort darf nur lesen, oder der Ordner ist für dich nur zum Lesen da. |
| Große Dateien brechen ab | Der Proxy begrenzt Größe oder Dauer einer Anfrage. |
