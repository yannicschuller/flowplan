---
keywords: Word, Excel, PowerPoint, OpenDocument, docx, xlsx, pptx, odt, ods, odp, Office-Dateien bearbeiten, Collabora Online, OnlyOffice, Euro-Office, WOPI, Office-Server, gemeinsam bearbeiten, neue Datei, PDF, CSV, Referentenansicht, Übergang, Rechnung, Protokoll
---

# Office-Dateien bearbeiten

Word-, Excel- und PowerPoint-Dateien bearbeitest du direkt in Flowplan, auch zu mehreren. Dafür hat Flowplan eigene Editoren für Textdokumente, Tabellen und Präsentationen. Es bleiben gewöhnliche `.docx`-, `.xlsx`- und `.pptx`-Dateien, die sich auch in anderen Programmen öffnen lassen.

Betreibt die Administration einen eigenen Office-Server (Collabora Online, OnlyOffice oder dessen Abspaltung Euro-Office), öffnet dieser die Dateien. Dann gehen auch OpenDocument und ältere Formate.

## Eine Datei bearbeiten {since=0.17.0}

**Bearbeiten** öffnet die Datei: Flowplans Editor erscheint neben der Seitenleiste, ein Office-Server in einem neuen Tab. Du findest es

- in [Ordnern](/folders) im Menü der Datei (**⋯**, Rechtsklick oder lange drücken),
- oben in der Vorschau,
- unter der Karte einer Datei in einem Dokument,
- neben einer Datei in einer Dateien-Eigenschaft.

Andere können dieselbe Datei gleichzeitig öffnen; ihr seht einander mit Namen. Wer die Seite nur lesen darf, sieht die Datei im Editor, ändert aber nichts.

### Neue Dateien

- **Im Ordner** legt **Neue Office-Datei** ein Textdokument, eine Tabelle oder eine Präsentation an und öffnet sie.
- **Neue Seite → Office** fragt nach Name und Bereich. Die Datei landet im Ordner **Office** dieses Bereichs; gibt es ihn noch nicht, entsteht er dabei.

Bei **Beginnen mit** ist **Leer** voreingestellt. Oder die Datei startet schon mit einem Aufbau:

| Art | Zur Auswahl |
| --- | --- |
| Textdokument | **Brief**, **Protokoll**, **Angebot** |
| Tabelle | **Budget**, **Zeiterfassung**, **Rechnung** (mit fertigen Formeln) |
| Präsentation | **Pitch**, **Statusbericht** |

Ersetze, was in [Klammern] steht. Welche Angaben und welcher Steuersatz auf deine Rechnung gehören, prüfst du selbst. Legt ein Office-Server neue Dateien als OpenDocument an, sind sie immer leer.

### Speichern und Versionen

