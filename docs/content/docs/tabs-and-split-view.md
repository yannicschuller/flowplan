---
keywords: Tabs, Tab-Sets, Tabs speichern, Sitzung, geteilte Ansicht, Dokumentliste, Seitenliste, Notizenliste, drei Spalten, nebeneinander, untereinander, horizontal teilen, vier Ansichten, Ansicht teilen, Trennlinie, Verlauf, mittlere Maustaste, Split View, in der Mitte öffnen, daneben öffnen, ganz öffnen
---

# Tabs und geteilte Ansicht

Mehrere Seiten offen halten: in Tabs über der Seite, in bis zu vier Ansichten nebeneinander und untereinander und in einem Fenster in der Mitte – und mit der Dokumentliste neben dem Seitenbaum durch viele Seiten blättern.

## Tabs {since=0.9.6}

Am Computer und Tablet öffnest du Seiten in **Tabs** – wie in einem Code-Editor. <kbd>⌘</kbd>-Klick (Windows/Linux: <kbd>Strg</kbd>-Klick) oder die mittlere Maustaste auf eine Seite im Seitenbaum, unter Favoriten, auf einen Seitenlink, auf Startseite, Posteingang oder Meine Aufgaben öffnet einen neuen Tab, in der Schnellsuche ++⌘ Enter++; ist der Ort schon in einem Tab offen, wechselst du dorthin. Ein normaler Klick öffnet die Seite im aktiven Tab. Ab zwei Tabs erscheint über der Seite die Tableiste mit Symbol und Titel jeder Seite. Dabei zählen nur die Tabs, die du sehen kannst: Blendet ein schmales Fenster (etwa ein iPad hochkant) die rechte Ansicht aus, bekommt ein einzelner Tab links keine Tableiste. {since=0.9.7}

