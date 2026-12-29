---
keywords: Tagebuch, Daily Note, Tagesnotiz, Tracker, Gewohnheiten, Rückblick
---

# Journal

Ein Journal ist eine Seite mit einer Unterseite pro Tag. Morgens liegt die heutige Seite bereit, offene Aufgaben von gestern stehen schon darauf.

![Die Seite eines Journals: oben „Heute“ mit dem Mittwoch, 4. November, und dem Anfang des Tages, darunter Serie, längste Serie, Einträge und Wörter, eine Heatmap des Jahres und die Tracker der letzten 30 Tage für Stimmung, Schlaf und Sport](/screenshots/journal.webp "Die Journalseite mit dem heutigen Tag, der Serie und den Trackern.")

## Journal anlegen

**Neue Seite → Journal**. Die Seite zeigt oben **Heute** und darunter die vergangenen Tage mit relativen Angaben wie „Gestern“. Die Tagesseiten heißen automatisch nach dem Datum, etwa „Samstag, 26. September 2026“.

## Wie ein Tag entsteht

- Beim ersten Öffnen eines neuen Tages legt Flowplan dessen Seite an. Der Tag beginnt um Mitternacht in deiner Zeitzone.
- **Offene Aufgaben** vom letzten Tag ziehen um – samt verschachtelter Unteraufgaben. Dazu zählen auch Aufgaben **in Arbeit** `[/]`, **verschobene** `[>]` und solche mit einem anderen Obsidian-Symbol wie `[?]`; erledigte und **abgebrochene** `[-]` bleiben auf ihrem Tag, ebenso leere Aufgaben ohne Text. Ein kleines ↻ an der Ecke des Kästchens zeigt, dass eine Aufgabe von einem früheren Tag übernommen wurde.
- Erledigte Aufgaben und der übrige Text bleiben auf ihrem Tag.
- **Leere Tage verschwinden**: Hat ein Tag außer übernommenen Aufgaben nichts Eigenes bekommen, wird er beim nächsten Tag wieder entfernt. Das Journal enthält so nur Tage, an denen etwas passiert ist.

{since=0.10.0} Schreibt ein Workflow in einen Tag (**An Journaltag anhängen**), entfernt er den Tag davor nie.