Der Editor speichert selbst. Alles, was in einer Sitzung geschieht, wird **eine** [Version](/media-library#versionen-einer-datei) der Datei, auch wenn mehrere daran schreiben. Eine Sitzung beginnt, wenn der Erste die Datei zum Bearbeiten öffnet, und endet, wenn der Letzte sie schließt. Die Datei, wie sie vorher war, bleibt unter **Versionen …**. Die Nummer der Version zählt jedes Speichern mit, sie kann also springen.

Dateien, ihre Versionen und noch nicht in die Datei geschriebene Änderungen zählen zum [Speicherplatz](/media-library) von Konto und Arbeitsbereich.

Lädt währenddessen jemand eine neue Version hoch, geht sie nicht verloren: Flowplans Editor meldet, dass es eine neue Version gibt, und bietet deine als Download an. Collabora Online fragt, welcher Inhalt gelten soll. OnlyOffice kann nicht fragen; dort gilt dann der Inhalt aus dem Editor, und die hochgeladene Datei steht unter **Versionen …**. Bewahrt deine Instanz gar keine früheren Versionen auf, ist sie in diesem Fall weg.

## Flowplans eigene Editoren (Beta) {since=0.17.0}

Die Editoren sind neu. Sie können das Übliche, nicht alles, was Word, Excel und PowerPoint können. Was sie nicht anzeigen, bleibt in der Datei. Ginge beim Speichern etwas verloren, steht es vor der ersten Änderung über der Datei.

Oben siehst du, ob alles gespeichert ist und wer noch in der Datei ist.

### Herunterladen

**Herunterladen** oben rechts öffnet ein Menü. **Word**, **Excel** oder **PowerPoint** lädt die Datei selbst. Die anderen Formate entstehen im Browser aus dem, was gerade offen ist, auch wenn es noch nicht gespeichert ist.

- **PDF** öffnet den Druckdialog; dort wählst du „Als PDF speichern“. Der Text bleibt auswählbar. Tabellen passen sich der Seitenbreite an, sehr breite verteilen sich auf mehrere Seiten, und fixierte Zeilen stehen auf jeder Seite. Es fehlen ausgeblendete Blätter und Folien sowie Diagramme und Bilder in Tabellen.
- **Textdokument**: **Markdown**, **Webseite (HTML)** und **Nur Text** übernehmen Überschriften, Listen, Tabellen und Fußnoten, Markdown und Webseite auch die Bilder. Verfolgte Änderungen gelten als angenommen. Kommentare, Kopf- und Fußzeilen fehlen.
- **Tabelle**: **CSV, nur dieses Blatt** enthält das offene Blatt, auf Deutsch mit Semikolon und Dezimalkomma. **OpenDocument** enthält alle Blätter mit Formeln, Farben und Rahmen; fehlt etwas, sagt es ein Hinweis.
- **Präsentation**: **Bilder der Folien** macht aus jeder Folie ein PNG, bei mehreren in einer ZIP-Datei.

### Textdokumente

Seiten wie auf Papier, mit Absatzformaten, Schriften, Listen, Tabellen, Bildern, Links, Kopf- und Fußzeilen. **Im Dokument suchen** ersetzt auch.

- **Kommentare**: Text auswählen und **Auswahl kommentieren**. Rechts stehen alle Kommentare mit Antworten.
- **Änderungen verfolgen** markiert, was du schreibst und löschst. Andere nehmen es unter **Kommentare und Änderungen** an oder lehnen es ab, auch später in Word.
- **Rückgängig** nimmt nur deine eigenen Änderungen zurück.
- Links auf Bildern und eine digitale Signatur gehen beim Speichern verloren.

### Tabellen

Mehrere Blätter, Formeln, Zahlenformate, Schrift, Farben, Rahmen, verbundene Zellen, fixierte Zeilen und Spalten. **Funktionen** schlägt die häufigsten vor. Formeln schreibst du in deiner Sprache, auf Deutsch, Englisch, Französisch, Spanisch oder Italienisch, sonst auf Englisch; in der Datei stehen sie so, dass Excel sie in jeder Sprache versteht.

- Diagramme, Pivot-Tabellen, Kommentare, Auswahllisten, Bilder und Filter von Tabellen siehst du hier nicht. Sie bleiben in der Datei.
- Bei sehr großen Tabellen (über 100.000 Zellen) dauert es einige Sekunden, das Löschen einer Zeile rückgängig zu machen.

### Präsentationen

Folien mit Layouts, Texte, Formen, Bilder, Tabellen und Notizen für dich. **Präsentieren** zeigt die Folien auf dem ganzen Bildschirm.

- **Mit Referentenansicht präsentieren** öffnet ein zweites Fenster mit der aktuellen und der nächsten Folie, deinen Notizen und der Zeit. Zieh das Fenster mit den Folien auf den Bildschirm für dein Publikum und drück dort **F** für Vollbild. Auf dem Handy zeigt **Notizen** beim Präsentieren deine Notizen unter der Folie.
- **Übergang** legt fest, wie eine Folie erscheint: **Überblenden**, **Schieben** oder **Wischen**. **Für alle Folien übernehmen** setzt ihn überall. Er steht auch in der PowerPoint-Datei. Hast du auf deinem Gerät Bewegungen reduziert, entfällt er. Übergänge, die Flowplan nicht kennt, bleiben in der Datei und erscheinen hier als Überblenden.

- Diagramme siehst du, änderst sie hier aber nicht. Dasselbe gilt für Text in Gruppen und in SmartArt.
- Animationen laufen hier nicht ab. Sie bleiben in der Datei.
- Ändern zwei Personen gleichzeitig dieselbe Tabelle, gilt die letzte Änderung.

### Grenzen

- Nur `.docx`, `.xlsx` und `.pptx`. OpenDocument, ältere Formate und Dateien mit Makros zeigt weiterhin die [Vorschau](/file-previews).
- Höchstens **40 MB** pro Datei.
- Fällt die Verbindung kurz aus, schreibst du weiter; die Änderungen gehen hinaus, sobald sie wieder da ist. Zum Öffnen brauchst du eine Verbindung.
- Offen in einem anderen Programm, etwa über das [Netzlaufwerk](/network-drive), lässt sich die Datei hier so lange nur ansehen.

### Ausschalten

Die Administration schaltet die Editoren unter **Einstellungen → Instanz → Erweiterungen & Domains → Office-Dateien bearbeiten → Flowplans eigene Editoren (Beta)** aus. Dann bleibt es bei der Vorschau. Mit einem Office-Server öffnet immer dieser die Dateien.

## Was nicht geht {since=0.17.0}

- **Verschlüsselte Bereiche**: Der Server kann die Dateien nicht lesen.
- **Geschützte Seiten und Journale mit PIN**: Ihre Dateien öffnen sich nicht im Editor.
- **Freigabelinks und veröffentlichte Seiten**: Besucher ohne Konto sehen nur die Vorschau.
- **Dateien aus dem Chat**: Lege sie zuerst in einem Ordner ab.
- **Umbenennen und „Speichern unter“** im Editor: Beides machst du in Flowplan.

Nur mit einem Office-Server: Er bestimmt, welche Dateien sich bearbeiten und welche sich nur ansehen lassen, und er braucht immer eine Verbindung. Meldest du dich in Flowplan ab, endet auch das Bearbeiten; schließ deshalb vorher den Editor. Nach zehn Stunden endet eine Sitzung von selbst, eine Viertelstunde davor erscheint ein Hinweis zum Neuladen.

## Einen Office-Server einrichten {since=0.17.0}

Du brauchst

- einen Server mit genug Arbeitsspeicher. OnlyOffice nennt mindestens **4 GB RAM**, zwei Kerne und 2 GB Swap. Bei Collabora Online hängt es von der Zahl der offenen Dokumente ab.
- eine **eigene Adresse mit HTTPS**, zum Beispiel `https://office.example.com`. Browser zeigen den Editor in Flowplan sonst nicht an.
- einen Reverse Proxy, der **WebSockets** durchreicht. Caddy und Traefik tun das von selbst.
- den Weg in beide Richtungen: Flowplan ruft den Office-Server auf, und der Office-Server ruft Flowplan unter `APP_URL` auf.

### Collabora Online

Collabora signiert seine Anfragen, sobald es ein Schlüsselpaar hat. Das Docker-Image bringt keines mit, also erzeugst du es einmal:

```bash
ssh-keygen -t rsa -N "" -m PEM -f proof_key
sudo chown 1001 proof_key
```

```yaml
services:
  collabora:
    image: collabora/code
    restart: unless-stopped
    cap_add:
      - MKNOD
    environment:
      # Die Adresse von Flowplan: nur sie darf Dateien öffnen.
      aliasgroup1: https://flowplan.example.com:443
      # HTTPS übernimmt der Reverse Proxy.
      extra_params: --o:ssl.enable=false --o:ssl.termination=true --o:welcome.enable=false
    volumes:
      - ./proof_key:/etc/coolwsd/proof_key:ro
    ports:
      - "127.0.0.1:9980:9980"
```

Mit Caddy davor:

```
office.example.com {
  reverse_proxy 127.0.0.1:9980
}
```

Kann Collabora den Schlüssel nicht lesen, sagt der Verbindungstest, dass der Server nicht signiert. Prüfe dann, ob die Datei dem Benutzer gehört, unter dem der Container läuft.

`--o:welcome.enable=false` lässt das Willkommensfenster weg, das Collabora sonst beim ersten Öffnen über die Datei legt.

### OnlyOffice

```yaml
services:
  onlyoffice:
    image: onlyoffice/documentserver
    restart: unless-stopped
    stop_grace_period: 60s
    environment:
      WOPI_ENABLED: "true"
      # Die Adresse von Flowplan: nur sie darf Dateien öffnen.
      IP_FILTER_RULES: allow flowplan.example.com
      # Nur wenn Flowplan für OnlyOffice eine interne Adresse hat:
      # ALLOW_PRIVATE_IP_ADDRESS: "true"
      JWT_SECRET: ${ONLYOFFICE_JWT_SECRET}
    volumes:
      # Hier liegt auch das Schlüsselpaar, mit dem OnlyOffice signiert.
      - onlyoffice-data:/var/www/onlyoffice/Data
      - onlyoffice-lib:/var/lib/onlyoffice
    ports:
      - "127.0.0.1:8080:80"
volumes:
  onlyoffice-data:
  onlyoffice-lib:
```

Den Wert für `ONLYOFFICE_JWT_SECRET` erzeugst du selbst, etwa mit `openssl rand -hex 32`, und legst ihn in die `.env`-Datei daneben. Flowplan braucht ihn nicht.

OpenDocument und das alte `.xls` wandelt OnlyOffice zum Bearbeiten um. Dabei können Einzelheiten der Gestaltung verloren gehen.

### Euro-Office

[Euro-Office](https://github.com/Euro-Office/DocumentServer) ist eine Abspaltung von OnlyOffice. Flowplan spricht mit ihr wie mit OnlyOffice, und der Verbindungstest nennt sie deshalb auch so. Mit Version 9.3.10 ausprobiert: Word-, Excel-, PowerPoint- und OpenDocument-Dateien öffnen sich, und ein Word-Dokument wurde bearbeitet und gespeichert.

```yaml
services:
  euro-office:
    image: ghcr.io/euro-office/documentserver
    restart: unless-stopped
    stop_grace_period: 60s
    environment:
      WOPI_ENABLED: "true"
      # Die Adresse von Flowplan: nur sie darf Dateien öffnen.
      NODE_CONFIG: '{"services":{"CoAuthoring":{"ipfilter":{"rules":[{"address":"flowplan.example.com","allowed":true},{"address":"*","allowed":false}]}}}}'
      # Nur wenn Flowplan für Euro-Office eine interne Adresse hat:
      # ALLOW_PRIVATE_IP_ADDRESS: "true"
      JWT_SECRET: ${EURO_OFFICE_JWT_SECRET}
    volumes:
      # Hier liegt auch das Schlüsselpaar, mit dem Euro-Office signiert.
      - euro-office-data:/var/www/euro-office/Data
      - euro-office-lib:/var/lib/euro-office
    ports:
      - "127.0.0.1:8080:80"
volumes:
  euro-office-data:
  euro-office-lib:
```

Nach dem ersten Start dauert es ein bis zwei Minuten, bis der Server antwortet.

Zwei Dinge solltest du vorher wissen: Das Projekt nennt seine Container-Images selbst Builds zum Testen. Und der Hersteller von OnlyOffice und Euro-Office sind sich uneinig, ob die Abspaltung die Lizenzbedingungen einhält. Lies im Zweifel die Lizenz des Projekts.

### In Flowplan eintragen

1. Öffne **Einstellungen → Instanz → Erweiterungen & Domains → Office-Dateien bearbeiten**.
2. Trag die Adresse ein, unter der Browser den Office-Server erreichen, und wähle **Verbindung testen**. Flowplan zeigt, welcher Server antwortet, welche Dateien er kann und ob er seine Anfragen signiert.
3. **Speichern**. **Format neuer Dateien** legt fest, ob neue Dateien als Microsoft Office oder als OpenDocument entstehen.
4. Öffne zur Probe eine Datei mit **Bearbeiten**. Erst dabei zeigt sich, ob der Office-Server Flowplan erreicht.

Zum Ausschalten leerst du die Adresse. Offene Editoren können dann nichts mehr speichern.

### Umgebungsvariablen

Statt in den Einstellungen lässt sich die Adresse auch in der Umgebung festlegen. Sie hat Vorrang und ist in den Einstellungen dann nur noch zu sehen.

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `OFFICE_SERVER_URL` | *leer* | Adresse des Office-Servers, wie der Browser ihn erreicht. Darf eine interne Adresse sein. `off` schaltet das Bearbeiten ab, auch wenn in den Einstellungen eine Adresse steht. {since=0.17.0} |
| `OFFICE_SERVER_INTERNAL_URL` | *leer* | Adresse, unter der **Flowplan** den Office-Server erreicht, wenn das eine andere ist, zum Beispiel `http://collabora:9980` im selben Docker-Netz. {since=0.17.0} |
| `OFFICE_WOPI_URL` | `APP_URL` | Adresse, unter der **der Office-Server** Flowplan erreicht, wenn das nicht `APP_URL` ist. {since=0.17.0} |
| `OFFICE_ALLOW_PRIVATE` | *leer* | `true` erlaubt interne Adressen und `http://` auch für die Adresse in den Einstellungen. {since=0.17.0} |

Mit einer `http://`-Adresse geht das Bearbeiten nur, solange auch `APP_URL` mit `http://` beginnt.

`OFFICE_WOPI_URL` brauchst du selten. Setzt du sie, erlaube im Office-Server diese Adresse als WOPI-Host. Collabora Online lässt sich dann zusätzlich nur von Adressen einbetten, die es kennt; nenne ihm auch die von `APP_URL`.

## Sicherheit {since=0.17.0}

Der Office-Server bekommt den Inhalt jeder Datei, die jemand öffnet, dazu ihren Namen, den Namen der Person und eine Kennung ihres Kontos. E-Mail-Adressen bekommt er nicht. Betreib ihn deshalb selbst und nur für Instanzen, denen du vertraust.

- **Ein Token für eine Datei und eine Person**: Der Office-Server bekommt nie eine Anmeldung, sondern einen zufälligen Token, der höchstens zehn Stunden gilt und mit der Sitzung der Person endet. Flowplan speichert nur seinen Hash.
- **Rechte bei jeder Anfrage**: Wer aus dem Arbeitsbereich entfernt oder gesperrt wird, kommt sofort nicht mehr an die Datei. Ist die Seite gesperrt oder archiviert, lässt sie sich nur noch lesen.
- **Signaturen**: Hat der Office-Server ein Schlüsselpaar, nimmt Flowplan nur Anfragen an, die er selbst signiert hat und die höchstens 20 Minuten alt sind. Abgewiesene Anfragen stehen in der [Sicherheitszentrale](/security-monitoring). Ohne Schlüsselpaar schützt nur der Token, richte also eines ein.
- **Grenzen**: Beim Speichern gelten die Größe für Uploads und der Speicherplatz wie beim Hochladen.
- **Browser**: Nur die Seite mit dem Editor darf den eingetragenen Server einbetten.

Das Protokoll verlangt, dass der Token in der Adresse der Anfragen steht. Flowplan schreibt ihn in kein Protokoll. Schreibt dein Reverse Proxy vollständige Adressen mit, nimm `/api/wopi/` davon aus.

## Wenn es nicht klappt {since=0.17.0}

| Was du siehst | Woran es liegt |
| --- | --- |
| **Bearbeiten** fehlt | Der Office-Server hat Flowplan noch nicht geantwortet, er kennt das Format nicht, oder du darfst die Datei nicht ändern. Nach dem Speichern der Adresse die Seite neu laden. |
| Der Verbindungstest findet keinen Office-Server | Bei OnlyOffice fehlt `WOPI_ENABLED=true`, oder der Proxy leitet `/hosting/discovery` nicht weiter. |
| Der Editor bleibt leer | Der Proxy reicht keine WebSockets durch, oder der Office-Server hat keine HTTPS-Adresse. |
| Der Editor meldet, dass er nicht zugelassen ist | Flowplan fehlt in `aliasgroup1` oder `IP_FILTER_RULES`. |
| Der Editor kann die Datei nicht laden | Der Office-Server erreicht `APP_URL` nicht. Steht vor Flowplan eine eigene Anmeldung (Cloudflare Access, Pangolin oder ein anderer Proxy), nimm `/api/wopi/` davon aus. |
| In der Sicherheitszentrale steht „Office-Anfrage ohne gültige Signatur abgewiesen“ | Die Uhren der beiden Server gehen auseinander, oder der Office-Server erreicht Flowplan unter einer anderen Adresse als `APP_URL`. Setz dann `OFFICE_WOPI_URL`. |
