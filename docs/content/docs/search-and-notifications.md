---
keywords: Suche, Schnellsuche, Cmd K, Filter, Sammlung, gespeicherte Suche, Befehle, Datenbank durchsuchen, Spalte
new: reihenfolge-pfad-und-zuletzt-angesehen 2026-11-13
---

# Schnellsuche und Sammlungen

Die Schnellsuche findet Inhalte bis in Dateianhänge hinein. Posteingang und Push-Nachrichten sagen dir, wenn jemand dich braucht.

**Mehr zum Thema:** [Posteingang und Benachrichtigungen](/notifications)

## Schnellsuche

++⌘ K++ (Windows/Linux ++Strg K++) oder das Suchfeld oben in der Seitenleiste. {since=0.16.0}

Durchsucht werden:

- Seitentitel und [Aliasse](/page-tags#aliasse) sowie Dokumenttexte,
- [Tags und Eigenschaftswerte](/page-tags#tags-und-eigenschaften) von Seiten,
- Datenbankeinträge und ihre Inhalte,
- Kommentare,
- Dateinamen,
- der Text von PDF-Anhängen (bis 50 MB, die ersten 100.000 Zeichen),
- gescannte PDFs und Bilder per Texterkennung (Deutsch und Englisch, auf Wunsch Französisch oder Chinesisch (Kurzzeichen) über `FLOWPLAN_OCR_LANGS`),
- Word-, Excel-, PowerPoint- und OpenDocument-Dateien, {since=0.12.4} Apple-Numbers-Dateien.

Eine Zeile unter dem Suchfeld grenzt die Treffer ein: **Nur Titel**, **Erstellt von** (eine Person), **In** (eine Seite samt allem darunter) und **+ Filter** für **Typ**, **Datum** (zuletzt bearbeitet) und **Bereich**. Ein Filter mit Wert steht als blauer Chip da, der Trichter oben rechts blendet die Zeile aus. <kbd>Esc</kbd> schließt erst eine offene Liste, dann die Suche. Eine Person, Seite oder ein Datum allein listet ohne Suchwörter die passenden Seiten. {since=0.15.1} [Journaltage](/journal#tage-in-listen-suche-graph-und-export) stehen hinter allen anderen Treffern; **Ohne Journaltage** (Reglersymbol unten rechts) lässt sie ganz weg und bleibt für die nächste Suche eingeschaltet. Dateitexte werden im Hintergrund erfasst und sind nach wenigen Sekunden auffindbar. Die Suche zeigt nur, was du lesen darfst. <kbd>Enter</kbd> öffnet den ersten Treffer.

**Nichts gefunden?** Verbirgt nur ein Filter die Treffer, sagt die Schnellsuche, wie viele es ohne ihn gibt; ein Klick darauf hebt Typ, Bereich und **Ohne Journaltage** auf. **Seite „…“ erstellen** legt eine Seite mit dem gesuchten Namen an und öffnet sie: im Bereich der geöffneten Seite, sonst im ersten Teambereich, in dem du schreiben darfst. {since=0.17.0}

**Auf dem Handy** füllt die Suche den Bildschirm, mit den zuletzt geöffneten Seiten, bevor du tippst. Bereich, Sortierung, Tag, **Ohne Journaltage**, **KI fragen** und **Als Sammlung speichern** stehen hinter dem Symbol **Suchoptionen** neben dem Suchfeld. {since=0.17.0}

Aliasse von Seiten und Einträgen zählen so viel wie der Titel. Passt die Suche nur zu einem Alias, zeigt der Treffer den echten Titel mit dem Alias in Grau, etwa „Chauffage · PAC“. Dasselbe gilt im Dialog der @-Erwähnung.

### Reihenfolge, Pfad und zuletzt angesehen

Ganz oben stehen Treffer, deren Titel genau deiner Suche entspricht, dann Titel, die mit ihr (oder einem Wort darin) beginnen, dann die übrigen Titeltreffer und zuletzt Treffer nur im Text. Innerhalb davon rücken Seiten und Einträge nach oben, die **du** oft und zuletzt geöffnet hast; etwas Gewicht haben auch Seiten, die du kürzlich bearbeitet hast, und deine Favoriten. Unter dem Titel eines Treffers steht in Grau sein Pfad (Bereich / … / übergeordnete Seite, bei Einträgen mit der Datenbank), wer ihn erstellt hat und wann er zuletzt bearbeitet wurde; die gesuchten Wörter sind blau. Über der Liste stehen **Suchergebnisse (N)** (50+ bei mehr) und die Sortierung: **Beste Treffer**, **Zuletzt bearbeitet** oder **Zuletzt erstellt**. Mit einer getippten Frage ist **KI fragen** die erste Zeile. {since=0.15.1}

Ohne Suchtext zeigt die Schnellsuche die Seiten und Einträge, die du zuletzt geöffnet hast (bis zu 20, neueste zuerst), nach Alter gruppiert: Heute, Gestern, Letzte 7 Tage, Früher.

Dafür merkt sich Flowplan pro Seite und Eintrag die Zeitpunkte deiner letzten zehn Besuche (minutengenau). Dieser Verlauf gehört nur dir: Er beeinflusst nur deine eigene Suche, andere sehen ihn nicht, auch Administratoren nicht in der Oberfläche. Besuche älter als 180 Tage werden gelöscht, höchstens 500 Seiten und Einträge pro Person bleiben gespeichert; beim Verlassen eines Arbeitsbereichs und beim Löschen deines Kontos verschwindet er. Zugriffe über API-Tokens zählen nicht.

### Nach Tags und Eigenschaften filtern

Diese Wörter wirken in der Suche als Filter:

| Eingabe | Findet |
| --- | --- |
| `#Kunde` | Seiten mit dem Tag „Kunde“ (Groß-/Kleinschreibung egal) und Datenbank-Einträge, die ihn in einer Mehrfachauswahl mit den Tags des Arbeitsbereichs tragen; Tags mit Leerzeichen als `#"Neue Idee"` |
| `-#Intern` | lässt Seiten und Einträge mit dem Tag weg |
| `Status:Offen` | Eigenschaft „Status“ mit dem Wert „Offen“ (Auswahl und Mehrfachauswahl: genau diese Option; Text, URL, E-Mail, Telefon: enthält) |
| `Budget:>1000`, `Budget:<=50`, `Budget:10..20` | Zahlen vergleichen |
| `Fällig:2026-12`, `Fällig:>2026-11-01`, `Fällig:2026-11-01..2026-11-30` | Datum: Tag, Monat oder Jahr; nach, zwischen (auch `<`, `>=`, `<=`) |
| `Abgerechnet:ja` / `Abgerechnet:nein` | Checkbox |
| `Verantwortlich:Emil`, `Verantwortlich:ich` | Person nach Namen; `ich` (auch `me`) bist du |
| `Status:*` / `Status:-` | Eigenschaft gesetzt / leer |

Namen mit Leerzeichen stehen in Anführungszeichen: `"Nächster Schritt":Angebot`. Mehrere Filter gelten zusammen; der übrige Text wird wie gewohnt gesucht. Nur Filter ohne Text listen alle passenden Seiten, die zuletzt geänderte zuerst. Einträge zählen dabei mit ihren eigenen Tags und denen ihrer Datenbank-Seite. Wörter, die keinen Tag und keine Eigenschaft nennen (etwa `#123`), bleiben normale Suchwörter.

Tags und Eigenschaften können [nur in einem Bereich gelten](/page-tags#geltungsbereich-arbeitsbereich-oder-bereich), und zwei Bereiche dürfen gleichnamige haben. `#Dringend` ist ein Name: Es findet die Seiten mit jedem Tag dieses Namens, den du sehen darfst – in jedem Bereich den dort geltenden. Das Feld **Tag …** neben **+ Filter** zeigt mit gewähltem Bereich nur dessen Tags und die des Arbeitsbereichs, für alle Bereiche alle mit dem Bereichsnamen als Hinweis. Die [Tag-Ansicht](/page-tags#tag-ansicht) zeigt dagegen genau einen Tag (gleichnamige anderer Bereiche auf Wunsch dazu).

Ein Tag mit `/` ist ein Pfad und zählt auch als die Tags darüber: `#Gesundheit` findet ebenso Seiten und Einträge mit `Gesundheit/Haut/Ekzem`, `-#Gesundheit` lässt sie weg – siehe [Verschachtelte Tags](/page-tags#verschachtelte-tags). {since=0.14.2}

Erkannte Filter erscheinen als Chips unter dem Suchfeld; ✕ nimmt einen wieder heraus. Das Feld **Tag …** neben **+ Filter** fügt einen Tag-Filter ein: Tipp ein paar Buchstaben, und die Liste zeigt nur noch die passenden Tags – Groß-/Kleinschreibung und Akzente egal, Tags, die so anfangen, zuerst. <kbd>↑</kbd> und <kbd>↓</kbd> wählen, <kbd>Enter</kbd> oder <kbd>Tab</kbd> übernehmen, <kbd>Esc</kbd> schließt die Liste. {since=0.10.0} Genauso schlägt das Suchfeld selbst Tags vor, sobald du `#` und einen Buchstaben tippst: <kbd>Enter</kbd> oder <kbd>Tab</kbd> ersetzen das Getippte durch den Tag, bei Namen mit Leerzeichen gleich in Anführungszeichen; ohne Vorschläge gehen die Pfeiltasten wie gewohnt durch die Treffer. Im Befehlsmodus (`>`) gibt es keine Vorschläge. {since=0.10.0} Sammlungen behalten die Filter. Tag-Namen und Werte sind außerdem gewöhnliche Suchwörter der Seite: „Kunde“ findet auch Seiten mit dem Tag „Kunde“.

### Verknüpfen: UND, ODER, NICHT

Bedingungen lassen sich frei kombinieren. Das geht in der Suche und in [Sammlungen](#sammlungen):

| Eingabe | Bedeutung |
| --- | --- |
| `#Kunde #Offen` | beide (UND; ein `AND` dazwischen ist erlaubt) |
| `#Offen OR #Wartet`, `#Offen \| #Wartet` | eines von beiden |
| `-#Intern`, `NOT #Intern`, `-entwurf` | ohne; `-` bzw. `NOT` geht vor jeder Bedingung und vor einer Klammer |
| `(#Offen OR #Wartet) -#Intern` | Klammern gruppieren |
| `created_by:Anna`, `creator:me` | erstellt von (Name oder `me` für dich) |
| `updated_by:Emil`, `editor:me` | zuletzt geändert von |
| `created:-7d`, `updated:this-week` | erstellt bzw. geändert in den letzten 7 Tagen, in dieser Woche |
| `created:2026-03`, `updated:>2026-01-01`, `created:2026-01-01..2026-01-31` | Jahr, Monat oder Tag; danach (`>`, `>=`), davor (`<`, `<=`), Zeitraum |
| `type:document`, `type:database\|whiteboard`, `type:record` | nur Dokumente, Datenbanken, Whiteboards oder Datenbank-Einträge (auch `notebook`, `journal`) |
| `in:"Team Marketing"` | nur in diesem Bereich |
| `title:Angebot` | nur der Titel enthält das Wort |

**Relative Zeiträume:** `-7d`, `-2w`, `-3m` und `-1y` meinen die letzten 7 Tage, 2 Wochen, 3 Monate oder ein Jahr, heute eingeschlossen. Dazu kommen `today`, `yesterday`, `this-week`, `last-week`, `this-month`, `last-month`, `this-year` und `last-year`. Wochen beginnen am Montag. „Heute“ ist der Tag in deiner Zeitzone. Diese Angaben gehen auch bei Datums-Eigenschaften: `Fällig:this-week`.

**Vorrang:** `NOT`/`-` bindet am stärksten, dann UND, dann ODER. `#A #B OR #C` heißt also `(#A #B) OR #C`. Im Zweifel setzt du Klammern. `OR`, `AND` und `NOT` gelten nur in Großbuchstaben. Kleingeschriebenes „or“ bleibt ein Suchwort.

**Wörter:** {since=0.16.1} Mehrere Wörter müssen alle vorkommen, egal in welcher Reihenfolge: `offen Rechnung` findet auch „Rechnung vom März, noch offen“. Stehen sie genau so hintereinander, kommt der Treffer weiter oben. In Anführungszeichen (`"Rechnung offen"`) suchst du nur den zusammenhängenden Ausdruck. Das gilt auch für Sammlungen, die API und MCP.

**Schlüsselwörter:** `created_by`, `creator`, `updated_by`, `editor`, `created`, `updated`, `type`, `in` und `title` sind englisch. Groß- und Kleinschreibung zählt nicht. Heißt eine Eigenschaft genauso, setzt du ihren Namen in Anführungszeichen: `"Type":Buch`. Bei Datenbank-Einträgen prüft `Eigenschaft:Wert` zuerst die gleichnamige Eigenschaft des Eintrags (z. B. `Priorität:Hoch`), sonst die der Datenbankseite.

Suchen mit den neuen Bedingungen listen die passenden Seiten und Einträge ohne Textausschnitt, zuletzt geänderte zuerst. Ende-zu-Ende-verschlüsselte Bereiche durchsucht der Server nicht.

### Befehle

Dieselbe Schnellsuche führt auch Befehle aus: Beginnt die Eingabe mit `>`, erscheinen nur Befehle, etwa `> neue datenbank`, `> aufgaben`, `> dunkel` oder `> fokus`; <kbd>Enter</kbd> führt den ersten aus. Passende Befehle erscheinen auch ohne `>` über den Suchtreffern. Mit geöffneter Seite gibt es zusätzlich Seitenbefehle: Favorit, Folgen, Kommentare, Export, Drucken/PDF, Versionsverlauf, Teilen und Fokusmodus.

### Sammlungen

Eine **Sammlung** ist eine gespeicherte Suche mit eigenem Platz in der Seitenleiste. Öffnest du sie, sucht Flowplan jedes Mal neu. Neue und geänderte Seiten und Einträge, die passen, erscheinen von selbst.

- **Anlegen:** In der Schnellsuche **Als Sammlung speichern** (Art und Bereich der Suche werden zu `type:` und `in:`) oder `> Neue Sammlung`. {since=0.17.0} Gibt es schon eine, auch in der Seitenleiste bei **Sammlungen** auf **+**; ohne Sammlung fehlt dieser Abschnitt.
- **Was soll drin sein?** Name und Emoji stehen oben in einer Zeile. Darunter wählst du die häufigsten Bedingungen per Klick: **Tag**, **Bereich**, **Typ**, **Zuletzt geändert** (heute, letzte 7 oder 30 Tage, diese Woche, diesen Monat, dieses Jahr) und **Erstellt von**. Jede wird ein Chip wie „Tag ist Projekt“ oder „Geändert in den letzten 7 Tagen“, ✕ nimmt ihn wieder heraus. Alle Chips müssen zutreffen. Ohne Bedingung würde die Sammlung alles zeigen, was du lesen darfst – deshalb speichert sie erst mit mindestens einer. Unten neben **Speichern** steht sofort, wie viele Seiten und Einträge passen. {since=0.14.0}
- **Erweitert:** Alles Weitere steht unter **Erweitert**. Eine Sammlung, die schon mehr braucht, als die Chips zeigen können, öffnet direkt dort, und ihre Abfrage bleibt unverändert. {since=0.14.0} Unter **Filter** stellst du die Abfrage zusammen. Gruppen verlangen **alle Bedingungen (UND)** oder **mindestens eine (ODER)**. Jede Bedingung und jede Gruppe lässt sich ausschließen (NICHT). Zur Wahl stehen Tag, Erstellt von, Zuletzt geändert von, Eigenschaft (je nach Typ: Auswahl, Mehrfachauswahl, Text, Zahl, Datum, Checkbox, Person), Erstellt am, Geändert am (relativ oder fest), Art, Bereich, Titel enthält und Text enthält. Unter **Text** steht dieselbe Abfrage in der Suchsprache. Beide Ansichten bleiben gleich: Was du im Text änderst, zeigen die Filter wieder an. Lässt sich ein Text nicht als Filter darstellen (etwa wegen einer fehlenden Klammer), bleibt der Editor bei Text und sagt das.
- **Ergebnisse:** Als **Liste** oder **Tabelle** mit Titel, Art, Bereich, Tags, Geändert und Erstellt von. Zuletzt geänderte stehen zuerst; ein Klick auf die Spaltenüberschrift sortiert die geladenen Treffer. Zuerst siehst du 500 Treffer. Passen mehr, steht am Ende „500 von N Treffern“ mit **Mehr laden** – jeder Klick hängt die nächsten 500 an, bis alle da sind. Ändert sich währenddessen etwas im Arbeitsbereich, bleiben alle geladenen Treffer stehen. {since=0.9.6}
- **Verwalten:** Im Menü **…** neben einer Sammlung findest du Bearbeiten (Name, Emoji, Filter, Teilen), Duplizieren, Nach oben/Nach unten und Löschen. Sammlungen lassen sich auch per Ziehen ordnen; die Reihenfolge gilt für dich. Nach dem Löschen bietet **Rückgängig** die Sammlung wieder an.
- **Teilen:** Neue Sammlungen sind privat. Mit **Mit dem Arbeitsbereich teilen** sehen alle Mitglieder sie unter **Geteilt**, Gäste nicht. Ändern und löschen dürfen sie nur du und die Eigentümer des Arbeitsbereichs. Teilen oder das Teilen beenden kannst nur du. Die anderen können **Als meine Sammlung duplizieren**.
- **Rechte:** Jede Person sieht in einer Sammlung nur, was sie selbst lesen darf. Das gilt auch für geteilte Sammlungen: keine privaten Bereiche, keine privaten Einträge anderer, keine verborgenen Eigenschaften, keine Journale hinter einer PIN, nichts aus dem Papierkorb. Ende-zu-Ende-verschlüsselte Bereiche bleiben außen vor; die Sammlung weist darauf hin.
- **Grenzen:** 100 Sammlungen je Person und Arbeitsbereich, 100 geteilte je Arbeitsbereich.

Gespeicherte Suchen aus früheren Versionen sind beim Update zu privaten Sammlungen geworden. Suchen nach Kommentaren oder Dateien behalten ihre Wörter, aber nicht die Art.

## In einer Datenbank suchen {since=0.15.0}

Das Suchfeld in der Werkzeugleiste einer Datenbank (auf dem Telefon **Suchen**) filtert die Ansicht beim Tippen, über alle Einträge – auch die, die beim Scrollen noch nicht geladen sind. Anzahl und Spaltenberechnungen zählen die Treffer.

- **Spalte wählen:** Vor dem Feld steht **Alle Spalten**; dort wählst du eine Spalte, etwa **Auftragsnummer**. Dann sucht Flowplan nur ihren Text (bei Personen und Relationen auch die Namen). Die Wahl bleibt für die nächste Suche.
- **Leeren:** <kbd>Esc</kbd> leert das Feld und lässt es offen, ein zweites <kbd>Esc</kbd> schließt es. Das ✕ leert es mit einem Klick.
- **Tastenkürzel:** ++⌘ F++ (Windows/Linux ++Strg F++) springt in einer geöffneten Datenbank ins Suchfeld; im Feld selbst sucht ++⌘ F++ wieder auf der Seite.
- **In Suche einbeziehen:** In den Einstellungen einer Eigenschaft lässt sich das ausschalten. Dann übergehen die Suche über alle Spalten und die Schnellsuche sie; als einzelne Spalte bleibt sie durchsuchbar.

Große Datenbanken durchsucht ein eigener Index der Zellen: Eine Suche in 65.000 Einträgen dauert auf dem Server Millisekunden statt Sekunden. Formeln, die nur den eigenen Eintrag lesen, stehen berechnet darin; Rollups, Fortschritt und Formeln mit `today()` oder `now()` berechnet die Suche jedes Mal neu – ist so eine Spalte für die Suche unwichtig, schalte **In Suche einbeziehen** aus. Ende-zu-Ende-verschlüsselte Datenbanken kommen nie in den Index.

## Alle Seiten durchblättern {since=0.15.1}

**Alle Seiten** (`/#browse`) listet jede Seite, die du lesen darfst, als Tabelle mit **Seitenname**, **Erstellt von** und **Geändert** – auch in Arbeitsbereichen mit zehntausenden Seiten, denn Flowplan lädt immer nur eine Ebene und davon 50 Einträge.

- **Alle:** Jeder Bereich ist eine Gruppe mit seinen obersten Seiten. **Mehr laden** holt die nächsten 50. Der Pfeil vor einer Seite klappt ihre Unterseiten auf; eine Datenbank zeigt zuerst die Einträge, unter denen Seiten liegen. Oben wählst du einen Bereich (`/#browse/all/<Bereich>`) und die Reihenfolge: **Wie in der Seitenleiste**, **Titel** oder **Zuletzt geändert**.
- **Zuletzt besucht** (`/#browse/recents`) und **Favoriten** (`/#browse/favorites`): deine zuletzt geöffneten Seiten und deine Favoriten, je bis zu 100.
- **Öffnen:** Ein Klick auf eine Zeile öffnet die Seite. Mit der Tastatur: ++↑++ und ++↓++ wechseln die Zeile, ++→++ klappt auf, ++←++ klappt zu oder springt zur übergeordneten Zeile, ++Enter++ öffnet.
- **Aus der Seitenleiste:** Favoriten, Zuletzt geöffnet und jeder Bereich listen so viele Einträge, wie ihr [**Anzeigen**](/pages-and-spaces#tabs-in-der-seitenleiste) sagt, ein Bereich seine obersten Seiten (Unterseiten klappen ganz auf). **Alle anzeigen** darunter öffnet diese Ansicht in diesem Tab oder Bereich. Die offene Seite, Favoriten-Einträge und **Heute**-Links von Journalen bleiben in der Liste, und der Filter zeigt jeden Treffer. Andere Listen klappen mit **N weitere** an Ort und Stelle auf. {since=0.15.1}

Seiten in Ende-zu-Ende-verschlüsselten Bereichen zeigen ihren Titel erst, wenn der Bereich entsperrt ist; bis dahin steht ein Schloss daneben. Die [Bibliothek](/library) ist eine eigene Ansicht und bleibt, wie sie ist.
