---
keywords: ordner, unterordner, ganze ordner hochladen, zip, als zip herunterladen, dateien, dateiablage, dateimanager, dms, hochladen, verschieben, kopieren, kacheln, liste, dateien teilen, freigeben, dateien sammeln, dateien anfordern, upload-link, ohne konto hochladen
---

# Ordner

Ein Ordner ist eine Seite für Dateien. Er liegt im Seitenbaum neben deinen Dokumenten und Datenbanken – mit denselben Rechten, Freigaben, Favoriten und demselben Papierkorb.

## Ordner anlegen {since=0.17.0}

Wähle **Neue Seite → Ordner** und lade mit **Hochladen** Dateien hinein oder zieh sie vom Computer in den Ordner, auch direkt auf seinen Namen in der Seitenleiste. Es gelten dieselbe Upload-Größe und derselbe Speicher wie für andere Dateien.

**Neuer Unterordner** legt einen Ordner darunter an. Auch andere Seiten unter einem Ordner stehen darin, zum Beispiel ein Dokument mit Hinweisen.

## Ganze Ordner hochladen {since=0.17.0}

Zieh einen Ordner vom Computer in einen Ordner, auf eine Seite im Seitenbaum oder auf einen Bereich, oder wähle **Ordner hochladen …**. Flowplan legt die Unterordner genauso an. Gibt es einen Unterordner schon, kommen die Dateien dort hinein.

Vor dem Start siehst du, wie viele Dateien und Ordner es sind, wie groß alles ist und was wegbleibt: zu große Dateien, Systemdateien wie `.DS_Store` und `Thumbs.db` oder Ordner, die du nicht ändern kannst. Liegt eine Datei mit demselben Inhalt schon da, wird sie nicht noch einmal hochgeladen.

Der Fortschritt steht unten am Rand, und du kannst dabei weiterarbeiten. **Abbrechen** hört sofort auf; was schon angekommen ist, bleibt. Ist die Verbindung weg, wartet der Upload und geht danach von selbst weiter. Hast du die Seite neu geladen, zieh denselben Ordner noch einmal hinein: Es fehlt dann nur der Rest.

Auf einmal gehen 20.000 Dateien und 2.000 Ordner, höchstens 20 ineinander. Browser auf dem Handy können keine Ordner auswählen, dort fehlt der Eintrag. Leere Ordner kommen nur beim Ziehen mit.

## Als ZIP herunterladen {since=0.17.0}

**Ordner als ZIP herunterladen** packt einen Ordner mit seinen Unterordnern ein, **Als ZIP herunterladen** die angehakten Dateien. Im Ordner steht der Eintrag unter **⋯** neben **Neuer Unterordner** {since=0.18.0}, denselben gibt es im Menü **⋯** der Seite.

