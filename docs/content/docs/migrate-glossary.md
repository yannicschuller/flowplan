---
keywords: Begriffe, Glossar, Umzug, Notion, AFFiNE, Anytype, Obsidian, Evernote, Confluence, Google Docs, Word, BookStack, Entsprechung
---

# Begriffe beim Umzug

Was du aus Notion, AFFiNE, Anytype, Obsidian, Evernote, Confluence, Google Docs oder BookStack kennst – und wie es in Flowplan heißt.

Dieselbe Übersicht zeigt die [Einführung](/settings#die-einfuehrung) im Schritt **So heißt das hier**, nachdem du unter **Woher kommst du?** ein Werkzeug gewählt hast, und jederzeit **Einstellungen → Über Flowplan → Begriffe für Umsteiger** {since=0.16.0}. **Gleich** heißt: dieselbe Idee unter diesem Namen; **ähnlich**: nah dran, mit dem Unterschied im Hinweis; **keine Entsprechung**: Flowplan hat nichts Vergleichbares – der Hinweis sagt, was du stattdessen nimmst. Wie du die Inhalte herüberholst, steht unter [Umzug zu Flowplan](/migrate).

## Was überall gleich bleibt {since=0.9.7}

- „/“ in einer leeren Zeile öffnet alle Blöcke – wie gewohnt.
- „@“ erwähnt Seiten, Einträge, Personen und Daten; „[[“ verlinkt eine Seite.
- Markdown-Kürzel wie #, - und [] funktionieren beim Tippen; „>“ macht einen aufklappbaren Block (oder ein Zitat, einstellbar).

## Notion {since=0.9.7}

So ziehst du um: [Notion](/migrate#von-notion).

| In Notion | Flowplan | Passt | Hinweis |
| --- | --- | --- | --- |
| Workspace | Arbeitsbereich | gleich |  |
| Teamspace | Bereich | gleich | Bereiche sind für ein Team oder privat. |
| Page | Seite | gleich | Seiten lassen sich beliebig tief verschachteln. |
| Database | Datenbank | gleich | Tabelle, Board, Kalender, Galerie, Liste, Zeitleiste, Formular, Diagramm und Feed als Ansichten. |
| Linked view of database | Verknüpfte Datenbank | gleich |  |
| Relation / Rollup | Relation / Rollup | gleich | Relationen zwischen Datenbanken desselben Imports werden verbunden. Rollups kommen aus dem Export nur als Werte (Text); über die Notion-API werden sie zu Rollups, wo Flowplan die Berechnung kennt. |
| Formula | Formel | gleich | Der Export bringt nur die Ergebnisse (als Text); die Formel legst du neu an. Über die Notion-API werden Formeln übernommen, die Flowplan lesen kann. |
| Synced block | Synchronisierter Block | gleich |  |
| Toggle / toggle heading | Aufklappbarer Block | gleich |  |
| Callout | Callout | gleich |  |
| Database templates | Vorlagen | gleich | Einen Eintrag als Vorlage speichern, mit Platzhaltern wie `{{Heute}}`. |
| Database automations | Automationen | gleich |  |
| Buttons | Workflow-Knopf | ähnlich | Ein Knopf im Dokument startet einen Workflow. |
| Sub-items | Unteraufgaben | gleich |  |
| Inbox / Updates | Posteingang | gleich |  |
| Page history | Versionen | gleich |  |
| Publish / Sites | Im Web veröffentlichen | ähnlich | Seiten mit ihren Unterseiten oder ganze Bereiche veröffentlichen, mit Seitenleiste, Suche und eigener Domain. |
| Notion Calendar / Mail | – | keine Entsprechung | Keine eigenen Apps dafür – Datenbanken haben eine Kalenderansicht und lassen sich als Kalender abonnieren. |

## AFFiNE {since=0.9.7}

So ziehst du um: [AFFiNE](/migrate-affine).

| In AFFiNE | Flowplan | Passt | Hinweis |
| --- | --- | --- | --- |
| Workspace | Arbeitsbereich | gleich |  |
| Doc / Page mode | Seite | gleich |  |
| Edgeless mode | Whiteboard | ähnlich | In Flowplan ist ein Whiteboard eine eigene Seite, kein zweiter Modus desselben Dokuments; der Import macht daraus Whiteboards. |
| Frame (Edgeless) | Rahmen | gleich | Auch für Präsentationen. |
| Collections | Sammlungen | ähnlich | Sammlungen sind gespeicherte Suchen in der Seitenleiste; der Import legt AFFiNE-Sammlungen als Seiten mit Links an. |
| Folders (Organize) | Unterseiten | ähnlich | Ordner werden zu Seiten, unter denen ihre Dokumente liegen. |
| Journals | Journal | gleich |  |
| Database block | Datenbank | gleich |  |
| Doc properties | Eigenschaften | gleich |  |
| Tags | Tags | gleich |  |
| Linked doc | Seitenlink (@ oder [[) | gleich |  |
| Templates | Vorlagen | gleich |  |
| Favorites | Favoriten | gleich |  |
| Trash | Papierkorb | gleich |  |

## Anytype {since=0.14.2}

So ziehst du um: [Anytype](/migrate-affine#von-anytype).

| In Anytype | Flowplan | Passt | Hinweis |
| --- | --- | --- | --- |
| Space | Bereich | gleich |  |
| Object | Seite | ähnlich | Jedes Objekt wird eine Seite – oder ein Eintrag, wenn ein Set oder eine Sammlung es enthält. |
| Page / Note | Seite | gleich |  |
| Type | Datenbank | ähnlich | Objekte anderer Typen als Seite und Notiz (Aufgaben, Lesezeichen, Personen …) werden beim Import eine Datenbank je Typ. |
| Relations / Properties | Eigenschaften | gleich |  |
| Tag | Tags | gleich | Mit den Farben aus Anytype. |
| Set | Datenbank | ähnlich | Ein Set zeigt alle Objekte eines Typs; der Import macht daraus eine Datenbank mit diesen Objekten – neue kommen nicht von selbst hinzu. |
| Collection | Datenbank | ähnlich | Sammlungen werden Datenbanken mit ihren Objekten und Ansichten (Tabelle, Liste, Galerie, Board, Kalender). |
| Link / Mention | Seitenlink (@ oder [[) | gleich |  |
| Backlinks | Verlinkt von | gleich |  |
| Graph | Graph | gleich |  |
| Templates | Vorlagen | gleich |  |
| Favorites | Favoriten | gleich |  |
| Bin | Papierkorb | gleich |  |
| Local-first sync | – | keine Entsprechung | Flowplan speichert auf dem Server, den du oder dein Team betreibt, statt auf jedem Gerät; Export jederzeit möglich. |

## Obsidian {since=0.9.7}

So ziehst du um: [Obsidian](/migrate-notes#von-obsidian-und-anderen-markdown-ordnern).

| In Obsidian | Flowplan | Passt | Hinweis |
| --- | --- | --- | --- |
| Vault | Bereich | ähnlich | Ein Tresor wird ein Seitenbaum in einem Bereich; mehrere Tresore passen in einen Arbeitsbereich. |
| Note | Seite | gleich |  |
| Folder | Unterseiten | ähnlich | Ein Ordner wird eine Seite mit seinen Notizen als Unterseiten. |
| `[[Wikilinks]]` | Seitenlink ([[ oder @) | gleich | Links folgen Umbenennungen. |
| Backlinks | Verlinkt von | gleich |  |
| Graph view | Graph | gleich |  |
| Daily notes | Journal | gleich |  |
| Canvas | Whiteboard | ähnlich | Canvas-Dateien werden beim Import Whiteboards; Texte, Notizen als Karten, Bilder, Links, Gruppen und Verbindungen bleiben. |
| Callouts (`> [!note]`) | Callout | gleich |  |
| Properties (frontmatter) | Eigenschaften | gleich |  |
| `#tags` | Tags | gleich |  |
| Embeds (`![[…]]`) | Synchronisierter Block | ähnlich | Eingebettete Bilder und Dateien bleiben; eine Notiz in eine andere einbetten geht mit einem synchronisierten Block. |
| Community plugins | Erweiterungen | ähnlich | Obsidian-Plugins laufen nicht in Flowplan; Erweiterungen gibt es im Marketplace. |
| Local files | – | keine Entsprechung | Flowplan speichert auf dem Server, nicht als Markdown-Dateien; Export als Markdown jederzeit möglich, offline auf Wunsch. |

## Evernote {since=0.9.7}

So ziehst du um: [Evernote](/migrate-office#von-evernote).

| In Evernote | Flowplan | Passt | Hinweis |
| --- | --- | --- | --- |
| Notebook | Seite | ähnlich | Ein Notizbuch wird eine Seite mit seinen Notizen als Unterseiten. |
| Stack | Bereich | ähnlich | Gruppiere Notizbücher in einem Bereich oder unter einer Seite. |
| Note | Seite | gleich |  |
| Tags | Tags | gleich |  |
| Shortcuts | Favoriten | gleich |  |
| Tasks | Aufgabenliste | gleich | Aufgabenlisten in Seiten; was dir zugewiesen ist, sammelt „Meine Aufgaben“. |
| Reminders | Erinnerung | ähnlich | Erinnerungen hängen an Daten und Fälligkeiten. |
| Web Clipper | Web-Clipper | gleich |  |
| Spaces | Bereich | gleich |  |
| Search in images and PDFs | Suchen | gleich | Die Volltextsuche findet auch Text in PDFs und Bildern. |

## Confluence {since=0.9.7}

So ziehst du um: [Confluence](/migrate-office#von-confluence).

| In Confluence | Flowplan | Passt | Hinweis |
| --- | --- | --- | --- |
| Space | Bereich | gleich |  |
| Page / page tree | Seite | gleich |  |
| Blog post | – | keine Entsprechung | Keine eigene Blog-Art – nimm eine Datenbank mit Datum und Feed-Ansicht. |
| Info / note / warning panel | Callout | gleich |  |
| Expand macro | Aufklappbarer Block | gleich |  |
| Macros | Blöcke (/) | ähnlich | Info-, Code- und Aufklapp-Makros werden zu Blöcken, ebenso die Makros einer Wissensdatenbank (unten); was andere Makros zeigen, kommt als normaler Inhalt oder fehlt. |
| Table of contents macro {since=0.13.0} | Block Inhaltsverzeichnis | gleich | Listet die Überschriften der Seite, live. |
| Children display macro {since=0.13.0} | Block Unterseiten | gleich | Tiefe 1–3, nach Seitenbaum, Titel oder Änderung sortiert; mit deinen Rechten. |
| Recently updated macro {since=0.13.0} | Block Zuletzt geändert | gleich | Im Bereich oder im ganzen Arbeitsbereich, mit Bearbeiter und Zeit. |
| Status macro {since=0.13.0} | Status-Badge | gleich | Text in einer der Optionsfarben, mitten im Text. |
| Excerpt / excerpt include {since=0.13.0} | Synchronisierter Block | gleich | Der Auszug ist das Original, Einbindungen zeigen ihn; fehlt die Quelle im Import, bleibt ein Hinweis. |
| Page properties {since=0.13.0} | Seiteneigenschaften | gleich | Die Schlüssel-Wert-Tabelle wird zu Eigenschaften der Seite. |
| Page properties report {since=0.13.0} | Block Unterseiten mit Tag-Filter | ähnlich | Listet die Seiten mit dem Label des Berichts, ohne seine Spalten. |
| Labels | Tags | gleich |  |
| Page restrictions | Rechte (Teilen) | gleich |  |
| Page history | Versionen | gleich |  |
| Inline comments | Kommentare | gleich |  |
| Whiteboards | Whiteboard | gleich |  |
| Jira issue macro | – | keine Entsprechung | Kein Jira-Makro; Jira-Vorgänge lassen sich als CSV in eine Datenbank importieren. |

## Google Docs / Word {since=0.9.7}

So ziehst du um: [Google Docs / Word](/migrate-office#von-google-docs).

| In Google Docs / Word | Flowplan | Passt | Hinweis |
| --- | --- | --- | --- |
| Document | Seite | gleich |  |
| Folder (Drive) | Unterseiten | ähnlich | Ordner werden zu Seiten mit den Dokumenten darunter. |
| Suggesting / Track changes | Als Änderungsvorschlag einfügen | gleich |  |
| Comments | Kommentare | gleich |  |
| Version history | Versionen | gleich |  |
| Footnotes | Fußnote | gleich |  |
| Smart chips (@) | @-Erwähnungen | gleich |  |
| Page setup / print layout | Drucken / PDF | ähnlich | Seiten fließen am Bildschirm; Papierformat, Seitenzahlen und Seitenumbrüche gibt es beim Drucken. |
| Google Sheets / Excel | Datenbank | ähnlich | Eine Datenbank hat Eigenschaften je Spalte und Formeln je Eintrag, aber keine freien Zellformeln. |
| Google Forms | Formular | gleich |  |

## BookStack {since=0.10.0}

So ziehst du um: [BookStack](/migrate-office#von-bookstack).

| In BookStack | Flowplan | Passt | Hinweis |
| --- | --- | --- | --- |
| Shelf | Seite | ähnlich | Ein Regal wird eine Seite mit seinen Büchern als Unterseiten; ein Buch in mehreren Regalen kommt einmal unter das erste. |
| Book | Seite | ähnlich | Ein Buch wird eine Seite mit seiner Beschreibung als Text und Kapiteln und Seiten darunter. |
| Chapter | Unterseiten | ähnlich | Ein Kapitel wird eine Unterseite des Buchs mit seinen Seiten darunter. |
| Page | Seite | gleich | Seiten lassen sich beliebig tief verschachteln. |
| Tags (name: value) | Tags | ähnlich | Ein Tag mit Wert wird ein Tag „Name: Wert“. |
| Callouts | Callout | gleich |  |
| Attachments | Dateien | gleich | Dateien kommen als Anhang auf die Seite; Link-Anhänge bleiben Links. |
| Image gallery / Diagrams.net | Bilder | ähnlich | Bilder und gezeichnete Diagramme kommen als Bilder auf ihre Seite; ein Diagramm zeichnest du in Flowplan auf einem Whiteboard. |
| Revisions | Versionen | gleich | Frühere Fassungen aus BookStack werden nicht übernommen; Flowplan erstellt ab dem Import eigene Versionen. |
| Page templates | Vorlagen | ähnlich | Vorlagen aus BookStack kommen als normale Seiten; speichere eine Seite in Flowplan als Vorlage. |
| Roles & permissions | Rechte (Teilen) | ähnlich | Rechte werden nicht übernommen; du teilst Bereiche und Seiten in Flowplan neu. |
| Comments | Kommentare | gleich | Kommentare aus BookStack werden nicht übernommen. |
| Recycle bin | Papierkorb | gleich |  |