{since=0.12.3} Ein Tag, unter dem nur [An diesem Tag erledigt](#an-diesem-tag-erledigt) etwas zeigt, gilt als leer – außer **Tage mit erledigten Aufgaben behalten** (Journal einrichten → Tage, voreingestellt aus) behält ihn als Protokoll.

{since=0.10.0} Ein leerer Tag kommt in den [Papierkorb](/pages-and-spaces#papierkorb), ohne die weitergezogenen Aufgaben, und lässt sich dort wiederherstellen. Öffnest du sein Datum wieder oder schreibt ein Workflow hinein, kommt genau dieser Tag zurück; einen Tag, den du selbst gelöscht hast, lässt Flowplan im Papierkorb.

{since=0.12.0} Jeder neue Tag prüft auch die übrigen Tage der letzten Woche: Leere verschwinden ebenso, außer sie haben offene Aufgaben oder du hast sie selbst wiederhergestellt.

{since=0.12.5} Das prüft Flowplan auch einmal täglich, wenn niemand das Journal öffnet. Heute und gestern bleiben.

### Seite des Tages anlegen: automatisch oder beim ersten Schreiben

Unter **Journal einrichten → Tage** legst du fest, wann die heutige Seite entsteht:

- **Automatisch** (Standard): wie oben beschrieben, sobald der Tag beginnt und das Journal oder die App geöffnet wird.
- **Beim ersten Schreiben**: **Heute** zeigt zuerst einen **Entwurf** mit der Vorlage und den Aufgaben, die vom letzten Tag übernommen würden. Gespeichert ist noch nichts – oben steht „Entwurf – wird beim ersten Schreiben erstellt“. Erst der erste Tastendruck, eine abgehakte Aufgabe, ein Tracker-Wert, ein Ort oder eine Datei legt die Seite an. Bis dahin bleiben übernommene Aufgaben auf ihrem Tag, und der Entwurf erscheint weder in der Seitenleiste noch in Suche, Graph oder Export.

Der Entwurf ist auf allen Geräten derselbe: Beginnen zwei Geräte gleichzeitig zu schreiben, entsteht trotzdem genau eine Seite, und beide Texte landen darin. Hat sich inzwischen geändert, womit der Tag beginnt (etwa weil gestern auf einem anderen Gerät eine Aufgabe abgehakt wurde), öffnet Flowplan die gespeicherte Seite und sagt das.

Ohne Verbindung öffnet **Heute** auch dann, wenn der Entwurf nicht geladen werden konnte: Du schreibst in einen Eintrag auf diesem Gerät, und sein Text kommt in den Tag, sobald er angelegt ist (siehe [Was offline geht](/what-works-offline)). {since=0.10.0}

Jeder Tag merkt sich, aus welcher Fassung der Vorlage er entstanden ist. Ein Tag, auf dem nur diese Vorlage steht, gilt auch dann als leer, wenn die Vorlage später geändert wurde.

### Leere Tage entfernen

**Journal einrichten → Tage → Leere Tage suchen** listet alte Tage, an denen nichts geschrieben wurde: nur die Vorlage, keine eigenen offenen Aufgaben, keine Tracker-Werte oder Orte, keine Dateien, Kommentare, Unterseiten, Favoriten, Freigaben oder Links von anderen Seiten, Titel und Symbol unverändert (Groß- und Kleinschreibung oder Leerzeichen zählen nicht als Änderung). Heute bleibt immer. Du wählst ab, was bleiben soll, und verschiebst den Rest mit **… Tage in den Papierkorb** – von dort lassen sich Tage wiederherstellen.

## Tagesvorlage

**Journal einrichten** (Zahnrad auf der Journalseite) → **Vorlage**: Jeder neue Tag beginnt mit diesem Inhalt, etwa „Dankbar für“, „Fokus heute“ und „Rückblick am Abend“. Zur Wahl stehen fertige Vorlagen (Dankbarkeit & Fokus, 5-Minuten-Journal, Arbeitslog, Tagesrückblick); **Heutigen Tag als Vorlage speichern** {since=0.9.8} macht den Inhalt des aktuellen Tages zur Vorlage für jeden neuen Tag. Aufgaben aus der Vorlage kommen jeden Tag neu und werden nicht zusätzlich übernommen.

{{screenshot:journal-settings-desktop}}

**Aus Vorlage wählen …** {since=0.9.8} listet deine gespeicherten [Dokumentvorlagen](/templates#eigene-vorlagen), die im Bereich des Journals gelten: die dieses Bereichs, die des ganzen Arbeitsbereichs und deine privaten. Wählst du eine, wird ihr Inhalt in die Tagesvorlage kopiert. Spätere Änderungen an der gespeicherten Vorlage ändern das Journal nicht – erst, wenn du sie erneut wählst. **Entfernen** leert die Tagesvorlage; neue Tage beginnen dann leer.

**Übernommene Aufgaben** (ebenfalls unter **Vorlage**) legt fest, wo die offenen Aufgaben des Vortags in einem neuen Tag stehen: **Oben** (Voreinstellung, vor der Vorlage), **Nach der Vorlage** oder **Unter der Überschrift …** – zur Wahl stehen die Überschriften der Vorlage. Mit einer Überschrift kommt die Aufgabenliste direkt darunter, vor das, was die Vorlage dort vorsieht. Fehlt die Überschrift später in der Vorlage, stehen die Aufgaben nach der Vorlage.

**Offene Aufgaben** (direkt darunter): **Verschieben** (Voreinstellung) nimmt sie vom Vortag weg; **Kopieren** lässt sie dort zusätzlich stehen, als übernommen markiert – sie zählen dort nicht mehr als offen, abhaken lässt sich nur die Kopie im neuesten Tag. {since=0.11.5}

Das kopierte Original behält sein Kästchen (leer oder halb gefüllt) mit einem kleinen Pfeil ➔, beim Darüberfahren „Weitergeführt am …“; es bleibt dort geschlossen, auch wenn du seinen Status änderst. **Nicht mehr als weitergeführt markieren** im Status-Menü (Rechtsklick oder langes Drücken auf das Kästchen) macht es wieder zu einer gewöhnlichen Aufgabe. {since=0.11.6}

## Tracker, Ort und Termine

Über jedem Tag steht eine Leiste:

- **Tracker**: Stimmung (😞 bis 😄), Skalen von 1 bis 5, Zahlen mit Einheit (z. B. Schlaf in Stunden) oder Ja/Nein (z. B. Sport). Welche es gibt, legst du unter **Journal einrichten → Tracker** fest.
- **Ort**: frei eintragen; **Standort** speichert zusätzlich die Koordinaten des Geräts mit einem Link zur Karte.
- **Termine**: Einträge aller Datenbanken mit Datum, die du sehen darfst, samt Wiederholungen. Unter **Journal einrichten → Tagesleiste** lässt sich zusätzlich ein Kalender per iCal-Link einbinden (Google, Apple, Outlook, Nextcloud …).

Den iCal-Link fügst du auch über **Kalender verbinden** ein (Einstellungen → Kalender & Issues oder die Schnellsuche): Link einfügen, **Weiter einrichten**, unter **Wo** das Journal wählen. Seine Termine stehen auch in [Alle Kalender](/device-calendars#kalender-per-ical-link). {since=0.17.1}

**Termine aus** {since=0.13.0} (ebenda): ein Häkchen je Datenbank mit Datum, die du sehen darfst (samt Bereich), und für den iCal-Kalender. Voreingestellt ist alles an, auch neue Datenbanken. Bei mehreren Datumseigenschaften wählst du, welche zählt.

### An diesem Tag erledigt

Unter jedem Tag steht **An diesem Tag erledigt**: die Einträge aus Datenbanken, die an diesem Tag erledigt wurden, und die Aufgaben, die an diesem Tag in einem Dokument abgehakt wurden – auch die deiner Seite „Aufgaben“ aus **Meine Aufgaben** – jeweils mit Uhrzeit, Link und Name der Datenbank bzw. Seite. Aufgaben tragen ein kleines Aufgaben-Symbol. Die Liste wird bei jedem Öffnen neu berechnet und nicht in den Tag kopiert; hakst du einen Eintrag anderswo ab (auch in einem anderen Tab), steht er beim Zurückkommen darin.

- Ein Eintrag zählt an dem Tag, an dem er zuletzt erledigt wurde, und nur, solange er nach der Erledigt-Regel seiner Datenbank noch erledigt ist – wird er wieder geöffnet, verschwindet er aus der Liste. Der Tag richtet sich nach deiner Zeitzone.
- **Alle / Nur meine** oben in der Liste: **Nur meine** (Voreinstellung) zeigt die Einträge, die du selbst erledigt hast, und die, die dir über eine Personen-Eigenschaft zugewiesen sind – egal, wer sie abgehakt hat. Erledigt eine Automation einen Eintrag, zählt er für die Person, die die Automation eingerichtet hat. Die Wahl gilt für dich in diesem Journal, auf allen Geräten.
- Es erscheinen nur Einträge, die du sehen darfst – keine privaten Einträge anderer, nichts aus gesperrten Journalen oder verschlüsselten Bereichen. Ist an einem Tag nichts erledigt worden, fehlt die Liste; mehr als 100 Einträge kürzt sie mit „und … weitere“.
- Ausschalten lässt sie sich für das ganze Journal unter **Journal einrichten → Tagesleiste → An diesem Tag erledigt** (voreingestellt an). Dort lassen sich auch Ort und Termine abschalten.
- Eine Aufgabe zählt an dem Tag, an dem sie zuletzt abgehakt wurde, und nur, solange sie erledigt ist – wieder geöffnet oder **Abgebrochen** verschwindet sie. Aufgaben des Tages selbst stehen schon im Tag und erscheinen hier nicht. Bei **Nur meine** zählen die Aufgaben, die du abgehakt hast oder die dir gegeben sind.
- Änderst du den Text einer erledigten Aufgabe, bleibt sie in der Liste – mit dem neuen Text.

### Besprechungsnotizen

Neben jedem Termin steht **Besprechungsnotiz erstellen**. Flowplan legt eine Seite unter dem Journal an – mit Titel und Datum des Termins, den **Teilnehmenden**, einer **Agenda**, **Notizen** und **Aufgaben** – und öffnet sie. Danach steht neben dem Termin **Notiz öffnen**.

- **Teilnehmende**: aus dem verbundenen Google- oder Outlook-Kalender, aus dem iCal-Link und aus Personen-Eigenschaften des Eintrags. Wer mit seiner E-Mail-Adresse Mitglied des Arbeitsbereichs ist, wird erwähnt; andere stehen mit Name und Adresse da.
- **Aufgaben** mit @Person erscheinen bei dieser Person sofort unter **Meine Aufgaben**.
- Bei Einträgen aus einer Datenbank verlinkt die Notiz den Eintrag. Eine PIN-Sperre des Journals gilt auch für seine Besprechungsnotizen.
- Dieselbe Gliederung gibt es als Vorlage **Besprechungsnotiz** unter **Vorlagen → Meetings**.

## In der Seitenleiste

Auch nach Jahren mit Tausenden Tagen bleibt das Journal in der Seitenleiste kurz. Unter dem Journal stehen:

- **Heute** – auch wenn die Seite für heute noch nicht angelegt ist; ein Klick öffnet den Tag,
- die **letzten 7 Tage**,
- **Alle Tage …** mit der Zahl aller Tage: öffnet die Journalseite bei der Liste bzw. dem Kalender.

Andere Unterseiten des Journals (etwa Besprechungsnotizen oder Monatszusammenfassungen) stehen darunter wie gewohnt.

Unter **Journal einrichten → Tage** legst du für jedes Journal fest, welche **Tage in der Seitenleiste** stehen:

- **Keine**
- **Letzte 7 Tage** (Voreinstellung)
- **Nach Jahr und Monat gruppiert**: wie oben, ältere Tage zusätzlich in Ordnern nach Jahr und Monat, etwa „Oktober 2026 · 18“. Die Ordner gibt es nur in der Seitenleiste, es sind keine Seiten – man kann nichts hineinziehen.
- **Alle**: jeder Tag einzeln, wie früher.

Ist ein Tag geöffnet, zeigt die Seitenleiste ihn immer an – auch wenn er älter als 7 Tage ist; in der gruppierten Ansicht klappen sein Jahr und sein Monat auf. Tage lassen sich weiter ziehen, und die Pfeiltasten funktionieren auch in den Ordnern (→ öffnet, ← schließt oder springt zum Ordner darüber).

Darunter wählst du den **Titel des Tages** neuer Tage: **Lang** (Voreinstellung, „Donnerstag, 26. November 2026“), **Datum (ISO)**, „2026-11-26“, {since=0.12.0} **Kurz** („Do., 26. Nov. 2026“), ISO mit Wochentag („Do. 2026-11-26“) oder ein **eigenes Muster** wie `ddd DD.MM.YYYY` (YYYY, MMMM, MMM, MM, DD, dddd, ddd …). Vorhandene Tage behalten ihren Titel; die eines früheren Musters gelten als umbenannt. {since=0.12.1}

## Von Tag zu Tag

Über jeder Tagesseite steht eine Leiste:

- **← Vorheriger Tag** und **Nächster Tag →** springen zum vorigen bzw. nächsten Tag mit Eintrag – Lücken werden übersprungen.
- **Heute** öffnet den heutigen Tag.
- Der **Monat** (etwa „Oktober 2026“) öffnet einen kleinen Kalender: Tage mit Eintrag sind hervorgehoben und lassen sich öffnen. Mit den Pfeiltasten wanderst du um einen Tag oder eine Woche, mit <kbd>Bild ↑</kbd>/<kbd>Bild ↓</kbd> um einen Monat; <kbd>Esc</kbd> schließt ihn. {since=0.15.0} Er ist derselbe Kalender wie in allen [Datumsfeldern](/links-and-mentions#datum-im-kalender-waehlen): <kbd>Pos1</kbd>/<kbd>Ende</kbd> springen zum Anfang und Ende der Woche, mit <kbd>Umschalt</kbd> blättert <kbd>Bild ↑</kbd>/<kbd>Bild ↓</kbd> um ein Jahr.
- **Einen früheren Tag nachtragen:** Darfst du im Journal schreiben, ist im Kalender auch ein vergangener Tag ohne Eintrag wählbar (**Eintrag erstellen**). Flowplan legt die Seite für diesen Tag an und öffnet sie – mit der [Tagesvorlage](#tagesvorlage), aber ohne offene Aufgaben herüberzuholen. Heute geht wie gewohnt; Tage nach heute bleiben gesperrt, ebenso Tage, deren Seite im Papierkorb liegt, und ein Journal hinter seiner [PIN](#pin-sperre). {since=0.9.7}

Von überall geht es mit ++⌘ ⌥ Y++ (Windows/Linux: ++Strg Alt Y++) oder dem Befehl **Journal: Heute** in der Schnellsuche (++⌘ K++) zum heutigen Tag – des zuletzt benutzten Journals. Bei mehreren Journalen bietet die Schnellsuche einen Eintrag pro Journal an. Das Kürzel lässt sich ändern (siehe [Tastenkürzel](/keyboard-shortcuts#eigene-tastenkuerzel)).

Serie, Heatmap und Verlauf der Tracker auf der Journalseite und den Rückblick auf eine Woche oder einen Monat beschreibt [Überblick und Rückblick im Journal](/journal-review).

## PIN-Sperre

Unter **Journal einrichten → PIN-Sperre** schützt eine PIN aus 6 bis 8 Ziffern das Journal (früher gesetzte kürzere PINs gelten weiter): Tage, Suche, Vorschauen und Bilder bleiben verborgen, bis die PIN eingegeben ist. Nach 15 Minuten oder mit dem Schloss-Knopf sperrt es sich wieder. Nach fünf falschen Versuchen folgt eine Pause von fünf Minuten, nach zwanzig an einem Tag ist bis zum nächsten Tag Schluss – auch über einen Neustart des Servers hinweg. Gibt eine andere Person fünfmal eine falsche PIN ein, bekommt die Person, die das Journal angelegt hat, eine Benachrichtigung. Eine PIN setzen oder ändern dürfen nur die Person, die das Journal angelegt hat, und die Eigentümer des Arbeitsbereichs. Ändern oder Entfernen verlangt die bisherige PIN – eine falsche zählt wie beim Entsperren gegen dieselben Grenzen, und bei fünf falschen bekommt die Person, die das Journal angelegt hat, ebenso eine Benachrichtigung. Ist die PIN vergessen, können Eigentümer sie auf dem Sperrbildschirm mit **PIN vergessen?** entfernen. Das bestätigen sie noch einmal: mit Passwort, Code aus der Authenticator-App, Passkey oder einer höchstens zehn Minuten alten Anmeldung. Das Zurücksetzen steht im Aktivitätsprotokoll, und die Person, die das Journal angelegt hat, wird benachrichtigt. Die Sperre gilt auch für Unterseiten der Tage, für Datenbanken unter dem Journal (ihre Datensätze, Relationen, Kalender-Abos und CalDAV) sowie für Export, Inhaltsarchiv, Kommentare und das Duplizieren – dafür vorher entsperren. Sie schützt vor Blicken, ist aber keine Verschlüsselung: Wer Zugriff auf Sicherungen des Servers hat, sieht die Inhalte.

{since=0.16.0} Nach der letzten Ziffer öffnet es sich (ältere PINs: **Entsperren**). Wer die PIN gesetzt hat (bei älteren PINs: wer das Journal angelegt hat), entsperrt auch mit **Mit Passkey entsperren**, in der iPhone- und Android-App mit Face ID, Touch ID oder Fingerabdruck – wie bei [geschützten Seiten](/encrypted-spaces#entsperren). Alle anderen brauchen die PIN; ein Fehlschlag zählt nicht gegen ihre Grenzen.

Ein Journal mit PIN bleibt privat: Wer die PIN setzt, widerruft damit alle Links zum Teilen und Veröffentlichungen des Journals und der Seiten darunter, schaltet öffentliche Formulare seiner Datenbanken ab und nimmt das Journal aus Links und Veröffentlichungen übergeordneter Seiten heraus. Die Meldung nach dem Sperren sagt, wie viele das waren; das Sicherheitsprotokoll hält es fest. Neue Links, Veröffentlichungen und öffentliche Formulare lassen sich für ein Journal mit PIN nicht anlegen – auch nicht, wenn es gerade entsperrt ist. Wer eine übergeordnete Seite samt Unterseiten teilt oder veröffentlicht, teilt das Journal nicht mit. Formulare nur für Mitglieder bleiben.

## Wenn die heutige Seite gelöscht wurde

Liegt die heutige Seite im Papierkorb, sagt das Journal das und bietet **Neu erstellen** (eine frische Seite für heute; bei **Beim ersten Schreiben** ein neuer Entwurf) oder **Aus dem Papierkorb holen** an.

## Tage in Listen, Suche, Graph und Export

Ein Journal hat schnell Hunderte Tage. Damit sie andere Seiten nicht verdrängen:

- **Suche und @-Erwähnung**: Tage stehen hinter allen anderen Treffern. Der Filter **Ohne Journaltage** in der Schnellsuche lässt sie ganz weg (er bleibt für die nächste Suche eingeschaltet).
- **@heute**, **@gestern** und **@2026-10-27** (auch `@today`, `@yesterday`) setzen beim Schreiben einen Link auf diesen Tag des Journals – des Journals im Bereich der Seite, sonst des zuletzt beschriebenen. Für heute gilt dasselbe wie beim Öffnen: Die Seite wird angelegt oder, bei **Beim ersten Schreiben**, auf den Entwurf verlinkt. Tage ohne Eintrag lassen sich nicht verlinken.
- **Graph**: Unter **Journaltage** zeigt der Graph die Tage gar nicht, **je Monat ein Punkt** (Standard) oder **einzeln**.
- **Zählen**: Startseite, Bereichsverwaltung und die Einstellungen der Instanz zählen Tage getrennt, etwa „120 Seiten · 340 Journaltage“.
- **Export**: Im Markdown-ZIP, im geplanten Export und in Git liegen die Tage sortierbar im Ordner ihres Journals unter `2026/10/2026-10-27.md` – siehe [Import, Export und Versionen](/import-export-versions).

Journale hinter einer PIN, die du nicht eingegeben hast, tauchen in keinem davon auf – auch nicht in den Zahlen.

## Tipps

- Mit `/todo` oder `[]` + Leerzeichen entstehen Aufgaben, die mitwandern.
- Tagesseiten sind normale Dokumente: Überschriften, Tabellen, Bilder, Erwähnungen – alles geht.
- Journale lassen sich wie jede Seite teilen. Wer nur lesen darf, sieht die Tage, legt aber keine an.

## Workflows

Der Workflow-Auslöser **Neuer Journaltag** startet einen [Workflow](/workflows), wenn die Seite eines Tages angelegt wird – also beim ersten Öffnen oder Schreiben des Tages (oder automatisch, wenn das Journal Tage selbst anlegt), nicht um Mitternacht. Für feste Uhrzeiten gibt es den Auslöser **Zeitplan**. Journale mit PIN sind für Workflows gesperrt.

Mit dem Schritt **An Journaltag anhängen** schreibt ein Workflow in einen Tag: heute, gestern oder ein bestimmtes Datum, am Ende des Tages oder unter einer Überschrift. Fehlt der Tag, legt der Workflow ihn so an, wie das Öffnen es täte – mit Vorlage und übernommenen Aufgaben. Mehr unter [Workflow-Knoten](/workflow-nodes#seiten).
