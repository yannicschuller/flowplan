---
keywords: mediathek, medien, wiederverwenden, vorhandenes bild, vorhandene datei, duplikat, duplikate, doppelt, zusammenführen, gleich, cover, erwähnung, umbenennen, dateiname
---

# Mediathek

**Medien** in der Seitenleiste zeigt die Dateien aller Seiten, die du lesen kannst. Neben dem Finden und [Löschen](/media-and-files#medien-loeschen) kannst du eine Datei an anderen Stellen verwenden, ohne sie zu kopieren, und Dateien aufräumen, die doppelt da sind.

## Dateien wiederverwenden {since=0.13.4}

- **In einem Dokument**: Tippe `/mediathek` (oder `/media`) und wähle **Aus der Mediathek**. Suche nach dem Namen, filtere **Bilder** oder **Dokumente** und klicke eine Datei an: Sie erscheint als derselbe Block wie beim Hochladen – ein Bild, eine PDF-Karte, eine Dateikarte. **Vom Gerät hochladen …** im selben Dialog führt zum gewohnten Hochladen.
- **Als Cover**: In **Cover ändern** listet der Reiter **Mediathek** die Bilder des Arbeitsbereichs.
- **Mit @**: Der [Erwähnen-Dialog](/links-and-mentions) findet auch Dateien nach ihrem Namen und fügt einen Link auf die Datei ein.
- **Aus Medien oder einem Ordner**: Das Menü einer Datei (Rechtsklick, auf Touchscreens lange drücken) hat unter **Mehr** **Als Eintrag in Datenbank …** – ein neuer Eintrag mit dem Namen der Datei, die Datei in einer Dateien-Eigenschaft, wie wenn du [Dateien auf eine Datenbank ziehst](/databases#dateien-auf-eine-datenbank-ziehen) – und **In Seite einfügen …**, das den Block der Datei ans Ende einer Seite setzt. {since=0.18.0}

Bei Dateien aus einem [Ordner](/folders) nennt Medien den Ordner und öffnet ihn mit einem Klick. Ihr Menü hat **Verschieben …**, das Menü jeder Datei unter **Mehr** auch **In Ordner kopieren …**. {since=0.17.0}

Beim Wiederverwenden wird die Datei nicht kopiert: Sie bleibt eine Datei ihrer Seite, belegt den Speicher einmal und behält ihre Adresse. Wer die Seite lesen kann, in die du sie eingefügt hast, sieht sie dort – solange die Seite sie zeigt, auch über einen Freigabelink oder eine Veröffentlichung dieser Seite. Sonst bekommt niemand so Zugriff: Eine Datei einer privaten Seite bleibt allen verborgen, die weder diese Seite noch eine Seite lesen können, die sie zeigt. In [verschlüsselten Bereichen](/encrypted-spaces) lassen sich Dateien nicht wiederverwenden. Eine Datei im Papierkorb fehlt überall, wo sie gezeigt wird.

## Duplikate {since=0.13.4}

Sind Dateien mehrfach da, zeigt Medien einen Hinweis wie **3 Duplikate**, und der Filter **Duplikate** listet sie in zwei Gruppen:

- **Gleiche Dateien** haben denselben Inhalt, Byte für Byte – egal, wie sie heißen.
- **Vielleicht gleich** haben denselben Namen und dieselbe Größe, aber einen anderen oder noch nicht geprüften Inhalt. Sieh sie dir an, bevor du eine löschst.

**Zusammenführen** behält eine Datei einer Gruppe gleicher Dateien – die älteste oder die, die du mit **Behalten** wählst – und lässt jede Stelle, die eine der anderen zeigt, stattdessen sie zeigen: Dokumente, Einträge und ihre Dateien-Eigenschaften, Cover, Whiteboards, Kommentare, Notizbücher und Dashboards. Die anderen kommen in den [Papierkorb](/pages-and-spaces#papierkorb), von wo du sie wiederherstellen kannst. Zusammenführen kannst du, wenn du jede betroffene Seite bearbeiten darfst; sonst nennt die Gruppe die Seiten, die es verhindern – Seiten, die du nicht lesen kannst, werden nur gezählt.

Dateien in [Ordnern](/folders) bleiben immer an ihrem Platz: Gleicht eine Datei eines Dokuments einer im Ordner, bleibt die im Ordner; zwei Dateien aus Ordnern werden nicht zusammengeführt. {since=0.17.0}

Anmerkungen auf einer PDF gehören zu ihrer Datei: Hat in einer Gruppe eine Datei Anmerkungen, bleibt beim Zusammenführen immer sie; haben mehrere Dateien Anmerkungen, zeigt die Gruppe **Unterschiedliche Anmerkungen, nicht zusammenführbar** mit den Seiten, die sie zeigen – löschen kannst du eine davon weiterhin von Hand.

Lädst du eine Datei hoch, die es im Arbeitsbereich mit gleichem Namen und Inhalt schon gibt und die du lesen kannst, wird sie nicht ein zweites Mal gespeichert: Die vorhandene Datei wird verwendet. Anhänge von Kommentaren und PDFs (wegen ihrer Anmerkungen) werden immer eigens gespeichert.

## Dateien umbenennen {since=0.15.0}

Gib einer hochgeladenen Datei einen besseren Namen – aus `scan-0042.pdf` wird etwa **Buchungsbestätigung.pdf** –, ohne sie herunter- und wieder hochzuladen. **Umbenennen** findest du hier:

- im Menü eines Datei-, PDF-, Video-, Audio- oder Bildblocks (über seinen Griff),
- in einer **Dateien**-Eigenschaft eines Eintrags neben der Datei (Stift-Symbol),
- im PDF-Viewer, im [PDF-Seitenfenster](/media-and-files#pdf-im-seitenfenster) und im Bildbetrachter,
- in den **Medien** über das Stift-Symbol an der Datei oder ihr Menü.

Du bearbeitest den Namen; die Endung bleibt und steht neben dem Feld. **Enter** benennt um, **Escape** bricht ab. Der Name darf nicht leer sein, kein `/`, `\` und keine Steuerzeichen enthalten, nicht mit einem Punkt beginnen und ist mit Endung höchstens 200 Zeichen lang. Namen müssen nicht eindeutig sein – nur in einem [Ordner](/folders) gibt es jeden Namen einmal {since=0.17.0}.

Die Datei behält Inhalt, Adresse, Rechte und alle Links auf sie. Downloads, Suche, Medien, Exporte und Dateikarten zeigen den neuen Namen. Blöcke, die die Datei mit ihrem Namen zeigen – eine Dateikarte, der Alternativtext eines Bilds, ein Link mit dem Namen als Text –, zeigen immer ihren aktuellen Namen, auch auf geteilten und veröffentlichten Seiten; die Seiten selbst ändern sich dabei nicht. Eine eigene Beschriftung bleibt. Wer die Seite offen hat, sieht es sofort. Umbenennen darf, wer die Seite der Datei bearbeiten darf – wie beim [Löschen](/media-and-files#medien-loeschen). In [verschlüsselten Bereichen](/encrypted-spaces) geht es nicht, weil der Name dort mit dem Inhalt verschlüsselt ist. Über die [API](/api-and-webhooks) ist es der Befehl `file.rename`, für KI-Assistenten das [MCP-Werkzeug](/mcp-tools) `rename_file`.

## Versionen einer Datei {since=0.17.0}

Hat sich eine Datei geändert, lade sie als neue Version hoch statt als zweite Datei. **Ihre Adresse bleibt**, und jede Seite, die sie zeigt, zeigt den neuen Inhalt. **Neue Version hochladen …** und **Versionen …** stehen im Menü der Datei: in [Ordnern](/folders) und in den **Medien** unter **Mehr**, an Datei- und Bildblöcken, in einer **Dateien**-Eigenschaft und im PDF-Viewer.

**Versionen …** zeigt, wer wann welche Version hochgeladen hat und wie groß sie ist. Du kannst jede ansehen, herunterladen und **wiederherstellen**. Wiederherstellen legt eine neue Version an; auch die bisherige bleibt erhalten.

- **Dieselbe Art**: Ein PDF ersetzt ein PDF, ein Bild ein Bild. Der Name bleibt, die Endung folgt dem neuen Inhalt.
- **Anmerkungen in PDFs** bleiben bei der Version, auf der sie entstanden sind. Die neue beginnt ohne; Flowplan sagt es dir vor dem Hochladen. Stellst du die alte Version wieder her, sind sie wieder da. Kommt eine neue Version, während du noch schreibst, lassen sich deine Striche nicht mehr speichern: Flowplan sagt es dir, und **Mit Anmerkungen herunterladen** gibt dir das PDF, auf dem du geschrieben hast, mit ihnen.
- **Wer darf das?** Alle, die die Seite der Datei bearbeiten dürfen. Wer nur liest, sieht immer die aktuelle Version, ebenso alle mit einem Freigabelink.
- **Wie lange?** Normalerweise bleiben die letzten 20 früheren Versionen, jede 90 Tage lang. Sie zählen zum [Speicher](/account-limits). Administratoren [ändern beides](/administration#grenzen-aufbewahrung) – 0 Versionen heißt, dass eine neue Version den Inhalt endgültig ersetzt – und sehen unter **Speicher & Sicherung**, wie viel Platz sie belegen.

Kopien beginnen ohne frühere Versionen, und Exporte enthalten nur die aktuelle. Keine Versionen haben Dateien in [verschlüsselten Bereichen](/encrypted-spaces), im Chat und in Kommentaren, Aufnahmen und Clips sowie die Dateien von Notizbüchern.
