---
keywords: MCP, Werkzeuge, Seiten ändern, Datenbank-Ansichten, Bereiche, Duplizieren, Dateien hochladen, Workflows
---

# MCP: Werkzeuge im Detail

Wie die [MCP-Werkzeuge](/mcp#werkzeuge) Seiten, Datenbanken, Bereiche, Dateien, Workflows und Funktionen ändern. Einrichtung, Rechte und Sicherheitshinweise stehen unter [MCP: KI-Assistenten](/mcp).

## Seiten ändern {since=0.9.8}

`update_page` ersetzt den Text eines Dokuments durch Markdown (`mode: "replace"`, der Standard), hängt ihn ans Ende (`"append"`) oder ersetzt einen Abschnitt: `section` nennt eine Überschrift, ersetzt werden die Überschrift und alles darunter bis zur nächsten Überschrift gleicher oder höherer Ebene. Beginnt das Markdown mit einer Überschrift, tritt sie an die Stelle der alten; sonst bleibt die Überschrift stehen. Gibt es die Überschrift nicht oder mehrfach, bekommt der Assistent die Liste der Überschriften (eine doppelte wählt er mit `occurrence`). Vor jedem Ersetzen hält Flowplan den Text als [Version](/import-export-versions#versionsverlauf) fest, und offene Editoren sehen die Änderung sofort.

`read_page` liefert zusätzlich die `revision` des Dokuments. Gib sie an `update_page` mit: Hat sich die Seite inzwischen geändert – auch weil jemand im Editor tippt –, wird die Änderung abgelehnt, und der Assistent liest die Seite neu, statt neueren Text zu überschreiben. `update_page` ändert nur Dokumente; gesperrte Seiten und Seiten in [verschlüsselten Bereichen](/encrypted-spaces) werden abgelehnt.

`move_page` folgt denselben Regeln wie das Verschieben in der Seitenleiste: Schreibrechte an beiden Enden und nie unter die Seite selbst oder eine ihrer Unterseiten. `trash_page` und `trash_record` legen nur in den [Papierkorb](/pages-and-spaces#papierkorb) – dort holst du es unter **Papierkorb → Wiederherstellen** zurück, und die Antwort nennt, wie lange der Papierkorb es aufbewahrt. **Endgültig löschen gibt es über MCP nicht.**

`duplicate_page` wirkt wie **Duplizieren** im Seitenmenü: Die Seite kommt samt Unterseiten, Datensätzen und Anhängen als Kopie direkt hinter das Original, mit „(Kopie)“ im Titel. Nötig sind Schreibrechte an der Seite und Lesezugriff auf alles darunter; gesperrte Seiten und [verschlüsselte Bereiche](/encrypted-spaces) werden abgelehnt. {since=0.16.0}

`set_task` ändert eine Aufgabe, ohne den Text zu ersetzen: abhaken oder wieder aufhaken, Status, Fälligkeit oder zugewiesene Person setzen (per E-Mail-Adresse oder Name; die Person wird benachrichtigt). `read_page`, `get_record` und `my_tasks` nennen jede Aufgabe mit `index` und `key`; mit beiden lehnt `set_task` ab, wenn sich die Aufgabe inzwischen geändert hat. Der Text der Aufgabe allein geht auch, solange er eindeutig ist.

Außerdem ist jede Seite als **Ressource** `flowplan://page/<ID>` abrufbar (deine Favoriten sind aufgelistet). Es gibt zwei **Prompts**: *Seite zusammenfassen* und *Meinen Tag planen*.

## Tags und Eigenschaften einer Seite {since=0.17.0}

`set_page_properties` setzt [Tags](/page-tags) und Eigenschaften einer normalen Seite. So finden Suche, Filter und Abfrage-Blöcke auch die Notizen, die ein Assistent schreibt. `addTags` und `removeTags` ändern einzelne Tags, `tags` ersetzt alle; `properties` nimmt Werte nach dem Namen der Eigenschaft, `null` leert eine. Ein neuer Tag-Name legt den Tag an, wenn du Tags anlegen darfst. Eigenschaften werden nie angelegt: Bei einem unbekannten Namen oder einem unpassenden Wert ändert sich nichts, und der Assistent erfährt, welche Eigenschaften und Optionen es gibt.

`read_page` zeigt Tags und Eigenschaften als Frontmatter am Anfang des Textes. `create_page` und `update_page` (beim Ersetzen des ganzen Textes) übernehmen solches Frontmatter als Tags, Eigenschaften und Aliasse; was darin nicht steht, bleibt unverändert. Was sich nicht setzen lässt, bleibt als YAML-Block am Anfang des Textes stehen, und die Antwort nennt es.

## Tags aufräumen {since=0.17.1}

`list_tags` listet die [Tags](/page-tags), die du siehst: nach Namen, bis zu 500 pro Aufruf, mit Geltungsbereich und der Zahl der Seiten und Einträge, die sie tragen. Bei Tags, die du verwaltest, zählt jede Verwendung, auch im Papierkorb und wo du nicht lesen darfst; `elsewhere` zählt Texte, Filter, Automationen, gespeicherte Suchen, Dashboards, Workflows und Vorlagen, die den Tag nur nennen. `unused: true` listet nur Tags, die nichts benutzt.

`manage_tags` ändert bis zu 200 Tags pro Aufruf: `merge` setzt einen Tag an die Stelle mehrerer, `delete` löscht sie, `scope` lässt sie in einem Bereich oder im ganzen Arbeitsbereich gelten. Dafür braucht es ein Schreib-Token und dieselben Rechte wie unter **Einstellungen → Tags & Eigenschaften**. Nichts davon lässt sich rückgängig machen, deshalb soll der Assistent dir die Liste vorher zeigen. Benutzte Tags löscht nur `deleteUsed`; die Antwort enthält ein Ergebnis für jeden Tag.

Zum Beispiel: „Liste meine unbenutzten Tags auf. Schlag dann vor, welche der übrigen zusammengehören, und führe sie zusammen, sobald ich zugestimmt habe.“

## Datenbank-Eigenschaften {since=0.13.2}

Mit `properties` bekommt eine neue Datenbank aus `create_page` genau diese [Eigenschaften](/database-properties) nach ihrer Titel-Eigenschaft „Name“ statt der Aufgabenliste (Status, Priorität …) – jede mit `name`, `type` und den Einstellungen ihres Typs (Optionen, Zahlenformat, verknüpfte Datenbank, Formel …; das Werkzeug nennt alle). Wird eine abgelehnt, entsteht keine Datenbank.

`add_property` fügt eine Eigenschaft hinzu (`position: 1`: direkt nach dem Titel). `update_property` benennt um, verschiebt und ändert Typ und Einstellungen; `renameOptions` nimmt die Einträge mit. Bei einem neuen Typ bleiben die gespeicherten Werte, wie sie sind – wie in Flowplan. `read_page` und `query_database` nennen die Eigenschaften mit ID und Typ.

`delete_property` wirkt wie **Löschen** in **Eigenschaft bearbeiten**: **Die Werte in dieser Spalte verschwinden aus allen Einträgen.** Den Stand davor hält Flowplan als [Version](/import-export-versions#versionsverlauf) zum Wiederherstellen fest. Nötig sind Schreibrechte; Lese-Tokens, gesperrte Datenbanken und [verschlüsselte Bereiche](/encrypted-spaces) werden abgelehnt.

## Datenbank-Ansichten {since=0.13.3}

`set_view` legt eine [Ansicht](/views) an, ändert eine (`view`: ID oder Name) oder löscht sie (`delete: true`): Name, Darstellung, `groupBy`, `subGroupBy`, Datumseigenschaften, `filters` oder verschachtelte `filterGroup`, `sorts`, sichtbare `properties` und Einstellungen der Darstellung. Fehlermeldungen nennen die gültigen Eigenschaften, Operatoren und Darstellungen; `read_page` und `query_database` listen die Ansichten. Bedingungen auf Eigenschaften, die du nicht lesen darfst, bleiben verborgen und unverändert. Datumsvergleiche nehmen auch bewegliche Werte: `@today`, `@yesterday`, `@tomorrow`, `@today-7`, `@today+30`, `@week_start`, `@week_end`, `@month_start`, `@month_end`, `@year_start`, `@year_end`. {since=0.17.1}

## Bereiche {since=0.13.3}

`create_space` legt einen [Bereich](/pages-and-spaces#bereiche-verwalten) mit Name, Symbol, `library` und `private` an, mit `parentId` einen [Unterbereich](/subspaces); dafür braucht es Bearbeitungsrechte im Arbeitsbereich (keine Gäste). `update_space` ändert Name, Symbol und Bibliothek für die Verwalter des Bereichs. [Verschlüsselte Bereiche](/encrypted-spaces) bleiben in Flowplan.

`duplicate_space` wirkt wie **Bereich duplizieren** in den Einstellungen des Bereichs und eignet sich, um neue Bereiche aus einer Vorlage anzulegen: Alle Seiten, Datenbanken, Einträge und Anhänge werden kopiert, dazu die [Unterbereiche](/subspaces) mit ihren Seiten, soweit du sie siehst. Ein Unterbereich lässt sich selbst duplizieren; seine Kopie landet im selben übergeordneten Bereich. Ohne `name` heißt die Kopie wie das Original mit „(Kopie)“, ohne `private: false` ist sie zunächst nur für dich sichtbar – wie im Dialog. Kommentare, Verlauf, Freigaben und Papierkorb werden nicht übernommen. Nötig ist das Recht, den Bereich zu verwalten. {since=0.16.0}

## Aktivität eines Datensatzes {since=0.14.3}

`record_activity` nennt, wer welche Eigenschaft eines Datensatzes wann geändert hat (alt → neu), dazu Anlegen, Duplizieren, Verschieben, Import, Löschen und Wiederherstellen – das Neueste zuerst und nur Eigenschaften, die du lesen darfst. `automation` nennt die Regel oder den Workflow, der etwas geändert hat. Für Älteres gibt der Assistent `next` aus der Antwort als `before` mit.

## Chat {since=0.14.0}

Der [Chat](/chat) steht Mitgliedern des Arbeitsbereichs offen, nicht Gästen, und muss dort eingeschaltet sein. `list_chat_channels` listet die Kanäle und Direktnachrichten, die du lesen darfst, mit der Zahl der ungelesenen. `read_chat` liefert die neuesten Nachrichten (ältere mit `before`), `read_chat_thread` eine Nachricht mit allen Antworten und `search_chat` die Treffer für alle genannten Wörter.

`post_chat_message` schreibt mit einem Schreib-Token eine Nachricht in deinem Namen, mit `threadId` als Antwort im Thread. Es gelten die [Kanaleinstellungen](/chat#kanaleinstellungen) wie im Browser. Nachrichten aus [verschlüsselten Bereichen](/encrypted-spaces) gibt MCP nie heraus, und dort lässt sich auch nichts schreiben.

## Dateien hochladen {since=0.13.3}

`upload_file` legt ein Bild oder eine Datei bei einer Seite ab – als Base64 in `content` mit `name` oder von einer öffentlichen https-Adresse in `url` (keine internen Adressen). Zurück kommen `/api/files/<ID>` und ein `markdown` für `update_page` oder `append_to_page`: ein Bild, bei PDF, Video, Audio, Tabellen und Office-Dateien ein [`::file`-Block](/mcp-blocks) mit Vorschau, sonst ein Link; mit `asFilePage` wird die Datei eine eigene Seite. Es gelten die Regeln der Oberfläche: Schreibrechte, deine Upload-Größe, dein Speicher und das Kontingent des Arbeitsbereichs; SVG und HTML werden Downloads. Eine Anfrage darf 2 MB haben, Base64 nimmt also etwa 1,4 MB – größere Dateien über `url`.

`rename_file` benennt eine hochgeladene Datei um (`fileId`, die ID in `/api/files/<ID>`, und der neue `name`); die Endung bleibt, wie beim [Umbenennen in Flowplan](/media-library#dateien-umbenennen). {since=0.15.0}

Für **Dateien von deinem Rechner** gibt es `create_upload_link` (`pageId`, `name`): Der Assistent bekommt einen Link und schickt die Datei selbst dorthin, etwa mit `curl -T foto.jpg "<uploadUrl>"`. So geht sie direkt zu Flowplan, nicht durch das KI-Modell und nicht über eine öffentliche Adresse, und auch große Dateien klappen. Der Link nimmt genau eine Datei an und gilt 10 Minuten; mit dem API-Token endet auch er. Die Antwort ist dieselbe wie bei `upload_file`. Das können Assistenten, die Befehle ausführen (Claude Code, Codex, Cursor), nicht der reine Chat im Browser. {since=0.17.0}

`upload_file_version` ersetzt den Inhalt einer Datei durch eine [neue Version](/media-library#versionen-einer-datei) (`fileId` und `content` oder `url`); die Adresse bleibt. `list_file_versions` listet die Versionen, `restore_file_version` stellt eine wieder her. Alle drei brauchen Schreibrecht auf der Seite der Datei. {since=0.17.0}

`create_collect_link` erstellt einen [Link zum Sammeln von Dateien](/folders#dateien-sammeln) für einen Ordner, `list_collect_links` listet sie mit Stand und Zahl der Dateien, `update_collect_link` ändert, pausiert oder erneuert einen, `delete_collect_link` löscht ihn. Alle brauchen das Recht, den Ordner öffentlich zu teilen; ein Passwort setzt du nur in Flowplan. {since=0.17.0}

`list_folder` listet die Dateien eines [Ordners](/folders) und die Seiten darunter, sortiert, gefiltert und in Teilen. `create_page` mit `kind: "folder"` legt einen Ordner an, `create_folders` viele mit ihren Unterordnern auf einmal, `upload_file` lädt hinein. `move_files` verschiebt Dateien zwischen Ordnern desselben Arbeitsbereichs – alle oder keine, mit Schreibrechten in beiden –, `copy_files` kopiert lesbare Dateien in einen Ordner. {since=0.17.0}

## Dateien lesen {since=0.17.1}

`read_file` gibt einem Assistenten den Inhalt einer Datei, etwa von Flipchart-Fotos, eingescannten Dokumenten oder Folien, die jemand auf eine Seite gelegt hat. Er nennt dafür die `fileId` aus `/api/files/<ID>`, aus einem [`::file`-Block](/mcp-blocks) oder aus `list_folder`.

| Datei | Was der Assistent bekommt |
| --- | --- |
| Bilder | Das Bild, auf `width` verkleinert (Standard 1400 Pixel) und ohne Aufnahmeort und Kameradaten |
| PDF | Den Text Seite für Seite; `page` und `pages` wählen die Seiten |
| PDF mit `as: "picture"` | Bis zu vier Seiten je Aufruf als Bild, für Scans, Formulare und Pläne |
| Word, Excel, PowerPoint, OpenDocument, Numbers, Pages | Den Text |
| Text, Markdown, CSV, JSON und Ähnliches | Den Inhalt |

Lange Texte kommen in Teilen. Bei Scans und Bildern liefert `as: "text"` den Text, den die Texterkennung für die Suche gefunden hat. Video und Audio liest das Werkzeug nicht.

Lesen lässt sich nur, was du in Flowplan öffnen darfst, und nichts aus [verschlüsselten Bereichen](/encrypted-spaces). Der Inhalt geht an den Assistenten und damit an dessen Anbieter, wie der Text einer Seite.

## Workflows

Für [Workflows](/workflows) gibt es `list_workflows`, `get_workflow`, `get_workflow_catalog`, `list_workflow_runs`, `get_workflow_run` (lesen) und mit einem Schreib-Token `save_workflow_draft` (Graph-JSON in den Entwurf, auch als neue Workflow-Seite – mit Prüfergebnis), `test_workflow` (immer ein Probelauf {since=0.10.0}) und `run_workflow` (nur Workflows mit manuellem Auslöser). **Aktivieren und Freigaben entscheiden gibt es über MCP nicht** – das sind Entscheidungen einer Person über Rechte. Ein Assistent baut also Entwürfe, du prüfst und aktivierst sie in Flowplan.

`test_workflow` läuft über MCP nur als **Probelauf ohne Verbindung nach außen**: keine E-Mail, keine Chat-Nachricht und keine HTTP-Anfrage – auch keine, die im Knoten für Probeläufe freigegeben ist. Einen echten Testlauf startest du selbst in Flowplan. So kann ein Assistent, den gelesener Text in die Irre geführt hat, keine Daten hinausschicken, indem er einen selbst geschriebenen Entwurf testet. {since=0.10.0}

## Funktionen {since=0.13.0}

`list_features` nennt jeden Baustein des [Funktionsassistenten](/feature-assistant) mit seiner Gruppe und ob er für dich an ist. Ist einer aus, sagt `offAt`, wo: `instance` (von der Administration für alle ausgeschaltet), `workspace` (von den Eigentümern des Arbeitsbereichs, nur mit `workspaceId`) oder `person` (von dir oder der Voreinstellung der Instanz ausgeblendet); `mayChange` sagt, ob `set_my_features` ihn für dich ändern kann.

`set_my_features` blendet für dich aus (`hide`) oder ein (`show`) – mit denselben Regeln wie unter **Einstellungen → Funktionen**: Ausblenden nimmt mit, was den Baustein braucht, Einblenden bringt mit, was er braucht. Was für die Instanz oder den Arbeitsbereich ausgeschaltet ist, lässt sich nicht einblenden – das wird abgelehnt. Hast du von einem ausgeblendeten Baustein schon etwas, nennt die Antwort es unter `warnings`; es bleibt erhalten. `useDefault` kehrt zur Voreinstellung der Instanz zurück.

`propose_instance_features` ändert nichts an der Instanz – auch nicht mit dem Token einer Admin-Person. Es liefert einen [Einrichtungslink](/feature-assistant#als-link-weitergeben), eine kurze Zusammenfassung und dieselbe Einstellungsdatei: eine Admin-Person öffnet den Link angemeldet im Browser, prüft den Vorschlag und übernimmt ihn dort. Deshalb steht das Werkzeug auch Lese-Tokens zur Verfügung.

## Flowlets {since=0.16.0}

`list_flowlet_actions` listet die Aktionen, die die [Flowlets](/flowlets) eines Arbeitsbereichs mitbringen, mit ihren Eingaben und Eigenschaften. `run_flowlet_action` führt eine davon aus: Sie erstellt oder ändert genau einen Datensatz der Datenbank, die der Aufruf nennt – mit einem Schreib-Token, deinen Rechten und nur, wenn die Berechtigungen des Flowlets freigegeben sind. Mehr unter [Flowlets entwickeln](/flowlet-development#fuer-ki-assistenten).
