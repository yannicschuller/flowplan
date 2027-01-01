---
keywords: Bild, Datei, Anhang, Upload, PDF, Einbettung, YouTube, Google Drive, Google Docs, Google Maps, My Maps, Nextcloud, Karte, Medien, Sprachnotiz, Transkription, 3D, CAD, STL, STEP, OBJ, glTF, 3MF, IGES, DXF, DWG, Zeichnung, Layer, Messen
---

# Bilder, Dateien und Sprachnotizen

Bilder, Dateien, PDFs und Einbettungen in Dokumenten – hochladen, anmerken, wieder löschen – und Sprachnotizen, die Flowplan auf Wunsch abschreibt.

## Bilder, Dateien und Einbettungen

- **Einfügen aus der Zwischenablage** (++⌘ V++) oder Hineinziehen lädt Bilder und Dateien hoch. Bilder lassen sich an den Rändern in der Größe ändern.
- **Bildleiste**: Zeigst du auf ein Bild (auf dem Handy: antippen), erscheint oben rechts eine kleine Leiste: **Kommentieren**, **Beschriftung**, **Bild ersetzen** (Platz, Breite, Beschriftung und Ausrichtung bleiben), **Zuschneiden**, **Drehen**, **Herunterladen**, [**Bild vergrößern**](/file-previews#bilder-und-diagramme-vergroessern) und **…** mit Ausrichtung (links, Mitte, rechts), **Bild markieren**, **Bild kopieren**, **Link zum Block kopieren** und **Löschen**.
- **Fotos werden vor dem Hochladen verkleinert**: höchstens 2560 px an der längeren Seite, gespeichert als WebP. Die Kameradrehung bleibt erhalten, Metadaten wie der Aufnahmeort werden entfernt. {since=0.17.1} Auch Importe, TIFF, DNG, MP4 und MOV verlieren den Aufnahmeort, eine laufend aufgezeichnete Strecke (Action-Cam, Drohne) nicht. GIFs, SVGs und Dateien, die kaum kleiner würden, bleiben unverändert. Anhänge in Dateien-Eigenschaften und Formularen werden im Original gespeichert.
- **Während des Hochladens** steht an der Stelle, an der die Datei landet, ein Platzhalter mit Name, Fortschritt (Prozent und MB) und **×** zum Abbrechen – eine Zeile je Datei. Du kannst währenddessen weiterschreiben; die Datei kommt trotzdem an ihre Stelle. {since=0.12.0} Verlässt du die Seite oder schließt du den Tab, bevor sie angekommen ist, fragt Flowplan vorher nach. {since=0.18.0}
- **PDFs** stehen über die ganze Breite im Dokument: Name und Größe, darunter die aktuelle Seite mit **3 von 12** zum Blättern. {since=0.14.0} **Anzeige** im Blockmenü wechselt zwischen **Kompakt** (der kleinen Karte), **Volle Breite** und **Alle Seiten**: Dann stehen die ersten 10 Seiten untereinander, **Alle … Seiten zeigen** holt den Rest. {since=0.18.0} Ein Klick auf die Seite öffnet den PDF-Viewer mit Zoom und **Herunterladen**. Zwei Finger zoomen und verschieben die Seiten, auf dem Trackpad die Pinch-Geste oder Strg + Scrollen. Die Knöpfe und <kbd>⌘</kbd> <kbd>+</kbd>/<kbd>−</kbd> ändern den Zoom in Schritten von 25 %. <kbd>Esc</kbd> schließt den Viewer. Dasselbe gilt für PDFs in den Medien, in Dateien-Eigenschaften von Datenbanken und auf veröffentlichten Seiten. In bearbeitbarem Text öffnet ein Link auf ein PDF den Viewer mit <kbd>⌘</kbd>-Klick. Im Viewer lässt sich auf dem PDF schreiben – siehe [PDFs anmerken](#pdfs-anmerken).
- **Bilder markieren**: Doppelklick auf ein Bild (oder den Stift in der Werkzeugleiste, solange das Bild ausgewählt ist, oder **… → Bild markieren** in der Bildleiste) öffnet es zum Bearbeiten – mit **Stift**, **Textmarker**, **Pfeil**, **Rechteck**, **Kreis** und **Text**, sieben Farben und drei Strichstärken, Rückgängig mit ++⌘ Z++. **Speichern** legt ein neues Bild an; Original und Markierungen bleiben daran, sodass sie sich später ändern oder entfernen lassen. Zwei Finger zoomen und verschieben (bis 8×), am Computer ⌘/Strg + Mausrad; **Einpassen** zeigt wieder das ganze Bild. {since=0.11.0}
- **Markierungen ändern**: Mit **Auswählen** (oder **Text** auf einem Text) klickst oder tippst du eine Markierung an – auch nach dem Speichern. Ziehen oder der Griff links verschiebt sie, der Eckgriff ändert die Größe von Text und Formen, ✕ löscht. ++Tab++ springt von Markierung zu Markierung, Pfeiltasten verschieben (++⇧++: größere Schritte), ++Entf++ löscht, ++Esc++ hebt die Auswahl auf. Doppelklick oder Doppeltippen bearbeitet einen Text; Farbe und Größe bleiben. Jedes Verschieben und Vergrößern ist ein Schritt für ++⌘ Z++. Mit **Nur mit dem Stift zeichnen** wählt Antippen aus, und die Griffe folgen auch dem Finger. {since=0.13.2}
- **Bilder zuschneiden und drehen**: **Zuschneiden** in der Bildleiste zeigt das ganze Bild mit einem Rahmen. Zieh den Rahmen oder seine Griffe (auf dem Handy größer), oder setz den Fokus auf einen Griff und bewege ihn mit den Pfeiltasten (++⇧++ für größere Schritte) – die neue Größe wird angesagt. Wähle **Frei**, **1:1**, **4:3**, **16:9** oder **Original**; ++Enter++ oder **Fertig** übernimmt, ++Esc++ bricht ab. **Drehen** dreht das Bild um 90° nach links oder rechts oder spiegelt es horizontal oder vertikal. Die Datei bleibt unverändert: Der Ausschnitt ist eine Einstellung des Bildes, Rückgängig und gemeinsames Bearbeiten schließen ihn ein, und **Zurücksetzen** holt das ganze Bild zurück. Exporte (PDF, Word, EPUB, Markdown), Drucken und veröffentlichte Seiten zeigen den Ausschnitt. Fotos vom Handy erscheinen immer aufrecht. Das Cover einer Seite schneidest und drehst du genauso unter **Cover ändern**. {since=0.13.0}
- Die **Medien** in der Seitenleiste sammeln alle Uploads des Arbeitsbereichs zum Wiederverwenden.
- {since=0.12.4} In den **Medien** hat jede Datei ein Menü (Rechtsklick, auf dem Touchscreen lange drücken): dasselbe wie im [Ordner](/folders), unter **Mehr** auch **Seite „…“ öffnen** und bei Tabellen **Als Datenbank** (siehe [Tabellen](/file-previews#tabellen)). {since=0.18.0}

Dateien aus den **Medien** an anderen Stellen verwenden, ohne sie zu kopieren, und Duplikate zusammenführen: siehe [Mediathek](/media-library). {since=0.13.4}

### Dateien als eigene Seiten hochladen {since=0.12.1}

Lädst du eine Datei direkt in einen Bereich statt in eine Seite, wird sie ein eigenes Dokument mit dem Dateinamen als Titel und der Datei mit ihrer üblichen Vorschau. Darunter kannst du weiterschreiben; die Seite verhält sich wie jede andere.

- **Hineinziehen:** Zieh Dateien vom Computer auf einen Bereich in der Seitenleiste – sie landen auf seiner obersten Ebene – oder auf eine Seite, dann werden sie ihre Unterseiten. Eine gestrichelte Umrandung zeigt, wohin sie gehen. Seiten im Seitenbaum verschiebst du weiter wie gewohnt.
- **Datei hochladen …** findest du im Fenster **Neue Seite** (über **+** an einem Bereich oder einer Seite) und im Menü **…** eines Bereichs. Du kannst mehrere Dateien auf einmal wählen.
- {since=0.12.4} **Mit der Art Datenbank:** Wählst du in **Neue Seite** erst **Datenbank** und dann **Datei hochladen …**, wird eine `.csv`-, `.xlsx`- oder `.numbers`-Datei keine Seite, sondern eine neue [Datenbank](/databases) an derselben Stelle, die sich gleich öffnet. Die erste Zeile nennt die Eigenschaften, ihre Typen (Zahl, Datum, Checkbox, URL, sonst Text) erkennt Flowplan an den Werten, die erste Spalte wird der Titel und der Dateiname der Name. Hat die Arbeitsmappe mehrere Blätter, wählst du eines; sie heißt dann „Datei – Blatt“. Die Datei selbst wird nicht gespeichert. Andere Dateien werden auch hier eigene Seiten.
- **In den Medien** fragt **Hochladen …** nach dem Bereich und, wenn du willst, nach der Seite, unter der die neuen Seiten liegen sollen.
- **Mehrere Dateien** laden nacheinander hoch. Unten links zeigt ein kleines Fenster jede Datei mit Fortschritt und **×** zum Abbrechen; ist eine Seite erstellt, öffnet das Pfeil-Symbol daneben sie. Lehnt der Server eine Datei ab (zu groß, Speicherplatz voll), steht der Grund dort, und die übrigen laden weiter.

Es gelten die üblichen Grenzen und Rechte des Hochladens, und es braucht eine Verbindung zum Server. In [verschlüsselten Bereichen](/encrypted-spaces) ziehst du Dateien stattdessen in eine Seite. Aus den Apps für iPhone, iPad und Android: [Teilen aus anderen Apps](/mobile-capture#teilen-aus-anderen-apps).

### Medien löschen

In den **Medien** wählst du Dateien über ihr Kästchen aus und legst sie mit **In den Papierkorb** (oder dem Papierkorb-Symbol an der Datei) in den Papierkorb. Das geht ohne Rückfrage, weil es sich rückgängig machen lässt. Löschen darf, wer die Seite der Datei bearbeiten darf; Leser und Gäste können es nicht.

- **Nicht verwendet**: Dateien, die in keiner Seite, keinem Eintrag, Whiteboard oder Kommentar des Arbeitsbereichs mehr vorkommen, tragen dieses Kennzeichen. Der Filter **Nicht verwendet** zeigt nur sie, **Alle unbenutzten löschen** legt sie nach einer Rückfrage gesammelt in den Papierkorb. Ältere Versionen im Versionsverlauf zählen nicht als Verwendung und können solche Dateien noch zeigen.
- Ein Bild aus einem Dokument zu entfernen, löscht die Datei nicht – sie gilt danach nur als nicht verwendet.
- Alte, nicht mehr verwendete Coverbilder einer Seite entfernst du auch direkt unter **Cover ändern**, siehe [Seitenaktionen](/pages-and-spaces#seitenaktionen). {since=0.11.0}
- Solange eine Datei im Papierkorb liegt, ist sie nirgends mehr abrufbar, auch nicht über Freigaben und Veröffentlichungen. Seiten, die sie noch zeigen, haben an ihrer Stelle einen Platzhalter **Datei fehlt**. Beim Wiederherstellen kommt sie unverändert zurück.
- Endgültig gelöscht wird sie – auch im Ordner `uploads` und in [Objektspeicher](/storage-and-backups) wie S3 – erst beim Leeren des Papierkorbs, mit **Endgültig löschen** oder nach Ablauf der Frist, siehe [Papierkorb](/pages-and-spaces#papierkorb). Bis dahin zählt sie zum Speicherplatz.
- **Einbetten** (`/embed`) nimmt eine Adresse entgegen: YouTube, Vimeo, Loom, Spotify, Figma und CodePen erscheinen als Player mit wählbarer Breite, Google Drive, Docs und Maps als [Karte zum Laden](#google-einbettungen), [Nextcloud-Freigaben](#nextcloud-einbettungen) ebenso, andere Seiten als Linkkarte mit Titel und Vorschaubild.
- Links auf Seiten und Erwähnungen von Personen zeigen beim Überfahren eine Vorschau.
- Die maximale Dateigröße legt die Administration fest (Standard 10 MB).

### Google-Einbettungen {since=0.14.3}

Dateien aus **Google Drive** und **Google Docs, Tabellen, Präsentationen und Formulare** zeigen zuerst eine Karte mit **Mit Google laden** und **In Google öffnen**. Erst der Klick lädt die Vorschau; dabei gehen Daten an Google. **Google-Einbettungen immer laden** (auf der Karte oder unter **Einstellungen → Darstellung & Sprache**) überspringt die Karte auf allen Geräten; veröffentlichte Seiten, Exporte und Druck laden nie von selbst.

Die Datei muss für **Jeder mit dem Link** freigegeben sein, oder wer liest, ist bei Google angemeldet und hat Zugriff. Unter **Einstellungen → Instanz → Erweiterungen & Domains** schaltet die Administration **Google-Einbettungen erlauben** aus; vorhandene erscheinen dann als Link.

**Google Maps** und **My Maps** gehen genauso: Füge den Code aus **Teilen → Karte einbetten** oder seine Adresse ein, oder den Link deiner Karte aus My Maps. {since=0.15.0}

### Nextcloud-Einbettungen {since=0.16.0}

Öffentliche Freigabelinks der Nextcloud-Server, die die Administration unter **Einstellungen → Instanz → Erweiterungen & Domains → Nextcloud-Server** einträgt, werden zur Karte – allein in eine leere Zeile eingefügt oder mit `/embed`. Erst **Mit Nextcloud laden** lässt Flowplan die Datei abrufen (bis 50 MB) und zeigt sie in den eigenen Viewern: PDF, Bild, Office-Vorschau oder Text. Verlinke eine Datei, auch eine in einem freigegebenen Ordner. Das Passwort einer Freigabe fragt die Karte ab; es geht einmal an Nextcloud und wird nie gespeichert. **Nextcloud-Einbettungen immer laden** wirkt wie bei Google; veröffentlichte Seiten laden nur auf Klick.

### PDFs anmerken

Wer die Seite bearbeiten darf, zu der ein PDF gehört, findet im PDF-Viewer **Anmerken** (nicht in [verschlüsselten Bereichen](/encrypted-spaces) und auf gesperrten Seiten). Darunter erscheint eine Werkzeugleiste: **Stift** (mit dem Apple Pencil oder einem anderen Tablet-Stift folgt die Strichstärke dem Druck), **Textmarker** (durchscheinend, liegt unter der Schrift und der Tinte), **Radierer** (**Ganze Striche** oder **Teilweise** – dann verschwindet nur, was unter dem Radierer liegt), **Lasso**, **Text** und **Laserpointer** (zeigt etwas, ohne zu bleiben). Dazu Farben, drei Breiten, Rückgängig und Wiederholen (++⌘ Z++, ++⇧ ⌘ Z++).

![Ein Fachartikel im PDF-Viewer beim Anmerken: markierte Sätze, eine eingekreiste Zahl in einer Tabelle und handschriftliche Notizen](/screenshots/pdf-annotate.webp "Ein PDF mit Textmarker und Stift angemerkt – gespeichert als Version.")

- **Lieblingsstifte**: Die drei Stifte neben den Werkzeugen merken sich Farbe und Breite; änderst du sie, während einer gewählt ist, ändert sich der Lieblingsstift mit. Sie gelten auf diesem Gerät.
- **Formen**: Halte den Stift am Ende eines Strichs kurz still – aus einer gezeichneten Linie wird eine gerade, aus einem Rechteck, Kreis, Dreieck oder einer Raute die saubere Form. Abschalten lässt sich das in den **Stifteinstellungen** (Zahnrad).
- **Lasso**: Umkreise Striche und Text, um sie zu verschieben, am Griff unten rechts zu vergrößern oder zu verkleinern, umzufärben, zu kopieren (++⌘ C++, Einfügen mit ++⌘ V++ – auch auf einer anderen Seite), zu duplizieren oder zu löschen.
- **Text** setzt du mit einem Tipp auf die Seite; ein Tipp auf vorhandenen Text ändert ihn. Am Griff links verschiebst du das Textfeld, die Ecke unten rechts ändert die Schriftgröße (auch mit ++Tab++ und den Pfeiltasten) – wie im [Notizbuch](/notebook-tools#werkzeuge-lieblingsstifte-und-radierer). {since=0.13.1} Mit Scribble schreibst du auf dem iPad mit dem Stift hinein.
- **Nur mit dem Stift zeichnen**: Sobald du auf einem Gerät mit dem Stift geschrieben hast, schreibt nur noch der Stift – Finger blättern und zoomen, eine aufliegende Hand hinterlässt keine Spuren. Die Einstellung teilen sich PDFs, Whiteboards und Bilder; abschalten lässt sie sich in den **Stifteinstellungen**, dann schreibt auch ein Finger, und zwei Finger blättern und zoomen.
- **Apple Pencil**: Das Radierer-Ende eines Stifts radiert. In der iPad-App wechselt Doppeltippen oder Drücken zum Radierer und zurück – wie in den iPad-Einstellungen festgelegt, oder in den **Stifteinstellungen** fest auf Radierer, letztes Werkzeug oder nichts.

Die Anmerkungen gehören zur Seite des PDFs, nicht zum Bildschirm: Sie bleiben bei jedem Zoom an ihrer Stelle und gelten für alle, die das PDF öffnen – wer nur lesen darf, sieht sie, kann sie aber nicht ändern. Das PDF selbst bleibt unverändert. **Fertig** (oder ++⌘ S++) speichert; jedes Speichern ist eine Version, die du über das Uhr-Symbol wieder laden kannst. Hat jemand anderes die Anmerkungen inzwischen gespeichert, gewinnt deine Fassung, und ein Hinweis nennt, wer; die andere bleibt als Version erhalten. Text, den du auf ein PDF schreibst, findet die Suche – in der App für iPhone und iPad auch die Handschrift selbst, und **In Text umwandeln** macht aus ausgewählter Handschrift getippten Text (siehe [Handschrift erkennen](/notebooks#handschrift-erkennen-iphone-und-ipad)).

Soll ein PDF zum Heft werden, in dem du Seite für Seite schreibst und Blätter ergänzt, öffne es als [Notizbuch](/notebooks#notizbuch-anlegen): Jede PDF-Seite wird ein Blatt.

**Herunterladen** lädt weiterhin das Original. **Mit Anmerkungen herunterladen** (daneben, sobald es Anmerkungen gibt; auch im Seitenfenster {since=0.18.0}) erzeugt ein neues PDF, auf dem die Anmerkungen als scharfe Vektorgrafik liegen. Geschützte (verschlüsselte) PDFs lassen sich nur ohne Anmerkungen herunterladen; Text erscheint in Helvetica, Zeichen außerhalb des westeuropäischen Zeichensatzes als „?“.

### PDF im Seitenfenster {since=0.11.0}

Ein PDF kann neben der Seite offen bleiben, während du schreibst: Rechtsklick (auf dem Touchscreen lange drücken) auf eine PDF-Karte im Dokument, auf ein PDF in den **Medien** oder auf einen PDF-Link, dann **Im Seitenfenster öffnen**. In den **Medien** und bei Dateien in den Suchergebnissen gibt es dafür auch ein eigenes Symbol. Das PDF legt sich rechts neben die Seite, das Dokument oder Notizbuch links wird schmaler und bleibt voll bedienbar. Seite und Zoom bleiben; die Breite ziehst du am linken Rand, das Gerät merkt sie sich. Auf dem Smartphone ist es ein Blatt, das du nach unten wegwischst. <kbd>Esc</kbd> oder **×** schließt es, ein anderes PDF ersetzt es.

Wer die Seite des PDFs bearbeiten darf, schreibt sofort darauf: Es sind dieselben Anmerkungen wie im PDF-Viewer – sie gehören zum PDF, alle mit Zugriff sehen sie, und sie werden beim Schreiben gespeichert (jede Speicherung ist eine Version). Leser sehen sie, ohne sie zu ändern; in verschlüsselten Bereichen und auf gesperrten Seiten gibt es kein Anmerken. Mit **Anmerken** schaltest du den Stift aus und ein.

**Bereich übernehmen:** Mit **Bereich** umfährst du einen Teil einer Seite (oder ziehst schräg darüber für ein Rechteck). **Einfügen** setzt ihn als Bild in das Dokument oder Notizbuch, in dem du zuletzt gearbeitet hast; du kannst den Bereich auch dorthin ziehen. Das Bild wird scharf aus der PDF-Seite erzeugt und wie jedes Bild hochgeladen. Darunter steht „Name.pdf, S. 3“ – ein Klick darauf öffnet das PDF im Seitenfenster an genau dieser Seite.

### Links und Inhaltsverzeichnis in PDFs {since=0.13.0}

Links in einem PDF funktionieren im PDF-Viewer und im Seitenfenster – praktisch bei digitalen Planern und Lehrbüchern. Ein Link auf eine andere Stelle im PDF springt zu dieser Seite. Ein Link auf eine Website oder eine E-Mail-Adresse fragt erst **Link öffnen: example.com?**; **Öffnen** öffnet ihn in einem neuen Tab, **Abbrechen** bleibt hier. Angeboten werden nur Webadressen (http, https) und E-Mail-Links – Skripte, Links auf Dateien deines Geräts und andere Arten von Links in einem PDF werden ignoriert. Während du anmerkst, gehört die Seite dem Stift und Links reagieren nicht; im Seitenfenster funktionieren sie, wenn weder **Anmerken** noch **Bereich** an ist.

Hat das PDF ein Inhaltsverzeichnis (Lesezeichen), zeigt **Inhalt** es an (das Listensymbol in der Leiste des Viewers, die Schaltfläche **Inhalt** im Seitenfenster), verschachtelt wie im PDF; ein Tipp springt zum Kapitel, das Kapitel der aktuellen Seite ist hervorgehoben.

### Dateien ansehen

3D- und CAD-Dateien, 2D-Zeichnungen, HTML-Dateien, Tabellen, Präsentationen und Textdokumente öffnen sich in einer eigenen Vorschau – siehe [Dateien ansehen](/file-previews).

## Sprachnotizen und Besprechungen

`/sprachnotiz` öffnet die Aufnahme: Mikrofon antippen, sprechen, **Aufnahme beenden** – bis zu **zwei Stunden**, genug für eine Besprechung. Die Aufnahme lässt sich anhören oder verwerfen; **Einfügen** legt sie als Audio in die Seite (im Rahmen der Upload-Grenze der Instanz). Ist die Spracherkennung eingerichtet, folgt darunter das Gesprochene als Text; sonst bietet der Dialog nur das Audio an.

- **Bis der Text da ist**, steht das unter der Aufnahme, mit **×** zum Abbrechen. Schreib solange weiter: Der Text landet dort, deine Schreibmarke bleibt, wo sie ist. Er kommt auch an, wenn die Verbindung zwischendurch abbricht. {since=0.18.0}
- **Lange Aufnahmen** gehen in Teilen an den Server, der sie zusammensetzt und an die Spracherkennung schickt. Die Größe begrenzt `WHISPER_MAX_MB` (Standard 200).
- **Transkript mit Zeitmarken:** Liefert die Spracherkennung Abschnitte mit Zeiten (OpenAI-kompatibles `verbose_json`, etwa faster-whisper-server, speaches oder whisper.cpp), erscheint ein aufklappbarer Block **Transkript · Dauer** mit einem Absatz je Passage und ihrer Zeitmarke (`00:04`, `1:02:05`).
- **Sprecher:** Nur wenn der Dienst selbst Sprecher trennt (Diarisierung, einzuschalten mit `WHISPER_DIARIZE=on` bei Servern, die `diarize` kennen) und je Abschnitt einen Sprecher zurückgibt, steht vor jeder Passage **Sprecher 1**, **Sprecher 2** … Flowplan rät keine Sprecher aus Pausen. Kennt der Dienst nur einfaches JSON, wird der Text wie bisher als Absätze eingefügt.
- **Danach mit KI zusammenfassen** fasst das Transkript zusammen ([Zusammenfassungen](/ai-writing#zusammenfassungen)).
- **In den Apps** für iPhone, iPad und Android nimmt die App auf; iPhone und iPad machen auf dem Gerät Text daraus, ohne Spracherkennung auf dem Server ([Sprachnotizen in Seiten](/mobile-capture#sprachnotizen-in-seiten)).
- **Aufgaben und Zusammenfassung erzeugen** (wenn [KI-Aktionen](/ai-actions#ki-aktionen) für dich eingeschaltet sind): Die KI schlägt eine Zusammenfassung mit Beschlüssen und eine Aufgabenliste mit verantwortlichen Personen und Terminen vor – als Vorschau mit Kästchen; erst **Ausführen** fügt sie in die Seite ein.
