---
keywords: MCP, Markdown, Direktiven, Textfarbe, Markierung, Hervorhebung, Erwähnung, Status, Linkkarte, Spalten, Einbettung, Inhaltsverzeichnis, synchronisierter Block, Abfrage-Block, verknüpfte Datenbank, Whiteboard, Mermaid, JSON Canvas, Obsidian-Canvas
---

# MCP: Blöcke und Whiteboards

Wie ein über [MCP](/mcp) verbundener KI-Assistent die eigenen Blöcke von Flowplan in Markdown schreibt und liest und wie er Whiteboards baut.

Normales Markdown deckt Überschriften, Listen, Aufgaben, Tabellen, Hinweisboxen, Aufklapper, Tabs, Code und Formeln ab. Für die Blöcke, die Flowplan zu mehr als einem einfachen Wiki machen – Erwähnungen, Status, Linkkarten, Spalten, eingebettete Seiten –, nutzt MCP eine kleine Erweiterung in der verbreiteten **Direktiven-Syntax** (die `remark-directive` und andere Markdown-Werkzeuge kennen). Rohes HTML bleibt weiterhin Text. {since=0.13.3}

## Blöcke schreiben und lesen {since=0.13.3}

`read_page` und `get_record` schreiben diese Blöcke als Direktiven, `create_page`, `append_to_page`, `update_page`, `create_record` und `update_record` lesen sie zurück. Ein Assistent, der eine Seite liest, einen Abschnitt ändert und ihn mit `update_page` und `section` zurückschreibt, behält also jeden Block – unterwegs wird nichts zu reinem Text.

### Im Text