- Im ZIP ist nur, was du lesen darfst, in der aktuellen Version. Unterordner, die [geschützt](/encrypted-spaces#geschuetzte-seiten) sind oder unter einem Journal mit PIN liegen, fehlen, solange du sie nicht geöffnet hast. Schreibgeschützte sind dabei.
- Andere Seiten unter dem Ordner, etwa Dokumente, sind nicht dabei. Dafür gibt es den [Export](/export).
- In ein ZIP passen höchstens 20.000 Dateien und 50 GB, und pro Person laufen zwei gleichzeitig.
- Wird eine Datei während des Downloads gelöscht, nennt sie `Fehlende Dateien.txt` im ZIP.

## Volle Breite mit Unterordnern {since=0.17.1}

Im Menü **⋯** des Ordners oder im Seitenbaum steht unter **Darstellung** neben **Volle Breite** der Schalter **Auch in Unterordnern**. Er zeigt den Ordner und alle Unterordner in voller Breite, auf jeder Ebene und auch die, die später dazukommen. Dokumente und Datenbanken im Ordner behalten ihre eigene Breite.

In den Unterordnern steht dann „Vom Ordner darüber“. Schaltest du es oben wieder aus, hat jeder Unterordner wieder seine eigene Einstellung.

## Dateien finden und ansehen {since=0.17.0}

- **Liste oder Kacheln**: Der Umschalter rechts oben wechselt die Darstellung. Das Gerät merkt sie sich, ebenso die Sortierung nach Name, Datum, Größe, Art oder Person.
- **Filtern**: nach einem Teil des Namens, nach der Art und – wenn mehrere Leute hochgeladen haben – nach der Person.
- **Öffnen**: Ein Klick zeigt Bilder, PDFs, Tabellen, Office-Dateien und 3D-Modelle in der gewohnten [Vorschau](/file-previews).
- **Bearbeiten**: [Office-Dateien](/office-editing) bearbeitest du direkt hier und legst neue an.

Die [Suche](/search-and-notifications) findet die Dateien nach Namen, und [Medien](/media-library) nennt zu jeder Datei ihren Ordner.

## Mit Dateien arbeiten {since=0.17.0}

Das Menü einer Datei (**⋯**, Rechtsklick oder lange drücken) hat **Herunterladen**, **Link kopieren**, **Umbenennen**, **Verschieben …** und **In den Papierkorb**, unter **Mehr** auch **Neue Version hochladen …**, **Versionen …**, **In Ordner kopieren …**, **Als Eintrag in Datenbank …** und **In Seite einfügen …**. {since=0.18.0} Die letzten beiden [verwenden die Datei wieder](/media-library#dateien-wiederverwenden): Sie bleibt im Ordner und wird nicht kopiert. Hake mehrere Dateien an, um sie zusammen zu verschieben, zu kopieren, herunterzuladen oder zu löschen; mit <kbd>Umschalt</kbd> wählst du alle dazwischen.

| Taste | Wirkung |
| --- | --- |
| Pfeiltasten | Zur nächsten oder vorigen Datei |
| <kbd>Leertaste</kbd> | Auswählen, mit <kbd>Umschalt</kbd> bis hierher |
| <kbd>Strg</kbd>/<kbd>⌘</kbd> + <kbd>A</kbd> | Alle geladenen auswählen |
| <kbd>F2</kbd> | Umbenennen |
| <kbd>Entf</kbd> | In den Papierkorb |

In einem Ordner gibt es jeden Namen nur einmal: Lädst du eine zweite `Rechnung.pdf` hoch, fragt Flowplan: Als **neue Version** ersetzt sie die vorhandene, und du findest die alte unter [Versionen](/media-library#versionen-einer-datei). Mit **Beide behalten** wird sie zu `Rechnung (2).pdf`, mit **Überspringen** bleibt alles, wie es ist. Bei mehreren Dateien antwortest du für jede einzeln oder für alle.

## Verschieben {since=0.17.0}

Zieh Dateien auf einen anderen Ordner, in der Ansicht oder in der Seitenleiste, oder nimm **Verschieben …** im Menü. Das geht im ganzen Arbeitsbereich, auch zwischen Bereichen, und du brauchst in beiden Ordnern Schreibrechte. **Rückgängig** holt die Dateien zurück.

**Die Adresse einer Datei bleibt.** Links und Dokumente, die sie zeigen, funktionieren weiter. Wer die Datei öffnen darf, entscheidet ab dann aber der Zielordner. Ändert sich dadurch etwas, sagt Flowplan es dir vorher:

- wie viele Personen Zugriff bekommen oder verlieren,
- ob der Zielordner öffentlich geteilt ist,
- welche Seiten die Datei weiter zeigen: Ist sie in ein Dokument eingefügt, sehen sie dort alle, die das Dokument lesen dürfen,
- auf welchen Seiten sie für Leute ohne Zugriff auf den Zielordner fehlt.

Verschieben lassen sich nur Dateien aus Ordnern. Eine Datei aus einem Dokument kopierst du in einen Ordner; die Kopie ist eine eigene Datei mit eigener Adresse und belegt eigenen Speicher.

## Im Finder oder Explorer öffnen {since=0.17.0}

Ist es auf deiner Instanz eingeschaltet, öffnest du deine Ordner auch als [Netzlaufwerk](/network-drive) auf dem Computer, mit einem App-Passwort aus den Einstellungen.

## Rechte und Teilen {since=0.17.0}

Wer den Ordner lesen darf, sieht und lädt seine Dateien. Wer ihn bearbeiten darf, lädt hoch, benennt um, verschiebt und löscht, auch als eingeladener Gast. Auf einem gesperrten Ordner geht nur Lesen. Mehr dazu unter [Teilen](/sharing).

Über einen Freigabelink oder [veröffentlicht](/publishing) zeigt ein Ordner seine Dateien nur zum Lesen, auch mit einem Link, der Bearbeiten erlaubt. Wer eine Datei hochgeladen hat, steht dort nicht. Unterordner sind dabei, wenn du Unterseiten mit teilst. Besucher können die gezeigten Dateien auch als ZIP herunterladen.

## Dateien sammeln {since=0.17.0}

Mit einem Link zum Sammeln schicken dir Leute ohne Konto Dateien in einen Ordner. Öffne im Ordner **⋯ → Dateien sammeln …** {since=0.18.0} oder nimm denselben Eintrag unter **Teilen → Links**, gib einen Titel ein und verschick den Link.

Besucher sehen nur deinen Titel, deinen Text und was sie selbst gerade schicken. Der Name des Ordners, sein Inhalt und was andere geschickt haben, erscheinen nirgends, und keine Datei lässt sich dort wieder öffnen.

| Einstellung | Ohne Änderung |
| --- | --- |
| **Name**, **E-Mail-Adresse** | Der Name ist Pflicht, die Adresse wird nicht erfragt. |
| **Endet am** | In 30 Tagen |
| **Passwort** | Keins |
| **Arten von Dateien** | Alle. Sonst prüft der Server am Inhalt, ob es wirklich ein Bild oder ein PDF ist. |
| **Grenzen** | 50 Dateien und 1 GB pro Besuch, 500 Dateien und 5 GB insgesamt, Dateien so groß wie für dich |
| **Ein Unterordner pro Person** | Aus. Sonst heißt er wie der angegebene Name, bei gleichen Namen mit einer Nummer. |

- **Du erfährst davon** mit einer Nachricht pro Besuch, wenn jemand **Fertig** wählt oder zehn Minuten nichts mehr kommt. Auf Wunsch bekommen sie auch alle, die dem Ordner folgen.
- **Wer eine Datei geschickt hat**, steht in der Spalte der Personen, die Adresse im Menü der Datei. Beides sehen nur Leute, die den Ordner bearbeiten dürfen.
- **Gleiche Namen** ersetzen nichts: Die zweite `Rechnung.pdf` heißt im Ordner `Rechnung (2).pdf`. Fotos verlieren ihren Aufnahmeort.
- **Pausieren**, **Neue Adresse …** und **Löschen …** stehen im Menü des Links. Was angekommen ist, bleibt.

Einen Link erstellt, wer den Ordner bearbeiten und öffentlich teilen darf. Er arbeitet mit deinen Rechten, und die Dateien zählen zu deinem Speicher und dem des Arbeitsbereichs. Er schließt von selbst, wenn du den Ordner nicht mehr teilen darfst, der Ordner gesperrt oder archiviert wird oder öffentliche Links ausgeschaltet sind. Kommt der Ordner in den Papierkorb, sind seine Links weg. Besucher lesen in jedem Fall denselben Satz.

### Datenschutz beim Sammeln

- Name und E-Mail-Adresse stehen bei den Dateien und im [Inhaltsarchiv](/export) von Leuten, die den Ordner bearbeiten dürfen. Die Adresse wird 90 Tage nach der letzten Datei des Besuchs gelöscht, der Name mit den Dateien.
- Die Seite setzt keine Cookies, nur nach einem Passwort merkt sie sich die Freischaltung. Der Schlüssel des Besuchs bleibt im Tab des Browsers. Sie lädt nichts von anderen Servern und erscheint nicht in Suchmaschinen.
- Anfragen sind pro IP-Adresse begrenzt. Gezählt wird mit einer Prüfsumme im Arbeitsspeicher, gespeichert wird die Adresse nicht.
- Für die ganze Instanz gilt die Tagesgrenze `FLOWPLAN_ANONYMOUS_UPLOAD_MB` ([Konfiguration](/configuration)).

## Löschen und Export {since=0.17.0}

Gelöschte Dateien liegen im [Papierkorb](/pages-and-spaces#papierkorb) und kommen von dort in ihren Ordner zurück. Dateien in Ordnern gelten immer als verwendet: **Alle unbenutzten in den Papierkorb** in den Medien lässt sie in Ruhe. Löschst du einen Ordner endgültig, bleibt eine Datei, die noch in einem Dokument steht, dort erhalten.

Der [Markdown-Export](/export) als ZIP nimmt die Dateien mit, bis er etwa 60 MB groß ist; die übrigen stehen als Links darin. PDF, Word und E-Book enthalten eine Liste mit Links.

## API und KI-Assistenten {since=0.17.0}

`GET /api/pages/{pageId}/folder?sort=name&offset=0&limit=100` listet die Dateien eines Ordners und die Seiten darunter. Hochgeladen wird mit `POST /api/upload` und `pageId`. Die Befehle `file.move` und `file.copy` bringen Dateien in einen Ordner, `file.moveCheck` nennt vorher die Folgen. `folder.createTree` legt viele Unterordner auf einmal an, `folder.checkTree` vergleicht vorher. `GET /api/pages/{pageId}/zip` liefert den Ordner als ZIP, mit `?ids=` nur eine Auswahl und mit `?info=1` nur Anzahl und Größe. `GET /api/pages/{pageId}/collect-links` listet die Links zum Sammeln, `collect.create`, `collect.update`, `collect.renew` und `collect.delete` ändern sie. Mehr unter [API](/api-and-webhooks); für KI-Assistenten gibt es [MCP-Werkzeuge](/mcp-tools#dateien-hochladen).

## Grenzen {since=0.17.0}

- In [verschlüsselten Bereichen](/encrypted-spaces#ordner) gibt es kein Sammeln, kein Netzlaufwerk und keine Office-Bearbeitung, und eine Datei darf höchstens 50 MB haben.
- Ein Ordner lässt sich nicht als Vorlage speichern. **Duplizieren** nimmt seinen Inhalt mit.
- Offline zeigt ein Ordner seine Dateien nicht.

Ordner lassen sich wie andere Funktionen [ausschalten](/instance-features). Vorhandene bleiben dann lesbar.