- **Umsortieren:** Tab ziehen oder bei fokussiertem Tab ++⌥ ⇧ ←++/++⌥ ⇧ →++.
- **Schließen:** **×**, mittlere Maustaste, ++⌥ W++ oder <kbd>Entf</kbd> auf dem fokussierten Tab; in der Desktop-App auch ++⌘ W++.
- **Neuer Tab** {since=0.11.3}: ++⌥ T++ (in der Desktop-App auch ++⌘ T++) oder **+** am Ende der Tab-Leiste öffnet die Schnellsuche; die gewählte Seite öffnet sich in einem neuen Tab der Ansicht, in der du gerade arbeitest. Ist sie schon offen, springt Flowplan zu ihrem Tab. <kbd>Esc</kbd> bricht ab, ohne einen Tab anzulegen.
- **Anheften** {since=0.11.3}: Rechtsklick auf einen Tab → **Anheften**. Angeheftete Tabs stehen links, zeigen nur ihr Symbol und lassen sich nicht versehentlich schließen: ++⌥ W++, ++⌘ W++, die mittlere Maustaste und **Andere Tabs schließen** lassen sie stehen. Schließen geht über **Tab schließen** im Menü, **Lösen** macht sie wieder normal. Ein angehefteter Tab behält seine Seite {since=0.11.5}: Klickst du darin auf einen Link, legst mit `/Seite` eine Unterseite an, öffnest eine Seite über Suche, Seitenbaum oder einen Eintrag oder gehst zurück/vor, öffnet sich das Ziel in einem neuen Tab rechts neben den angehefteten.
- **Tab-Gruppen** {since=0.11.3}: Rechtsklick auf einen Tab → **Zu neuer Gruppe hinzufügen** (Namen gleich eintippen), **Zu Gruppe hinzufügen** oder **Aus Gruppe entfernen**. Die Gruppe erscheint als farbiges Etikett vor ihren Tabs; ein Klick klappt sie ein oder aus (eingeklappt mit der Anzahl der Tabs, der aktive Tab bleibt sichtbar). Rechtsklick auf das Etikett: Umbenennen (auch <kbd>F2</kbd>), Farbe, Ein-/Ausklappen, Gruppe nach links/rechts verschieben, Gruppierung aufheben, Gruppe schließen. Ziehst du einen Tab zwischen zwei Tabs einer Gruppe, kommt er hinein; ziehst du ihn heraus, verlässt er sie. Gruppen gelten je Ansicht; angeheftete Tabs gehören zu keiner Gruppe.
- **Wechseln:** Klick oder ++⌘ ⌥ Bild↓++/++⌘ ⌥ Bild↑++; in der Desktop-App auch ++⌃ Tab++ und ++⌘ 1++ … ++⌘ 9++. Alle Kürzel stehen unter [Tastenkürzel](/keyboard-shortcuts#tabs).
- **Mit dem Finger** {since=0.17.1}: Langes Drücken auf einen Tab oder das Etikett einer Gruppe öffnet dasselbe Menü wie der Rechtsklick.
- **Rechtsklick auf einen Tab:** in die andere Ansicht verschieben, dort noch einmal öffnen, Tab schließen, andere Tabs schließen, unter **Mehr** {since=0.18.0} die Ansichten untereinander oder nebeneinander anzeigen {since=0.13.2}, Ansicht schließen. Bei mehr als zwei Ansichten wählst du unter **In andere Ansicht verschieben** und **In anderer Ansicht noch einmal öffnen** die Ansicht aus; **In neue Ansicht rechts daneben verschieben** und **In neue Ansicht darunter verschieben** unter **Mehr** teilen die Ansicht des Tabs, ganz ohne Maus. {since=0.14.0}
- **Verlauf:** Jeder Tab hat seinen eigenen Verlauf. Die Pfeile oben links und ++⌘ [++/++⌘ ]++ gehen durch den Verlauf des aktiven Tabs der Ansicht, in der du gerade bist; Zurück und Vorwärts des Browsers durch den der Hauptansicht. Die Adresse zeigt den aktiven Tab der Hauptansicht – das ist die linke, bei mehreren Ansichten die, mit der du angefangen hast (siehe [Ansichten weiter teilen](#ansichten-weiter-teilen)). {since=0.14.0}
- **Merken:** Dein Gerät merkt sich Tabs und Ansichten pro Arbeitsbereich und stellt sie nach dem Neuladen wieder her; ein neues Fenster mit der Startadresse übernimmt sie, ein Link auf eine bestimmte Seite beginnt mit einem Tab. Seiten, die inzwischen im Papierkorb liegen oder für dich nicht mehr lesbar sind, fallen weg.
- **Browser-Tab** {since=0.14.2}: Der Tab im Browser (und das Fenster der Desktop-App) trägt, was offen ist – den Titel der Seite oder des Eintrags, sonst den Namen der Ansicht –, dahinter den Arbeitsbereich oder „Flowplan“, wenn du nur einen hast. In [verschlüsselten Bereichen](/encrypted-spaces) steht dort nur der Name des Bereichs, weil Browser Tab-Titel in ihrem Verlauf speichern.
- Auf dem Smartphone gibt es keine Tabs – dort bleibt alles wie gewohnt.

### Tab-Sets {since=0.18.0}

Speichere die offenen Tabs unter einem Namen und wechsle später zwischen solchen **Tab-Sets**, zum Beispiel „Entwicklung“ und „Design“. Ein Tab-Set merkt sich alle Ansichten mit ihren Tabs in ihrer Reihenfolge, angeheftete Tabs, Tab-Gruppen und den aktiven Tab. Es ist keine [Tab-Gruppe](#tabs): Eine Gruppe ordnet die offenen Tabs, ein Tab-Set ersetzt sie.

Der Knopf **Tab-Sets** am Ende der Tab-Leiste der Hauptansicht öffnet das Menü; das benutzte Tab-Set hat ein Häkchen. Mit nur einem Tab gibt es keine Tab-Leiste: Tippe dann „Tab-Set“ in die Schnellsuche. Dort speicherst und öffnest du Tab-Sets und aktualisierst das benutzte.

- **Speichern:** **Offene Tabs als Tab-Set speichern …** und einen Namen eingeben.
- **Öffnen:** auf ein Tab-Set klicken. Es ersetzt die offenen Tabs. Sind diese in keinem Tab-Set, holt **Rückgängig** sie zurück.
- **Aktualisieren:** Änderst du deine Tabs, ändert sich das Tab-Set nicht von selbst. **Mit offenen Tabs aktualisieren** und der Name des Tab-Sets übernehmen, was gerade offen ist.
- **Umbenennen** und **Löschen** gehen im selben Menü. Löschen entfernt keine Seiten, und **Rückgängig** holt das Tab-Set zurück.

Tab-Sets gehören nur dir und zu einem Arbeitsbereich und sind auf allen deinen Computern und Tablets da (höchstens 30 je Arbeitsbereich). Seiten im Papierkorb oder ohne Leserecht für dich bleiben beim Öffnen weg. Der Verlauf eines Tabs gehört nicht zum Tab-Set.

## Geteilte Ansicht

Zwei Ansichten nebeneinander – etwa Notizen links und die Aufgaben-Datenbank rechts – oder untereinander {since=0.13.2}, jede mit eigenen [Tabs](#tabs). Jede Ansicht lässt sich weiter teilen, bis zu vier Ansichten {since=0.14.0}. Eine Seite öffnet sich in der anderen Ansicht mit:

- **In geteilter Ansicht öffnen** im Rechtsklick-Menü einer Seite im Seitenbaum,
- <kbd>⌘</kbd> <kbd>⇧</kbd>-Klick (Windows/Linux: <kbd>Strg</kbd> <kbd>⇧</kbd>-Klick) auf eine Seite im Seitenbaum, unter Favoriten oder auf einen Seitenlink im Text {since=0.9.6},
- Ziehen einer Seite aus dem Seitenbaum oder eines Tabs an den **rechten Fensterrand** (dort erscheint eine Ablagefläche) – oder an den **unteren Rand**, dann öffnet sie sich darunter {since=0.13.2},
- ++⌘ ⌥ S++ oder **Seite daneben öffnen …** im Menü `…`: Die Schnellsuche öffnet die gewählte Seite rechts.

Jede Ansicht hat ihre eigene Tableiste. Tabs lassen sich zwischen den Ansichten ziehen; schließt du den letzten Tab einer Ansicht, schließt sich die Ansicht. Dieselbe Seite darf in beiden Ansichten offen sein. Startseite, Posteingang, Meine Aufgaben, Einstellungen und ähnliche Bereiche zeigt nur die linke Ansicht – rechts erscheint dafür **In der linken Ansicht öffnen** (untereinander unten: **In der oberen Ansicht öffnen**). {since=0.9.6} Bei mehr Ansichten gilt das für die Hauptansicht; der Knopf holt den Tab dorthin. {since=0.14.0} Dokumente lassen sich in beiden Hälften bearbeiten, Datenbanken, Whiteboards und Dashboards funktionieren wie gewohnt.

Die **Trennlinie** zwischen beiden Hälften lässt sich mit der Maus ziehen; mit der Tastatur: Tab bis zur Linie, dann <kbd>←</kbd> / <kbd>→</kbd> – untereinander <kbd>↑</kbd> / <kbd>↓</kbd> {since=0.13.2} – (mit <kbd>⇧</kbd> in großen Schritten), <kbd>Pos1</kbd> / <kbd>Ende</kbd> für die kleinste und größte Stellung der ersten Ansicht, <kbd>Enter</kbd> für halbe-halbe. Ein Doppelklick auf eine Linie macht alle Ansichten ihrer Reihe (oder Spalte) gleich groß. Keine Ansicht wird schmaler als 240 oder niedriger als 160 Pixel. Die Aufteilung merkt sich das Gerät zusammen mit den Tabs. {since=0.14.0}

Eine Seite aus dem Seitenbaum in ein Dokument der anderen Hälfte zu ziehen, fügt dort einen **Link** auf sie ein; markierter Text und Blöcke lassen sich zwischen den beiden Dokumenten ziehen (dabei wird kopiert).

Die aktive Seite der rechten Ansicht steht in der Adresse (`?split=…`): Neu laden und Lesezeichen behalten die geteilte Ansicht. In Fenstern bis 1024 Pixel Breite und auf dem Smartphone gibt es sie nicht – dort öffnen dieselben Wege die Seite ganz normal.

### Ansichten weiter teilen {since=0.14.0}

Ziehst du einen Tab über eine Ansicht, zeigt sie, wo er landet: An ihrem **linken, rechten, oberen oder unteren Rand** teilst du genau diese Ansicht – der Tab öffnet sich in der neuen Hälfte –, in ihrer **Mitte** kommt er zu ihren Tabs. So stehen etwa deine Notizen links in voller Höhe, rechts daneben oben eine Datenbank und darunter ein Dokument: Zieh dazu einen Tab der rechten Ansicht an ihren unteren Rand.

- **Höchstens vier Ansichten.** Sind schon vier offen, zeigt die Ablagefläche „Höchstens 4 Ansichten – schließe zuerst eine.“ und nichts ändert sich. Ist eine Ansicht zu klein, um sie zu halbieren, sagt Flowplan das ebenso.
- **Trennlinien** liegen zwischen allen Ansichten nebeneinander oder untereinander und funktionieren wie oben beschrieben.
- **Schließen:** **Mehr → Diese Ansicht schließen** im Tab-Menü oder der letzte Tab einer Ansicht schließt sie; ihr Platz geht an die Ansichten neben ihr.
- **Die Hauptansicht** zeigt die Adresse, Startseite, Posteingang und Einstellungen. Sie bleibt dieselbe, wo immer du sie hin teilst – auch wenn eine neue Ansicht links oder über ihr steht. Schließt du sie, wird die erste Ansicht in Lesereihenfolge (von links oben) zur Hauptansicht.
- Bei drei oder vier Ansichten heißen die Tableisten für Screenreader „Tabs der Ansicht 2 von 3“ und so weiter, in Lesereihenfolge.

### Untereinander {since=0.13.2}

Rechtsklick auf einen Tab einer der beiden Ansichten → **Mehr → Untereinander anzeigen**: Die erste Ansicht steht oben, die zweite darunter, beide in voller Breite – praktisch auf breiten, hohen Bildschirmen oder für eine lange Tabelle über deinen Notizen. **Nebeneinander anzeigen** im selben Menü stellt sie wieder nebeneinander. Bei mehr Ansichten dreht der Befehl die Ansicht des Tabs mit ihren direkten Nachbarn. {since=0.14.0} Mit der Tastatur öffnet ++⇧ F10++ (oder die Kontextmenü-Taste) auf einem fokussierten Tab dasselbe Menü.

- Jede Ansicht scrollt für sich; Whiteboards und Notizbücher passen ihre Höhe an die Ansicht an.
- Untereinander braucht ein Fenster von mindestens 600 Pixel Höhe. In einem niedrigeren Fenster stehen die Ansichten nebeneinander, bis wieder Platz ist – deine Wahl bleibt.
- Das Gerät merkt sich die Richtung und die Aufteilung, auch nach dem Neuladen.

## In der Mitte öffnen {since=0.13.2}

Um schnell etwas nachzulesen oder zu ändern und danach zur Seite zurückzukehren, an der du arbeitest, öffnest du eine Seite **in der Mitte**: Sie erscheint als großes Fenster über der aktuellen Seite. Rechtsklick (oder langes Drücken) auf eine Seite in der Übersicht eines Unterbereichs (Wiki, Karten oder Liste) → **In der Mitte öffnen**; im selben Menü stehen **Daneben öffnen** (die geteilte Ansicht) und **Ganz öffnen**. Auch das Kontextmenü im Seitenbaum hat **In der Mitte öffnen**, und das Menü eines Datenbankeintrags bietet alle drei Wege an (daneben heißt dort die [Seitenleiste](/databases)).

- Bearbeite wie gewohnt – Änderungen werden gespeichert wie auf der Seite selbst.
- **Ganz öffnen** (die Pfeile oben rechts) wechselt zur Seite; **Daneben öffnen** holt sie in die geteilte Ansicht.
- <kbd>Esc</kbd>, **×** oder ein Klick neben das Fenster schließt es; der Fokus kehrt dorthin zurück, wo du warst.
- Die Adresse behält das Fenster (`?center=…`), nach dem Neuladen ist es wieder da. Ein Link, dem du darin folgst, öffnet ganz.
- Auf dem Handy füllt das Fenster den Bildschirm.

**Einstellungen → Darstellung & Sprache → Seitenleiste & Öffnen → Seiten öffnen** {since=0.14.1} legt fest, wie ein einfacher Klick in Übersichten, Datenbankansichten und Suchergebnissen öffnet: **Ganz** (die Voreinstellung), **In der Mitte** oder **Daneben**. Bei **Ganz** öffnen Einträge so, wie ihre Ansicht es festlegt; bei **In der Mitte** oder **Daneben** gilt deine Wahl für jede Datenbank. Der Seitenbaum in der Seitenleiste öffnet Seiten immer ganz, und <kbd>⌘</kbd>/<kbd>Strg</kbd>-Klick öffnet weiter einen neuen Tab. Deine Wahl gilt auf allen deinen Geräten.

> [!NOTE]
> <kbd>⌘</kbd>/<kbd>Strg</kbd>-Klick öffnet jetzt einen neuen Tab statt der geteilten Ansicht; für die geteilte Ansicht nimm <kbd>⌘</kbd> <kbd>⇧</kbd>-Klick. {since=0.9.6} Eine Mehrfachauswahl im Seitenbaum beginnt mit <kbd>⇧</kbd>-Klick oder dem Häkchen-Symbol am Bereich; danach fügt auch <kbd>⌘</kbd>/<kbd>Strg</kbd>-Klick weitere Seiten hinzu.

## Dokumentliste {since=0.14.1}

Für viele Notizen an einem Ort: Die **Dokumentliste** ist eine Spalte zwischen Seitenbaum und Seite. Du wählst, *wo* du suchst – einen Bereich oder eine Seite mit Unterseiten –, die Liste zeigt, *was* dort liegt, und ein Klick öffnet die Seite rechts daneben. Die Liste bleibt dabei, wo sie ist.

- **Ein- und ausblenden:** das Listen-Symbol oben links neben dem Knopf der Seitenleiste, ++⌘ ⌥ V++ oder **Dokumentliste anzeigen** in der Schnellsuche. Im Menü `⋯` einer Seite mit Unterseiten zeigt **Unterseiten in der Dokumentliste** genau diese. Dein Gerät merkt sich, ob die Liste an ist und wie breit du sie gezogen hast.
- **Ort wählen:** **Alle Seiten anzeigen** im Menü `⋯` eines Bereichs im Seitenbaum öffnet die Liste mit seinen Seiten, **Unterseiten in der Dokumentliste** im Menü `⋯` einer Seite mit ihren Unterseiten. Klicks im Seitenbaum öffnen Seiten und klappen Bereiche auf und zu wie ohne die Liste; die Liste öffnet sich nie von selbst. {since=0.16.0} Öffnest du Seiten aus der Liste – auch solche mit Unterseiten –, bleibt der Ort. Ohne Wahl zeigt die Liste den Bereich der geöffneten Seite; den Ort merkt sich das Fenster.
- **Was sie zeigt:** die Seiten direkt unter dem Ort, mit **Mit Unterseiten** auch alle darunter (mit dem Weg dorthin in einer kleinen Zeile). Jede Zeile hat Symbol, Titel, den Anfang des Texts und das Datum der letzten Änderung. Eine Datenbank erscheint als ein Eintrag, ihre Einträge nicht. Gesperrte und geschützte Seiten tragen ihr Schloss; von geschützten Seiten, Seiten in Journalen mit PIN und in [verschlüsselten Bereichen](/encrypted-spaces) zeigt die Liste keinen Text. Archiv und Papierkorb fehlen, und du siehst nur, was du auch im Seitenbaum siehst.
- **Filtern und sortieren:** Das Feld oben filtert nach Titel und Text. Sortiert wird nach **Zuletzt geändert** (Voreinstellung), **Am längsten unverändert** oder nach Titel A–Z und Z–A. Mit <kbd>↓</kbd> geht es aus dem Feld in die Liste, <kbd>↑</kbd> / <kbd>↓</kbd> wandern, <kbd>Enter</kbd> öffnet. Die geöffnete Seite ist markiert und bleibt im Blick.
- **Tabs:** Die Liste gehört zum Fenster. Ein Klick öffnet in der Ansicht, in der du arbeitest, <kbd>⌘</kbd>/<kbd>Strg</kbd>-Klick oder die mittlere Maustaste in einem neuen [Tab](#tabs).
- **Breite:** an der rechten Kante ziehen, ein Doppelklick setzt sie zurück. In Fenstern unter 1024 Pixel Breite und im Fokusmodus blendet sich die Liste aus; deine Wahl bleibt.
- **Smartphone:** Dort ist die Liste ein eigener Bildschirm zwischen Navigation und Seite. Ist sie an, öffnet ein Tipp auf einen Bereich oder eine Seite mit Unterseiten in der Navigation ihre Liste (der Pfeil davor klappt weiter auf und zu); **←** führt zurück zum Seitenbaum, das Listen-Symbol oben auf einer Seite zurück zur Liste.