| Direktive | Block |
| --- | --- |
| `:mention[Ana]{user=<Personen-ID>}` | Eine [Erwähnung](/links-and-mentions#seitenlinks-und-erwaehnungen) einer Person; sie wird benachrichtigt |
| `:mention[Roadmap]{page=<Seiten-ID>}` | Eine Seite als Chip – dasselbe wie ein Link `[Roadmap](…/#page=<ID>)` |
| `:mention[2026-12-05]{date=2026-12-05}` | Der Journaltag dieses Datums, wie **@heute** |
| `:date[2026-12-05]`, `:date[2026-12-05T14:00+01:00]{zone=Europe/Berlin}` | Ein [Datum](/links-and-mentions#datum-und-uhrzeit) als Baustein, mit Uhrzeit samt Zeitzone {since=0.14.0} |
| `:badge[Fertig]{color=green}` | Ein Status: `gray`, `blue`, `green`, `red`, `yellow`, `orange`, `purple`, `pink` oder `teal` |
| `:value[Offen]{database=<id> record=<id> property=<id>}` | Eine Eigenschaft eines Eintrags, live im Text. In der Klammer steht der Wert, den du siehst; geschrieben wird nur der Verweis {since=0.17.1} |
| `:spoiler[die Lösung]` | Spoilertext; Markdown darin funktioniert (`:spoiler[**fett**]`) |

### In einer eigenen Zeile

| Direktive | Block |
| --- | --- |
| `::linkcard[Titel]{url="https://…" description="…"}` | Eine Linkkarte (nur https) |
| `::embed[Seite]{page=<ID> heading="Abschnitt"}` | Eine [eingebettete Seite](/links-and-mentions#seiten-einbetten) oder ein Abschnitt daraus |
| `![[Seite#Abschnitt]]` | Dasselbe über den Titel, wie in Obsidian |
| `::file[Plan.pdf]{id=<Datei-ID>}` | Eine hochgeladene Datei, sichtbar in der Seite: PDF, Video, Audio, Tabelle, Office- und 3D-Datei. `display=compact` zeigt die kleine Karte, `width` (25, 50, 75) die Breite {since=0.17.1}, `display=pages` bei PDFs alle Seiten untereinander {since=0.18.0} |
| `::toc{depth=3}` | Inhaltsverzeichnis bis Überschriftenebene 1–4 |
| `::subpages{depth=1 sort=tree}` | Die Unterseiten-Liste (`depth` 1–3, `sort` `tree`, `title` oder `updated`) |
| `::recent{scope=space limit=10}` | Zuletzt geänderte Seiten (`scope` `space` oder `workspace`) |
| `::backlinks`, `::mentions` | [Verlinkt von und Nicht verlinkte Erwähnungen](/ask-ai#rueckverweise-filtern-und-ordnen) dieser Seite {since=0.18.0} |
| `::library{book=<Seiten-ID>}` | Ein Buch der Bibliothek zum Navigieren, mit `shelf=<Bereichs-ID>` ein Regal, ohne beides das Buch der Seite; `view=covers` zeigt Karten {since=0.18.0} |

Spalten sind ein Behälter: zwei bis vier `:::column`-Blöcke in `::::columns`, jeder mit einer Zeile aus seinen Doppelpunkten geschlossen. `width` ist der Anteil in Prozent (20–80):

```markdown
::::columns
:::column{width=40}
## Links
Text und Listen wie gewohnt.
:::
:::column
## Rechts
:::
::::
```

{since=0.18.0} Eine Spalte darf noch einmal Spalten enthalten, eine dritte Ebene nicht. Die äußeren Zeilen brauchen dann mehr Doppelpunkte als die inneren: außen `::::::columns` und `:::::column`, innen `::::columns` und `:::column`.

Attribute stehen als `name=wert`; Werte mit Leerzeichen in doppelten Anführungszeichen. Ein Label in eckigen Klammern ist Markdown-Text (`\]` für eine Klammer). Nur die Namen oben sind Direktiven – anderer Text wie `10:30` oder `:smile:` bleibt, wie er ist, und `\::toc` schreibt `::toc` als Text.

### Rechte und Sicherheit

- **Erwähnungen** nur von aktiven Mitgliedern des Arbeitsbereichs, die die Seite öffnen dürfen – Gäste erwähnen niemanden außer sich selbst, wie im Editor. Das Label ist der Name der Person; ein mit der Seite gelesenes Label bleibt, wie es war.
- **Seiten** werden nur erwähnt und eingebettet, wenn du sie lesen darfst, im selben Arbeitsbereich. Eine Einbettung zeigt ihren Inhalt jedem Leser mit seinen eigenen Rechten.
- **Dateien** zeigst du nur, wenn du sie lesen darfst. Andere eingebettete Inhalte wie YouTube (`::embed{url=…}`) bleiben beim Zurückschreiben erhalten, neue fügst du im Editor ein. {since=0.17.1}
- **Journaltage**: Der heutige Eintrag wird angelegt, falls er fehlt (wie bei **@heute**); andere Tage müssen existieren.
- **Linkkarten** behalten ihr Bild nur, wenn die Seite diese Karte schon damit hatte: Ein Assistent kann keine fremden Bilder hinzufügen, die beim Öffnen der Seite laden (siehe [Keine fremden Bilder](/mcp#sicherheitshinweise)).
- Danach läuft alles durch dieselbe Bereinigung wie im Editor und wird wie eine Bearbeitung gespeichert: Versionen, Erwähnungen, Benachrichtigungen und Webhooks funktionieren wie gewohnt.

Der **Markdown-Download** behält seine lesbare Form (`@Name`, **\[Fertig\]**, `![[Seite#Abschnitt]]`); nur MCP nutzt die Direktiven.

## Textfarbe und Markierung {since=0.14.3}

`read_page` schreibt farbigen Text und farbige [Markierungen](/formatting) als Span in eckigen Klammern (wie Pandoc), und jedes Werkzeug, das Markdown nimmt, liest ihn zurück – so behält ein Lesen → Schreiben jede Farbe, auch auf Seiten [aus Notion importiert](/migrate#ueber-die-notion-api):

| Markdown | Formatierung |
| --- | --- |
| `[Text]{.color-red}` | Textfarbe der Palette: `gray`, `brown`, `orange`, `yellow`, `green`, `blue`, `purple`, `pink`, `red` |
| `[Text]{.highlight-gray}` | Markierungsfarbe der Palette (dieselben neun Namen) |
| `[Text]{color=#1a2b3c}`, `[Text]{highlight=#e2e1dd}` | Jede andere Farbe, als `#rrggbb` |
| `[Text]{.color-red .highlight-gray}` | Beides zugleich; Markdown darin geht (`[**fett** und [Link](…)]{.highlight-green}`) |
| `<mark>Text</mark>` | Markierung ohne Farbe (gelb) |

Nur diese Namen und `#rrggbb` ergeben eine Farbe: Alles andere in den geschweiften Klammern fällt weg, der Text bleibt ohne Farbe – kein CSS kommt durch. `<u>`, `<sup>` und `<sub>` behalten Unterstreichung, Hoch- und Tiefstellung; anderes HTML bleibt Text. Formatierung, die Markdown nicht tragen kann (etwa [Änderungsvorschläge](/collaboration#aenderungen-vorschlagen)), nennt `update_page` in `warning`, wenn ein Update sie entfernt. Der Markdown-Download schreibt keine Spans.

## Synchronisierte Blöcke, Abfrage-Blöcke und verknüpfte Datenbanken {since=0.14.3}

Ein Assistent kann diese drei Blöcke auch anlegen, nicht nur behalten. `read_page` schreibt jeden genau in der Form, die sich wieder schreiben lässt – lesen, ändern, zurückschreiben lässt sie, wie sie waren.

### Synchronisierte Blöcke

Ein neuer [synchronisierter Block](/documents#synchronisierte-bloecke) ist ein Behälter: sein Inhalt als Markdown zwischen `:::synced` und `:::`. Flowplan legt ihn wie im Editor an – als synchronisierte Seite unter der Seite, die ihn zuerst zeigt –, danach zeigt die Seite ihn als `::synced{id=<ID>}`:

```markdown
:::synced
**Supportzeiten:** Mo–Fr, 9–17 Uhr. Dringend: :mention[Ana]{user=<Personen-ID>}
:::
```

`::synced{id=<ID>}` zeigt einen bestehenden synchronisierten Block auf einer anderen Seite. Sein Inhalt ist eine eigene Seite: Lies und ändere ihn mit `read_page` und `update_page` über diese ID, die Änderung erscheint überall. Ein neuer synchronisierter Block kann keinen weiteren neuen enthalten.

### Abfrage-Blöcke

Ein [Abfrage-Block](/query-block) bekommt seine Einstellungen als Attribute, den Titel als Label. `mode=items` zeigt Seiten und Einträge einer Suche (`query="…"`, die [Suchsprache](/search-and-notifications#nach-tags-und-eigenschaften-filtern)) oder einer gespeicherten Sammlung (`collection=<ID>`), `mode=tasks` eine [Aufgaben-Abfrage](/query-block#aufgaben-abfrage):

```markdown
::query[Offene Angebote]{mode=items query="type:record #angebot" display=table columns="updated,prop:Status" sort=updated dir=desc group=tag limit=25}

::query[Meine Woche]{mode=tasks due=week assignee=me scope=space space=<Bereichs-ID> group=page}
```

| Attribut | Werte |
| --- | --- |
| `display` | `list`, `table`, `cards` |
| `columns` | durch Komma getrennt: `type`, `space`, `tags`, `updated`, `created`, `creator`, `prop:<Name>`; `none` für keine |
| `sort`, `dir` | Einträge: `updated`, `created`, `title`, `prop:<Name>`; Aufgaben: `due`, `page` – `asc` oder `desc` |
| `group` | Einträge: `none`, `tag`, `space`, `type`, `updated`, `created`, `prop:<Name>`; Aufgaben: `none`, `due`, `page`, `space`, `assignee` |
| `limit` | `10`, `25`, `50` je Seite |
| `status` | Aufgaben: `open`, `done`, `all` |
| `due` | Aufgaben: `any`, `overdue`, `today`, `week`, `dated`, `undated`, `range` mit `from=`/`to=` (JJJJ-MM-TT) |
| `assignee` | Aufgaben: `me`, `any`, `none` oder eine Personen-ID |
| `scope` | Aufgaben: `workspace`, `this` (diese Seite und ihre Unterseiten), `space` mit `space=<ID>`, `page` mit `page=<ID>` |
| `priority`, `sources`, `tag` | Aufgaben: `any`/`high`/`medium`/`low`; `all`/`documents`/`databases`; ein Tag-Name |

Die Werte werden mit denselben Regeln wie im Editor gegen das geprüft, was die Einstellungen des Blocks anbieten: Ein falscher wird mit den erlaubten Werten abgelehnt (`display=grid` → „erlaubt: list, table, cards“), ebenso eine Abfrage mit Syntaxfehler. Ein bloßes `::query` ist ein noch nicht eingerichteter Block. Unveränderte Einstellungen lässt das Lesen weg.

### Verknüpfte Datenbanken

`::database{source=<Datenbank-ID>}` bettet eine [verknüpfte Datenbank](/views#verknuepfte-datenbanken) mit einer Kopie der ersten Ansicht der Datenbank ein; `view=<Ansichts-ID>` nimmt eine andere (`read_page` der Datenbank nennt ihre Ansichten). `compact=true` und `width=full` sind die [Block-Optionen](/blocks#verknuepfte-datenbanken-kompakt-und-volle-breite).

`read_page` schreibt den Block mit seiner eigenen ID, etwa `::database[Aufgaben]{id=<Block-ID> source=<Datenbank-ID> compact=true}`. Behalte die `id`, und der Block behält seine Ansichten, Filter und Sortierungen; `compact` oder `width` zu ändern ändert nur diese. Jede `id` darf je Seite einmal vorkommen.

### Rechte

- **Synchronisierte Blöcke** über ihre ID nur, wenn du sie lesen darfst (nicht hinter einer Journal-PIN); ein neuer braucht Bearbeitungsrechte auf der Seite, wie jedes Schreiben.
- **Abfrage-Blöcke**: Sammlung, Bereich oder Seite müssen für dich sichtbar sein, die Person ein Mitglied des Arbeitsbereichs; Gäste fragen nur nach ihren eigenen Aufgaben. Die Ergebnisse werden immer für jeden Leser mit seinen eigenen Rechten berechnet.
- **Verknüpfte Datenbanken** nur von Datenbanken, die du lesen darfst, im selben Arbeitsbereich. Jeder Leser sieht die Einträge, die seine Rechte erlauben.
- Ein Block, den die Seite schon enthält, bleibt beim unveränderten Zurückschreiben wie gespeichert, auch wenn du seine Quelle nicht lesen kannst. Die älteren Platzhalter `::synced{keep=…}`, `::query{keep=…}` und `::database{keep=…}` behalten ihren Block weiterhin.
- Lese-Tokens, Gäste ohne Bearbeitungsrechte und Betrachter werden wie bei jeder anderen Änderung abgelehnt.

## Whiteboards {since=0.13.3}

`create_page` mit `kind: "whiteboard"` nimmt einen ersten Inhalt an:

- `mermaid`: ein Mermaid-Diagramm (Flussdiagramm, Sequenz-, Klassen-, ER-, Zustandsdiagramm, Mindmap) oder PlantUML – als bearbeitbare Formen und Verbinder angeordnet, wie **Diagramm einfügen** auf dem Board ([Diagramme](/whiteboard-diagrams)).
- `canvas`: ein JSON Canvas (eine Obsidian-`.canvas`-Datei, als Text oder Objekt) – Textknoten werden Haftnotizen, Links Linkkarten, Gruppen Rahmen, Kanten Verbinder und Dateien Karten der Seite mit diesem Titel, wie beim [Obsidian-Import](/import-export-versions).

Lässt sich das Diagramm oder der Canvas nicht lesen, entsteht keine Seite.

| Werkzeug | Was es tut | Token |
| --- | --- | --- |
| `read_whiteboard` | Die Elemente des Boards mit ID, Typ, Position, Größe, Text, Farben, Form, Verbindungen, Linkkarten, Seitenkarten und dem Rahmen, in dem jedes liegt | Lesen |
| `render_whiteboard` | Das Board, ein Rahmen oder ein Ausschnitt als PNG-Bild, damit der Assistent sein Ergebnis sieht {since=0.17.0} | Lesen |
| `add_whiteboard_items` | Fügt Haftnotizen, Text, Formen, Verbinder, Rahmen und Linkkarten hinzu – oder ein Mermaid-Diagramm oder einen Canvas neben den Inhalt | Schreiben |
| `update_whiteboard_items` | Ändert Text, Position, Größe, Farben, Form, Verbindungen und Pfeile von Elementen über ihre ID | Schreiben |
| `remove_whiteboard_items` | Entfernt Elemente über ihre ID, mit den daran hängenden Verbindern | Schreiben |

Jedes Element von `add_whiteboard_items` hat einen `type` (`sticky`, `text`, `shape`, `connector`, `frame`, `linkcard`) und optional `x`, `y`, `w`, `h` in Board-Pixeln, `text`, `color` (Name oder `#rrggbb`), `stroke`, `textColor`, `fontSize` und `shape` (`rectangle`, `ellipse`, `diamond` …). `from` und `to` eines Verbinders nennen eine Element-ID, den `ref` eines Elements desselben Aufrufs oder einen Punkt `{x, y}`; `arrow` ist `end`, `start`, `both` oder `none`. Elemente ohne Position kommen neben den vorhandenen Inhalt.

### Aussehen prüfen und nachbessern {since=0.17.0}

- **Ansehen:** `render_whiteboard` zeichnet das ganze Board, mit `frame` einen Rahmen, mit `region` (`x`, `y`, `w`, `h`) einen Ausschnitt; `width` begrenzt die Bildbreite (höchstens 2.400 Pixel). Texte können etwas anders umbrechen als auf dem Board, Emojis und Bilder aus dem Web fehlen.
- **Verbinder:** `from` und `to` nehmen auch `{id, side}`; `side` ist `top`, `right`, `bottom`, `left` oder `auto`.
- **Reihenfolge:** `order` mit `front` oder `back` legt ein Element nach vorne oder hinten. Rahmen liegen immer hinter allem anderen.
- **Sperren:** `locked` sperrt ein Element. Gesperrte Elemente ändert ein Assistent nur, wenn er sie ausdrücklich mit `locked: false` entsperrt.
- **Bilder:** Der Typ `image` zeigt mit `file` ein Bild, das `upload_file` gespeichert hat.

Jede Änderung wird wie eine Bearbeitung auf dem Board gespeichert: Offene Boards zeigen sie sofort, Versionen bleiben erhalten, Erwähnungen benachrichtigen, gesperrte Elemente bleiben, wie sie sind, und ein Board fasst höchstens 5.000 Elemente. Gesperrte Boards, Boards in [verschlüsselten Bereichen](/encrypted-spaces) und Lese-Tokens werden abgelehnt.
