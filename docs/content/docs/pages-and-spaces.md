---
keywords: Struktur, Seite sperren, Seitenbaum, Seitenleiste, Bereich, Papierkorb, Favoriten, verschieben, Bibliothek, Buch, Kapitel
---

# Seiten und Bereiche

Alles in Flowplan ist eine Seite in einem Baum. Bereiche gliedern den Baum, Arbeitsbereiche trennen Teams voneinander.

**Mehr zum Thema:** [Unterbereiche](/subspaces) · [Bibliothek: Bereiche als Regale mit Büchern](/library) · [Tags, Eigenschaften und Aliasse](/page-tags) · [Links, Erwähnungen und Graph](/links-and-mentions)

## Aufbau

| Ebene | Was sie ist |
| --- | --- |
| **Arbeitsbereich** | Getrennte Welt mit eigenen Mitgliedern, Gruppen, Vorlagen und Speicherkontingent. Wechsel über den Namen oben in der Seitenleiste. |
| **Bereich** | Abschnitt in der Seitenleiste, z. B. „Teamspace“ oder „Privat“. Öffentlich für alle Mitglieder oder privat. |
| **Seite** | Dokument, Datenbank, Whiteboard, Journal oder Dashboard. Seiten können beliebig tief Unterseiten haben. |

Welche Ebene wofür: [Arbeitsbereich, Bereich oder Unterseite?](/workspaces-and-permissions#arbeitsbereich-bereich-oder-unterseite)

Unterseiten unter Seite oder Eintrag: **Einstellungen → Darstellung & Sprache → Unterseiten-Liste** {since=0.16.0} – **Nur nicht verlinkte** (Standard) lässt im Text verlinkte, erwähnte oder eingebettete weg; **Immer zeigen**; **Ausblenden**.

## Seitentypen

- **Dokument**: Text mit Blöcken – Überschriften, Listen, Aufgaben, Tabellen, Code, Formeln, Diagramme, Einbettungen. Siehe [Dokumente und Editor](/documents).
- **Datenbank**: Einträge mit Eigenschaften, gezeigt als Tabelle, Board, Kalender, Timeline, Galerie, Liste, Feed, Diagramm oder Formular. Siehe [Datenbanken](/databases).
- **Whiteboard**: unendliche Fläche mit Notizzetteln, Formen, Verbindungen, Stift und Rahmen. Siehe [Whiteboards](/whiteboards).
- **Journal**: eine Seite pro Tag, offene Aufgaben wandern mit. Siehe [Journal](/journal).
- **Dashboard**: Kacheln mit Kennzahlen, Diagrammen, Datenbankansichten, fälligen Aufgaben und Notizen. Siehe [Dashboards](/dashboards).
- **Workflow**: ein Ablauf aus Auslöser, Logik und Aktionen, der im Hintergrund läuft. Gäste sehen Workflow-Seiten nicht. Siehe [Workflows](/workflows).
- **Ordner**: Dateien und Unterordner im Seitenbaum. Siehe [Ordner](/folders). {since=0.17.0}

## Seitenaktionen

Das Menü `…` oben rechts auf jeder Seite ist in Abschnitte gegliedert – **Darstellung** (ein Untermenü, auf dem Handy ein eigener Abschnitt), **Bearbeiten**, **Teilen & Export**, **Ansicht** und **Verwaltung** – und bietet: {since=0.11.3}

{{screenshot:page-menu-desktop}}

| Aktion | Wirkung |
| --- | --- |
| Icon ändern, Cover ändern | **Emoji**, **Symbole** (Symbolbibliothek in zehn Farben), **Bild** oder **Symbol entfernen** {since=0.12.4}; Titelbild hochladen, ein vorhandenes Bild wählen oder mit **Zeichnen** selbst eines zeichnen (Stifte, Farben, Radierer; ein gezeichnetes Cover öffnet **Zeichnung bearbeiten** wieder {since=0.11.3}), die Position einstellen, es [zuschneiden oder drehen](/media-and-files#bilder-dateien-und-einbettungen) {since=0.13.0}. |
| Volle Breite | Inhalt nutzt die ganze Fensterbreite – für alle, die die Seite öffnen. Wer unter **Einstellungen → Darstellung & Sprache → Editor** [Seiten in voller Breite anzeigen](/offline-and-apps#hell-und-dunkel) eingeschaltet hat, sieht jede Seite so; dann steht hier „Deine Einstellung“. {since=0.9.6} |
| Schrift wechseln | Standard, Serif oder Mono für diese Seite. |
| Seite sperren | Schützt vor versehentlichen Änderungen, bis jemand entsperrt ([Details](/workspaces-and-permissions#seiten-sperren-und-schuetzen)). |
| Duplizieren | Kopie samt Unterseiten, Datenbanken und Dateien; interne Links zeigen auf die Kopien. |
| Verschieben | Unter eine andere Seite, in einen anderen Bereich oder Arbeitsbereich. |
| Als Vorlage speichern | Siehe [Vorlagen](/templates). |
| Exportieren, Drucken / PDF | Siehe [Import, Export und Versionen](/import-export-versions). |
| Präsentieren | Ein Dokument als Folien im Vollbild zeigen, siehe [Präsentieren](/reading-and-presenting#praesentieren). |
| Seite daneben öffnen … | Eine zweite Seite in der [geteilten Ansicht](/tabs-and-split-view#geteilte-ansicht) rechts daneben öffnen. |
| Besitzer und Prüfung … | Wer sich um die Seite kümmert und wann sie wieder geprüft werden soll, siehe [Besitzer und Prüfdatum](/page-tags#besitzer-und-pruefdatum). |
| Versionsverlauf | Frühere Stände vergleichen und wiederherstellen. |
| Archivieren | Siehe [Archiv](/archive-and-upkeep#seiten-archivieren). |
| In den Papierkorb | Seite samt Unterseiten entfernen, wiederherstellbar. |

Ein Klick auf das Symbol einer Seite öffnet die Auswahl für Emoji, Symbol oder eigenes Bild; **Icon hinzufügen**, **Cover hinzufügen** und **Kommentar hinzufügen** erscheinen, wenn der Mauszeiger über dem Titel steht (auf dem Handy immer). Unter **Einstellungen → Darstellung & Sprache → Seitensymbol** setzt **Neben dem Titel** das Symbol klein neben den Titel statt groß darüber, **Cover hinzufügen** dann in eine schmale Zeile darüber. Die Größe (klein, mittel, groß) gilt über dem Titel; daneben ist das Symbol zeilenhoch. Gedruckt wird, was du siehst.

**Alte Coverbilder entfernen**: Ein ersetztes oder entferntes Cover bleibt unter **Cover ändern → Vorhandenes Bild** wählbar. Bilder, die nirgends im Arbeitsbereich mehr vorkommen, tragen dort **Nicht verwendet** und den Knopf **Entfernen**: Nach einer Rückfrage landet das Bild im [Papierkorb](#papierkorb) unter **Gelöschte Dateien** – wie in den [Medien](/media-and-files#medien-loeschen), für alle, die die Seite bearbeiten dürfen. In [verschlüsselten Bereichen](/encrypted-spaces) gibt es keine Cover. {since=0.11.0}

**Bilder aus der Bildbibliothek**: Ist die [Bildbibliothek](/configuration-integrations#bildbibliothek) eingerichtet, sucht **Cover ändern** im Reiter **Bildbibliothek** Bilder (oder **Zufällig** passend zum Titel). {since=0.13.0} Anbieter: Openverse, Pixabay oder Pexels; die Namensnennung steht auf dem Cover. {since=0.15.0}

**Auf dem Telefon** hat die obere Leiste einer Seite nur ☰ (Seitenleiste), den Titel (lange brechen um) und `⋯`. **Folgen** (Glocke), **Favorit** (Stern) und **Teilen** stehen oben im Menü `⋯` mit ihrem Zustand, darunter **Lesemodus**. Der Kommentar-Knopf steht nur bei offenen Kommentaren in der Leiste, mit Anzahl; sonst ist **Kommentare** im Menü. Die Wolke des Speicherstands zeigt sich nur offline, bei laufenden Änderungen oder einem Fehler.

### Rechtsklick in der Seitenleiste

Ein Rechtsklick auf eine Seite im Seitenbaum oder unter Favoriten – auf dem Smartphone langes Drücken – öffnet ihre Aktionen direkt, gruppiert: **Zu Favoriten**; **Link kopieren**, **Duplizieren**, **Unterseite hinzufügen**, **Verschieben**, **In den Papierkorb**; **In neuem Tab öffnen**, **In geteilter Ansicht öffnen**, **Mehr** (**Teilen**, **Icon ändern**, **Exportieren**, **Seite sperren**, **Archivieren**) und zuletzt, wann die Seite bearbeitet wurde. Das **+** an einer Seite oder einem Bereich legt eine Seite ohne Titel sofort an; <kbd>Alt</kbd>-Klick fragt zuerst nach der Art. Gehört die Seite zu einer Auswahl, gelten die Aktionen für alle ausgewählten Seiten. {since=0.9.6}

### Seiten filtern

**Seiten filtern** über dem Seitenbaum (im **…**-Menü eines Bereichs; zugeklappt, solange das Feld leer ist {since=0.16.0}) blendet aus, was nicht passt; übergeordnete Seiten der Treffer bleiben aufgeklappt. <kbd>Esc</kbd> leert den Filter. Vorlagen, Medien, Tags, Graph, Papierkorb, Einstellungen und Hilfe liegen als Symbolleiste unten in der Seitenleiste ([nach deiner Wahl](/settings#symbole-unten-in-der-seitenleiste) {since=0.12.1}). Auf dem Telefon listet sie **Mehr** auf, der letzte Eintrag der Seitenleiste {since=0.12.2}; **Tastenkürzel** bleibt iPad und Computer vorbehalten. Design, Impressum, Datenschutz und **Abmelden** stehen im Menü des Arbeitsbereichs oben.

## Ordnen und verschieben

- In der Seitenleiste Seiten per Drag and Drop umsortieren oder auf eine andere Seite ziehen, um sie unterzuordnen. Auf einen Eintrag mit Unterseiten (unter seiner Datenbank) oder auf die Unterseiten eines geöffneten Eintrags gezogen, wird die Seite zu seiner [Unterseite](/databases#unterseiten-eines-eintrags). Auf Touchscreens hebt ein Griff erst nach kurzem Halten (etwa 0,3 Sekunden, mit Vibration) etwas an, vorher scrollt Wischen; Maus und Stift sofort. Auf dem Telefon verschiebst du Seiten am Griff ⠿; <kbd>Esc</kbd> bricht ab. {since=0.12.1} Der Griff und das **+** für eine Unterseite erscheinen auf Telefon und Tablet nach langem Drücken auf die Seite. {since=0.16.1} In der App tickt das Handy bei jedem neuen Ziel und beim Ablegen. {since=0.12.4}
- Auf den Namen eines Bereichs oder Unterbereichs gezogen, kommt eine Seite dort ans Ende, auch wenn er leer ist. {since=0.16.1}
- **Seiten auswählen** (im **…**-Menü des Bereichs) oder <kbd>⇧</kbd>-Klick markiert mehrere Seiten (danach fügt <kbd>Strg</kbd>/<kbd>⌘</kbd>-Klick weitere hinzu). Die Leiste der Auswahl bietet **Verschieben**, **Duplizieren** und **Papierkorb**; unter `⋯` – oder per Rechtsklick (langes Drücken) auf eine ausgewählte Seite – findest du außerdem **Seiten sperren** und **Seiten entsperren**, **Zu Favoriten** bzw. **Aus Favoriten entfernen** und **Links kopieren** (ein Link pro Zeile). Ist nur ein Teil gesperrt oder favorisiert, stehen beide Aktionen mit Anzahl da. Seiten ohne Bearbeitungsrecht werden beim Sperren übersprungen; Unterseiten bleiben ungesperrt. {since=0.9.6} Ohne Auswahl markiert <kbd>⇧</kbd>-Klick im selben Bereich alles ab der offenen Seite. {since=0.16.1}
- Ziehst du eine Seite, die zu einer Auswahl gehört, kommen alle ausgewählten Seiten mit: auf eine Seite gezogen werden sie ihre Unterseiten, davor oder dahinter abgelegt stehen sie nacheinander an dieser Stelle, auf einen Eintrag gezogen werden sie seine Unterseiten. Auf eine Datenbank gezogen werden sie [Einträge](/databases#seite-in-eine-datenbank-verschieben) – nach einem Dialog, der zusammenfasst, was sich für alle Seiten ändert. Wählst du unter **Verschieben** eine Datenbank als Ziel, fragt der Dialog, ob die Seiten **Als Einträge** (Voreinstellung) oder **Als Unterseiten** hineinkommen. {since=0.13.3}
- Eine Aktion für die Auswahl gilt für bis zu **1000 Seiten auf einmal** – ganz oder gar nicht. Ausgewählte Unterseiten einer ebenfalls ausgewählten Seite zählen mit, wandern aber ohnehin mit ihr. Sind mehr Seiten ausgewählt, sind die Aktionen gesperrt und die Leiste zeigt „Höchstens 1000 Seiten auf einmal.“ **Links kopieren** geht für beliebig viele. {since=0.12.3}
- **Verschieben** durchsucht die Ziele und zeigt die fünf zuletzt benutzten ([Tasten](/keyboard-shortcuts#seite-verschieben)). {since=0.13.3}
- **Verschieben** in einen anderen Arbeitsbereich nimmt Unterseiten, Datenbankeinträge und Dateien mit. Freigaben für Gruppen oder Personen, die dort nicht Mitglied sind, entfallen. Datenbanken mit Relationen zu zurückbleibenden Datenbanken müssen vorher gelöst werden.
- **In einen anderen Bereich** (oder Arbeitsbereich) verschoben, behalten Seiten die [Tags und Eigenschaften des ganzen Arbeitsbereichs](/page-tags#geltungsbereich-arbeitsbereich-oder-bereich). Tragen sie (oder ihre Unterseiten und die Einträge ihrer Datenbanken) Tags oder Eigenschaften, die **nur im bisherigen Bereich** gelten, fragt ein Zwischenschritt **Tags und Eigenschaften mitnehmen** für jeden davon:
  - **Zuordnen** zu einem Tag bzw. einer Eigenschaft gleichen Typs am Ziel – vorgeschlagen ist der gleichnamige, wenn es ihn gibt,
  - **Nach „Ziel“ kopieren** – ein eigener Tag bzw. eine eigene Eigenschaft im Zielbereich, mit allen Werten (Voreinstellung, wenn es am Ziel nichts Gleichnamiges gibt; ist der Name dort schon vergeben, bekommt die Kopie den Namen des alten Bereichs dazu, z. B. „Phase (Vertrieb)“),
  - **Entfernen** – die Werte gehen dann verloren.

  Ohne diese Wahl wird nichts verschoben – auch nicht per Drag and Drop, beim Verschieben mehrerer Seiten oder über die API: Werte gehen nie stillschweigend verloren. **Rückgängig** holt die Seiten zurück und ordnet ihre Tags wieder den gleichnamigen des alten Bereichs zu. Die Originale im alten Bereich bleiben bestehen.

> [!NOTE]
> Beim Verschieben behalten Seiten ihre Adresse. Links auf die Seite funktionieren weiter, sofern die lesende Person Zugriff im neuen Arbeitsbereich hat.

## Favoriten und „Verlinkt von“

Der Stern in der Kopfzeile (auf dem Telefon **Favorit** im Menü `⋯`) legt eine Seite unter **Favoriten** in der Seitenleiste ab – persönlich, andere sehen deine Favoriten nicht. Unten auf jeder Seite zeigt **Verlinkt von**, welche Seiten und Datenbank-Einträge auf diese verweisen.

**Heute als Favorit:** Im Menü `⋯` eines Journals oder eines seiner Tage – oder per Rechtsklick auf das Journal in der Seitenleiste – legt **Heute zu Favoriten** einen eigenen Eintrag „<Journal> – Heute“ unter **Favoriten** ab. Er öffnet immer den aktuellen Tag, legt ihn bei Bedarf an wie **Heute** und steht neben dem Stern der Journalseite. {since=0.11.6}

## Bereiche verwalten

{{screenshot:space-manager-desktop}}

Über `…` neben einem Bereich → **Bereich bearbeiten …** oder **Einstellungen → Bereiche**:

- umbenennen, ein Emoji oder ein Symbol aus der Symbolbibliothek {since=0.12.4} und eine von neun Farben vergeben oder ein eigenes Bild: **Bild hochladen** neben **Symbol auswählen** schneidet ein PNG, JPEG, WebP oder GIF quadratisch zu (wie beim Bild des Arbeitsbereichs); nur wer den Bereich sehen darf, bekommt es, und **Entfernen** führt zurück zum Standard-Ordnersymbol,
- Sichtbarkeit zwischen öffentlich (alle Mitglieder) und privat wechseln,
- **Wer hat Zugriff** (für Eigentümer des Arbeitsbereichs): Gruppen und Personen mit eigenen Rechten hinzufügen, zwischen **Ansehen** und **Bearbeiten** wechseln oder entfernen – wie unter [Gruppen & Rechte](/workspaces-and-permissions#gruppen); Rechte vergibt nur, wer den Bereich sieht, {since=0.13.0}
- **Bereich duplizieren**: unabhängige Kopie aller aktiven Seiten, Einträge und Anhänge; Kommentare, Versionen und Freigaben werden nicht übernommen,
- **Git-Export** (nur für Eigentümer des Bereichs, wenn die Administration ihn eingeschaltet hat): den Bereich täglich oder wöchentlich in ein Git-Repository übertragen, siehe [Git-Export eines Bereichs](/markdown-git-export#git-export-eines-bereichs),
- in den Papierkorb verschieben. Der letzte aktive Bereich bleibt erhalten, bis ein weiterer existiert.

### Reihenfolge der Bereiche

Eigentümer des Arbeitsbereichs legen die Reihenfolge der Bereiche in der Seitenleiste fest, für alle Mitglieder gleich:

- **Ziehen**: einen Bereich an seiner Kopfzeile (Name und Symbol) fassen und über oder unter einem anderen Bereich ablegen. Eine blaue Linie zeigt, wo er landet.
- **Tastatur und Smartphone**: `…` neben dem Bereich → **Nach oben** oder **Nach unten**. Ein Bildschirmleser sagt die neue Position an.
- **Einstellungen → Bereiche** zeigt die Bereiche in derselben Reihenfolge, mit Pfeilen zum Verschieben.

Andere sehen sie nach Sekunden; jede Bereichsliste folgt ihr.

- Neue Bereiche kommen ans Ende, ein **duplizierter** Bereich direkt hinter sein Original.
- Ein Bereich aus dem **Papierkorb** kehrt an seinen alten Platz zurück.
- Ein **Restore-Archiv** behält seine Reihenfolge; importierte Bereiche kommen ans Ende.
- Bereiche, die du nicht siehst, behalten ihren Platz; ihre Namen erscheinen nirgends.

### Seitenleiste ein- und ausklappen

Ein Klick auf den Namen eines Bereichs klappt seine Seiten zu oder wieder auf, ebenso bei **Favoriten** und **Sammlungen**; der Pfeil vor einer Seite zeigt oder verbirgt ihre Unterseiten. Seiten mit Unterseiten sind anfangs zugeklappt, auf dem Telefon auch **Favoriten** und **Sammlungen**. {since=0.12.1} Die Navigation oben klappt der kleine Pfeil rechts daneben zu einer Zeile aus Symbolen zusammen. {since=0.11.4}

Flowplan merkt sich, was du auf- und zugeklappt hast – in deinem Konto, je Arbeitsbereich, geräteübergreifend: Seiten, Bereiche, Favoriten, Sammlungen und die Jahres- und Monatsordner von Journalen. Andere sehen deine Auswahl nicht.

- **Geöffnete Seite:** Öffnest du eine Seite, klappen ihr Bereich und die Seiten darüber auf, damit sie in der Seitenleiste zu sehen ist; anderes klappt dabei nicht zu. Das gilt nur für den Besuch.
- **Alle aufklappen / Alle zuklappen:** im Menü **…** eines Bereichs.
- Beim Filtern des Seitenbaums ist alles mit Treffern offen.
- Gelöschte Seiten und Bereiche fallen aus der gemerkten Auswahl heraus.

### Tabs in der Seitenleiste {since=0.14.3}

Oben links schließt ein Knopf die Leiste, rechts liegen **Posteingang** (mit Zähler) und **Neue Seite**; darunter **Suchen oder fragen** und **KI fragen**, dann Tabs. **Start**: **Meine Aufgaben**, **Bibliothek**, **Neue Seite** (falls verfügbar; legt sofort eine Seite ohne Titel an, <kbd>Umschalt</kbd>-Klick wählt Art, Bereich und Vorlage), Favoriten, Sammlungen, [Chat](/chat), Bereiche mit Filter; Klick auf den aktiven Start-Tab öffnet die Startseite. **Meetings** (mit Kalender oder [Meetings](/scheduled-meetings)): Monat, Termine, nächste Meetings; Punkt für laufende oder nahe. Handy: Zeilen als Chips, Posteingang unten in der Leiste. {since=0.15.1}

<kbd>Alt</kbd>+<kbd>1</kbd>/<kbd>2</kbd>/<kbd>3</kbd> (Mac: <kbd>⌥</kbd>) wählen, Handy: wischen. **+** nach den Tabs: **Leerer Tab**, Meetings, Chat; bis zu 12, ab vier nur mit Symbol. Tab-Rechtsklick (lange drücken): **Umbenennen**, **Symbol ändern**, **Tab löschen**, **Tab zurücksetzen**, **Tabnamen ausblenden**, **Alles untereinander anzeigen**, **Seitenleiste anpassen**. Ziehen oder <kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd> ordnet. Abschnittsmenü (**…** an der Überschrift, auch Rechtsklick): Favoriten **Sortieren**, **Anzeigen** 3, 5, 10 oder alle, **Nach oben**/**Nach unten** (<kbd>Alt</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd>), **In Tab verschieben** (auch **Neuer Tab**), **Abschnitt entfernen**, **Seitenleiste anpassen** (auch unten in der Leiste): jeder Abschnitt eine Zeile mit ⠿, Einstellungen und ×, **Fertig** endet. Dort öffnen **Verknüpfung hinzufügen** (Ort oder Seite) und **Abschnitt hinzufügen** (Favoriten, Zuletzt geöffnet, Sammlungen, Bereiche, Datenbankansicht, Demnächst, Chat) je ein Popover an der Zeile. {since=0.15.1}

### Einen Zweig in der Seitenleiste fokussieren {since=0.9.8}

Rechtsklick auf eine Seite mit Unterseiten (auf dem Smartphone langes Drücken) → **Im Seitenbaum fokussieren**, oder `⋯` auf der geöffneten Seite → **Im Seitenbaum fokussieren**: Der Seitenbaum zeigt dann nur diese Seite und ihre Unterseiten, die Seite selbst oben und immer aufgeklappt.

- Über dem Baum führt **←** eine Ebene höher, und der Pfad zeigt, wo du bist: Ein Klick auf eine Seite darüber fokussiert sie, ein Klick auf den Bereich zeigt den ganzen Baum. **×** (oder <kbd>Esc</kbd> im Baum) beendet den Fokus.
- Öffnest du eine Seite außerhalb des Zweigs – über die Suche, einen Link oder Zurück/Vor –, zeigt der Seitenbaum wieder alles, mit einem kurzen Hinweis und **Wieder fokussieren**.
- Flowplan merkt sich den Fokus je Arbeitsbereich auf diesem Gerät, auch nach dem Neuladen. Ziehen und Ablegen funktioniert innerhalb des Zweigs.
- Einen Ort beim Blättern festhalten: die [Dokumentliste](/tabs-and-split-view#dokumentliste). {since=0.14.1}

## Papierkorb

Der **Papierkorb** in der Symbolleiste unten in der Seitenleiste öffnet ein Popover {since=0.15.1}: gelöschte Seiten durchsuchen, mit den Symbolen einer Zeile wiederherstellen oder endgültig löschen. **Alles öffnen** (auf dem Telefon **Mehr → Papierkorb**) zeigt die ganze Seite mit gelöschten Bereichen, [Datenbankeinträgen](/databases) unter **Gelöschte Einträge** und Dateien aus den [Medien](/media-and-files#medien-loeschen) unter **Gelöschte Dateien**. Veröffentlichungen, Freigabelinks und Formulare werden beim Löschen deaktiviert und bleiben es beim Wiederherstellen.

- **Wiederherstellen** holt eine Seite mit den Unterseiten zurück, die mit ihr zusammen gelöscht wurden. Unterseiten, die schon vorher im Papierkorb lagen, bleiben dort – mit ihrer eigenen Frist.
- **Endgültig löschen** löscht eine Seite samt ihren Unterseiten im Papierkorb; der Dialog nennt, wie viele mitgehen. Dazu brauchst du das Recht, die Seite zu bearbeiten. Unterseiten ohne dieses Recht bleiben einzeln im Papierkorb.
- **Papierkorb leeren** (ganze Seite) löscht alles, was du löschen darfst: Seiten und Einträge, die du bearbeiten darfst, Bereiche, die du verwaltest. Der Dialog zeigt vorher die Anzahl. Private Seiten anderer und Seiten, die du nur lesen kannst, bleiben.
- Endgültig gelöscht werden die Seite mit Inhalt, Versionen, Kommentaren und Randkommentaren, bei Datenbanken Eigenschaften, Ansichten und Einträge, dazu hochgeladene Dateien, Favoriten, Veröffentlichungen, Freigabelinks, Benachrichtigungen und Suchtreffer. Links aus anderen Seiten zeigen danach auf eine gelöschte Seite. Nur eine [Sicherung](/storage-and-backups) bringt sie zurück.
- Nach **30 Tagen** im Papierkorb wird alles automatisch endgültig gelöscht – Seiten, Bereiche, Einträge, Dateien und [Vorlagen](/templates#eigene-vorlagen). Der Papierkorb nennt die Frist; die ganze Seite zeigt die Resttage je Eintrag. Admins ändern die Frist unter [Grenzen & Aufbewahrung](/administration#grenzen-aufbewahrung) (0 = nie automatisch).

Nach dem Löschen erscheint ein Hinweis wie „„Notizen“ in den Papierkorb gelegt“ mit **Rückgängig**, etwa sechs Sekunden lang, mit Zeiger oder Fokus darauf länger. **Rückgängig** oder ++⌘ Z++ (außerhalb von Textfeldern) holt die Seite samt Unterseiten zurück und öffnet sie wieder. Dasselbe gilt fürs Verschieben von Seiten im Seitenbaum und für mehrere Seiten auf einmal.
