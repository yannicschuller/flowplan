# K-Note – Designsystem „Papier und Tinte“

Verbindliche Gestaltungsregeln für Flowplan. Produktkontext steht in
[PRODUCT.md](PRODUCT.md). Die Tokens leben in `app/globals.css` (`:root` und
`[data-theme="dark"]`); diese Datei erklärt, was sie bedeuten und wann man
sie nimmt.

## Idee

Flowplan ist ein Werkzeug, in dem man stundenlang arbeitet. Die Oberfläche
verwendet im Dunkelmodus eine anthrazitfarbene Arbeitsfläche und eine
etwas hellere Seitenleiste. Im hellen Modus ist das Blatt weiß. Aktive
Navigationsziele haben einen neutralen Hintergrund und kräftige Schrift.
Blau markiert Aktionen, Links und Fokus. Orange bleibt der Marke vorbehalten.

## Farben

| Token | Hell | Dunkel | Verwendung |
| --- | --- | --- | --- |
| `--bg` | `#ffffff` | `#202020` | Seitenfläche, Karten, Editor |
| `--surface` | `#f6f5f4` | `#262626` | abgesetzte Flächen, Tabellenköpfe |
| `--sidebar` | `#f8f8f7` | `#252525` | Seitenleiste |
| `--hover` | `#efefee` | `#313131` | Hover- und gedrückte Zustände |
| `--border` | `#e6e6e6` | `#383838` | Linien, Rahmen |
| `--text` | `#252522` | `#f0efed` | Fließtext, Titel |
| `--secondary` | `#514f4b` | `#c4c1bd` | Beschreibungen, sekundäre Beschriftung |
| `--muted` | `#696660` | `#a39f99` | Metadaten, Platzhalter |
| `--blue` (Akzent) | `#0069c4` | `#62aef0` | Hauptknöpfe, Auswahl, Links, Fokus |
| `--blue-light` | `#e5f2ff` | `#22394e` | aktive Einträge, Hinweisflächen |
| `--accent-strong` | `#005bab` | `#90caff` | Akzent auf Akzentflächen, Hover des Hauptknopfs |
| `--on-accent` | `#ffffff` | `#202020` | Schrift/Symbol auf `--blue` |
| `--signal` | `#f0663a` | `#ff8a5c` | Hervorhebungen wie Suchtreffer im Graphen und überschrittene WIP-Limits |
| `--danger` | `#b42318` | `#ff8f96` | Fehlertexte, Pflicht-`*`, rote Schrift destruktiver Aktionen, „voll“ bei Speicher und Kontingent |
| `--danger-solid` | `#b42318` | `#c62f33` | gefüllte destruktive Knöpfe (`.button.danger-solid`), Schrift `--on-danger` (weiß) |
| `--danger-soft` / `--danger-border` | `#fdecea` / `#e3b3b4` | `#3a2224` / `#7a3a3c` | getönte Warnflächen und ihre Rahmen |
| `--ok` | `#3f6d52` | `#a8d8b9` | Erfolg und „in Ordnung“ als Schrift oder kleine Marke: gespeichert, verbunden, Ziel erreicht |
| `--warn` | `#bf6a17` | `#e8a35a` | „fast voll“ als Fläche: Balken und Ringe von Speicher, Kontingent und KI-Nutzung ab 80 % (mindestens 3:1 auf `--surface` und der `--hover`-Spur); keine Schrift |

Regeln:

- **Ein Akzent.** Blau ist die einzige Handlungsfarbe. Der Tokenname
  `--blue` bleibt aus Kompatibilitätsgründen.
- Schrift auf Akzentflächen immer `--on-accent` – nie fest `white`, sonst
  kippt der Kontrast im Dunkelmodus (heller Akzent).
- **Destruktiv ist rot, nicht orange.** Löschen, Entfernen und Fehler nehmen
  `--danger` (Schrift) bzw. `--danger-solid` (Fläche); `--signal` bleibt den
  Markenmomenten vorbehalten.
- Farben für Inhalte (Auswahloptionen, Whiteboard-Notizen, Diagramme) sind
  Nutzerdaten und folgen nicht dem Markenakzent.
- Jede `var(--x)` in `app/*.css` muss definiert sein – als Token oder als
  zur Laufzeit gesetzte Eigenschaft in der Liste von
  `tests/css-tokens.test.ts`; ein Fallback ersetzt die Definition nicht.
- Keine Farbe fest im Code, wenn ein Token passt. Ausnahmen sind Illustrationen
  mit eigenen Hell/Dunkel-Werten (z. B. `.recent-illustration`).
- **Auswahl auf Zeichenflächen** (Lasso, Auswahlrahmen, Griffe im Notizbuch
  wie auf dem Whiteboard) nimmt `--blue`. Bewusste Ausnahme: die
  Auswahlleiste des Notizbuchs (`.ink-selection-bar`, auch über einem
  Textfeld) ist in beiden Themen dunkel – sie schwebt direkt über der
  Tinte, und ein dunkler Balken bleibt auf jedem Papier und jeder
  Stiftfarbe gleich gut lesbar.

## Schrift

Alle Schriften stehen unter der SIL Open Font License, liegen in
`public/fonts/` (mit Lizenztexten) und werden über `public/fonts.css`
geladen – keine externen Dienste, offline über den Service Worker verfügbar.

| Token | Schrift | Rolle |
| --- | --- | --- |
| `--font-ui` | **Instrument Sans** (400–700, variable Breite) | gesamte Oberfläche und Dokumente |
| `--font-display` | **Instrument Serif** (400, kursiv) | ergänzende Kontoseiten und Schriftvorschau |
| `--font-mono` | **JetBrains Mono** (100–800) | Code, Tastenkürzel, Monospace-Seiten |

Regeln:

- UI-Grundgröße 16 px. Größen der gemeinsamen Skala sind gerade Pixelwerte;
  Rollen werden aus der Grundgröße abgeleitet und auf den nächsten geraden
  Pixelwert gerundet. Überschriften haben leicht negative Laufweite
  (`-0.018em`). Seitentitel auf dem Desktop haben 40 px, Gewicht 700,
  Laufweite `-0.025em` und Zeilenhöhe 1,2. Dokumenttext hat regulär 16 px
  und 24 px Zeilenhöhe.
- Startseite, Anmeldung und Registrierung, Menüs, Tabellen und Dialoge verwenden
  `--font-ui`.
- Zahlen, die verglichen werden (Tabellen, Zähler, Timer, Statistiken),
  nutzen `font-variant-numeric: tabular-nums`.
- Die Seitenoption „Serif“ im Editor bleibt Georgia (Lesetext des Nutzers,
  kein Markenelement).

### Schriftgrößen der Oberfläche

- Neue UI-Texte verwenden die responsive Skala in `app/globals.css`:
  sekundäre Hinweise und Beschriftungen 12/14 px, Standardtext 16 px,
  hervorgehobener Text und Abschnittstitel 18 px. Überschriften steigen in
  geraden Stufen (20, 22 px und weiter). Die Rollen bleiben auf schmalen
  Viewports erkennbar; keine UI-Rolle fällt unter 12 px.
- Menüs, Formulare und Eingabefelder bleiben bei jeder Breite auf 16 px.
  Menüeinträge sind mindestens 32 px hoch und auf Touchscreens mindestens
  44 px hoch. Eingaben bleiben 16 px, damit iOS beim Fokussieren nicht zoomt.
- Beschriftungen der Web-Seitenleiste verwenden `--text-sidebar` (14 px) auf
  Desktop und Mobilgeräten: Arbeitsbereich, Navigation, Suche, Seitenbaum
  und Chat. Abschnittsüberschriften sind mit Maus 12 px (Gewicht 500,
  gedämpft), auf Touchscreens 14 px. Sekundäre Hinweise können 12 px
  bleiben; Menüeinträge und Eingaben behalten ihre 16 px-Rolle.
- Tabellen, Formulare und kompakte Metadaten dürfen 12 px verwenden.
  Vergleichbare Zahlen und wichtige Informationen bleiben mindestens
  14 px. Feste Größen verwenden benannte Rollen statt beliebiger Werte.
- Seitentitel und Ladezustand teilen sich `--text-page-title` (40 px) und
  `--text-page-title-compact` (32 px). Für die Anmeldung gilt
  `--text-login-title` (24 px), für Einstellungen `--text-settings-title`
  (26 px) bzw. `--text-settings-title-compact` (22 px). Im Editor bleibt die
  persönliche Skalierung `--text-scale` erhalten; UI-Tokens überschreiben
  diese Nutzereinstellung nicht.
- Text und interaktive Beschriftungen erreichen in beiden Themen mindestens
  4.5:1 Kontrast; große Schrift mindestens 3:1. Farbe allein vermittelt keinen
  Status. Responsive Größen dürfen Text nicht abschneiden oder Trefferflächen
  unter ihre Mindesthöhe bringen.

## Anmeldung und Registrierung

`Login` zeigt auf allen Bildschirmgrößen eine mittige Spalte von maximal
340 px direkt auf `--bg`, ohne Logo, Farbfläche oder Karte. Titel und
Instanzname stehen linksbündig in 24 px und Gewicht 650, die zweite Zeile
in `--muted`. Die Felder und Schaltflächen füllen die Spalte aus und haben
7 px Eckenradius. Auf Touchscreens sind sie mindestens 44 px hoch.
Rechtliche Hinweise, Quellcode und Sprachwahl folgen direkt unter dem
Formular. Andere Kontoseiten behalten die geteilte Ansicht auf großen
Bildschirmen.

## Seitenleiste

In der oberen Werkzeugleiste steht „Navigation schließen“ links. Rechts
folgen Posteingang und neue Seite. Die Suche darunter behält am
Desktop ihr Tastenkürzel und 12 px Seitenabstand. Die Navigation zeigt
ihre Ziele immer als beschriftete, volle Zeilen. Zwischen den Zielen
und innerhalb der Werkzeuggruppen liegen jeweils 2 px. Auf Touchscreens
sind die Schaltflächen mindestens 44 px groß. In schmalen Tabletleisten
bleibt der Posteingang über die Navigationszeile erreichbar.

Der Seitenbaum scrollt unabhängig von der Navigation. Unten bleiben
in einer 44 px hohen Zeile der Arbeitsbereichswechsel, die Einstellungen,
„Hilfe & Feedback“ („?“) und weitere Werkzeuge erreichbar. „Mehr“ (Raster-Symbol)
öffnet darüber rechtsbündig eine Liste mit Symbol und Namen
je Werkzeug, ohne den Seitenbaum zu verschieben. Auf dem Telefon öffnet
sich die Liste als Bottom Sheet. Das Arbeitsbereichsmenü zeigt das Konto, die Mitgliederzahl
und den Instanznamen.

Beschriftungen der Web-Seitenleiste nutzen auf Desktop und Mobilgeräten
`--text-sidebar` (14 px). Jede Bereichszeile zeigt ihr Auf-/Zuklappsymbol
fest direkt nach der Beschriftung; Hover setzt den Symbolbereich hervor,
ohne die Zeilenfläche zu ändern. Seitenzeilen tauschen ihr normales Symbol
beim Hover gegen den Griff aus, ohne den Inhalt einzurücken oder zu bewegen.
Verschachtelte Ebenen rücken je Stufe etwa 18 px ein. Die Zeile erhält bei
Hover eine Fläche mit 5 % `--text`-Mischung in `--sidebar`, als aktives Ziel
8 % plus Schriftgewicht 600. Der Tastaturfokus liegt innerhalb der Zeile.
Das `+` hinter den Tabs der Seitenleiste zeigt sich mit der Maus nur, solange die Tabzeile Zeiger oder Fokus hat (auf
Touchscreens immer, auch auf einem Laptop mit Maus und Touchscreen). Seine Liste hat erst ab sechs Einträgen ein Suchfeld.
Das Menü eines Tabs: Umbenennen, Symbol ändern, Tab löschen; „Tab
zurücksetzen“ (nur Start, Meetings, Chat, nach Rückfrage; hat ein anderes
Gerät den Tab seitdem geändert, auch nur eine Sortierung, setzt es nichts
zurück und fragt erneut); „Tabnamen
ausblenden“ (nur Symbole, im Layout gespeichert), „Alles untereinander
anzeigen“, „Seitenleiste anpassen“; Nach links/rechts. Überschriften von
Favoriten und Zuletzt geöffnet zeigen bei Hover oder Fokus einen Pfeil
(im Seitenbrowser öffnen) und `…`; ein Bereich hat diesen Eintrag in
seinem `…`-Menü. Das Abschnittsmenü der Favoriten beginnt mit „Sortieren“
(Manuell, Zuletzt bearbeitet), die gewählte Option trägt rechts ein
Häkchen. Im Modus „Seitenleiste anpassen“ stehen die Zeilen mit der Maus
31 px auseinander.
Die Aktionen `+` und `…` einer Seitenzeile verwenden auf dem Desktop
`--sidebar-action-size` (20 px), `--action-gap` (2 px; also
`--sidebar-action-gap`) und `--sidebar-action-inset` (8 px). Ihre 20-px-Symbole sitzen mit 5 px
vertikalem Innenabstand in der 30-px-Zeile; jede Aktion erhält ihren eigenen
Hoverzustand, ohne die Zeilenfläche zu färben. Auf groben Zeigegeräten bleiben
die Trefferflächen mindestens 44 px hoch.

Die Tabs oben in der Seitenleiste sind einzelne Knöpfe, so breit wie ihr
Name (8 px Innenabstand seitlich; 28 px hoch, bis 767 px Breite 34 px), ohne
gemeinsamen Rahmen; inaktive Tabs dürfen schrumpfen, im Modus „nur Symbole“
ohne Namen. Der aktive Tab erhält die `--hover`-Fläche und `--text`. Zwischen
Verknüpfungen und Abschnitten liegt in Ruhe nur ein 12-px-Abstand, keine Linie.

Das Zeilenmenü (Rechtsklick) verschiebt, entfernt und begrenzt Zeilen auch
außerhalb des Modus „Seitenleiste anpassen“ (Zeilenmenü oder Link am
Listenende). In diesem Modus wird jeder bearbeitbare Abschnitt eine kompakte
Zeile mit Symbol und Namen; Griff, Einstellungen und × zeigt die aktive Zeile.
„+ Verknüpfung hinzufügen“, „+ Abschnitt hinzufügen“ und eine 1-px-Linie
erscheinen nur hier. „Fertig“ (Hauptknopf unten) beendet den Modus, ebenso
Escape, wenn kein Menü oder Dialog es abfängt. Der Fokus geht beim Betreten
auf „Fertig“; beim Verlassen kehrt er auf „Seitenleiste anpassen“ zurück,
wenn er verloren war.

## Datenbankansichten

Wer die Ansichten bearbeiten darf: Ein Klick auf den gezeigten Ansichts-Tab
öffnet dasselbe Menü wie ein Rechtsklick, unter dem Tab verankert; ein
Doppelklick schließt es und benennt im Tab um. Ein kleiner Pfeil im
gezeigten Tab erscheint beim Hover oder Tastaturfokus; sein Platz bleibt
immer frei, damit der Tab überall gleich breit ist. Das „+“ neben den Tabs
öffnet ein verankertes Popover (360 px): oben ein optionales Namensfeld,
darunter ein Raster mit 4 Spalten, dessen Eintrag die Ansicht sofort anlegt
(ohne Namen heißt sie wie der Typ). Mit der Tastatur geöffnet steht der Fokus
im Namensfeld; ↓ führt ins Raster, ↑ auf dem ersten Typ zurück ins Feld. Am Telefon öffnet das Menü als Sheet und
das Umbenennen als Dialog; nur die Tabellenansicht einer geöffneten
Datenbank (Karten oder Tabelle) legt Ansichten über den Dialog mit Name und
Typ an.

- **Tabellenkopf:** Am Ende stehen „+“ (Eigenschaft hinzufügen) und „…“
  (sichtbare Eigenschaften). „…“ öffnet den Eigenschaften-Chip der
  Werkzeugleiste und erscheint nur, wo diese Leiste da ist (nicht eingebettet,
  nicht in der Telefon-Tabelle), für Bearbeitende und nicht auf Touchscreens
  (dort wäre er schmaler als ein Finger; der Chip bleibt).
- **Menü eines Eintrags** (Rechtsklick): bei einem Eintrag, den man ändern
  darf, auch „Symbol hinzufügen/ändern“; auf einer Tabellenzeile zusätzlich
  „Eigenschaft bearbeiten“ als Untermenü der bearbeitbaren sichtbaren
  Spalten, das die Zelle in der Zeile öffnet. Tastenkürzel stehen rechts im
  Eintrag (`<kbd>`, nicht Teil des Namens, dafür `aria-keyshortcuts`).
- **Tasten einer Tabellenzeile:** Auf der fokussierten Zeile oder ihrem
  Titel dupliziert ⌘D / Strg+D, Entf oder Rücktaste legt sie in den Papierkorb,
  beides mit Rückgängig (eine Kopie, die seitdem jemand geändert hat, auch nur ihren Text, bleibt,
  und eine Meldung sagt es); gehört sie zur Auswahl, gilt es für alle
  ausgewählten, auch die eines „Alle auswählen“, die nicht geladen sind, und
  mit dem Stand beim Auswählen (wie die Leiste der Auswahl).
  In Zellen und Eingabefeldern bleiben die Tasten unberührt.
- **„Neu“** in der Werkzeugleiste ist am Desktop ein geteilter Knopf: links
  ein Eintrag (mit Standardvorlage), der Pfeil rechts bietet die Vorlagen,
  „Leerer Eintrag“ und „Datensatzvorlagen …“.
- **Auswahl- und Mehrfachauswahl-Zellen:** Die Suche heißt „Option wählen
  oder anlegen“, die Liste ist mindestens 240 px breit; „Anlegen“ steht unter
  den passenden Optionen.

- **Heute:** `--today` (#d1453b) füllt im Kalender den Kreis um die
  Tageszahl (weiße Ziffern) und färbt die Heute-Linie der Timeline. Als
  Schrift (Woche/Tag) gilt `--today-ink`, im dunklen Thema heller.
- **Kalenderkopf:** links der Monat, rechts „Abonnieren“ (randloser Knopf),
  ‹ Heute › und ein Optionenknopf. Ansicht, Datumseigenschaft, Öffnen als,
  Wochenenden, Symbole, Titelumbruch, Wochenbeginn, Datum und Zeitzone
  stehen im Popover. Auf dem Telefon steht „Abonnieren“ ebenfalls dort.
- **Monatstag:** Zahl rechts, links ein „+“ (24 px), sichtbar bei Hover
  oder Tastaturfokus, auf Touchscreens immer. Wochenenden haben
  `--surface`, Tage anderer Monate `--bg`.
- **Einträge im Monat:** weiße Karten (28 px, 6 px Radius, 1-px-Ring aus
  `--border`), Titel 14 px/600. Ein mehrtägiger Eintrag ist je Wochenzeile
  ein Balken auf fester Spur; der Titel steht nur am Anfang. Der
  Bearbeiten-Knopf erscheint nur bei feinem Zeiger auf Hover.
- **Board:** Spalten 276 px breit, 12 px Abstand; nach der letzten Spalte
  ein randloses „Neue Gruppe“. Das „…“ einer Gruppe bündelt Gruppen
  bearbeiten, Anzahl ausblenden, Einklappen, Verschieben, Ausblenden und
  die Optionsfarben.
- **Galerie:** gruppiert in Abschnitte mit Kopfzeile (Chip, Anzahl; „…“ und
  „+“ bei Hover). Karten ohne Bild zeigen eine 96 px hohe ruhige Fläche.
  Eine gestrichelte „+ Neu“-Karte schließt jede Galerie oder jeden Abschnitt ab.
- **Liste:** Zeilen 34 px, Titel 14 px/600, Hover `--hover`. Der Stift zum
  Umbenennen erscheint bei Hover oder Fokus; auf Touchscreens fehlt er.
- **Ansichts-Tabs:** am Desktop so viele, wie in die Breite passen, der
  Rest unter „Weitere“. Auf dem Telefon bleibt die scrollbare Leiste.
- Rechte: „+“, Stift, „Neue Gruppe“ und „+ Neu“ nur für Bearbeitende.

## Editor

- **Kleine Fenster statt Dialoge:** Link, „@“ und Formeln öffnen am
  Desktop ein Popover an der Auswahl bzw. am Cursor (ohne Platz darunter
  darüber; passt es auf keine Seite, auf die mit mehr Platz, nur so hoch wie
  dieser, die Liste scrollt). Ein Klick daneben oder Escape schließt es, der Fokus geht in den
  Text zurück. Auf dem Telefon bleiben es Bottom Sheets, Formeln in schmalen
  Fenstern ein Dialog.
- **Link-Popover:** ein Feld „Link einfügen oder Seiten suchen“, darunter die
  zuletzt bearbeiteten Seiten bzw. Treffer; Pfeiltasten und Enter wählen.
  Nur http(s)-, mailto- und relative Adressen (Schema auch in Großbuchstaben,
  gespeichert klein); sonst eine Meldung, das Popover bleibt offen. Sieht die
  Eingabe wie eine Adresse aus („spec.md“), stehen die passenden Seiten
  trotzdem in der Liste, eine Seite mit genau diesem Titel vor der Adresse.
  Enter, das eine IME-Eingabe (Japanisch) abschließt, wählt nichts.
- **„@“-Popover:** leer zeigt es heute und morgen, Personen und fünf Seiten;
  „Neue Seite“ nur, wer im Bereich Seiten anlegen darf (nicht in
  eingebetteten Editoren und im Journal). Rücktaste im leeren Feld schließt es.
- **Datum im Text:** graue Inline-Schrift mit vorangestelltem „@“, ohne
  Rahmen und Fläche.
- **Codeblock:** graue Fläche ohne Rahmen. Sprache, Zeilenumbruch und
  Kopieren schweben oben rechts und erscheinen bei Hover oder Fokus; auf
  Touchgeräten stehen sie immer sichtbar als Zeile über dem Code.
- **Hinweis („/callout“):** heller Kasten mit Emoji links; ein Klick auf das
  Emoji öffnet die Symbolauswahl. Die fünf Hinweisarten findet die Suche.
- **Textmenü kompakt:** „Umwandeln in“ und „…“ öffnen das Blockmenü des
  Blocks; „…“ bringt dort die Ansicht „Formatieren“ mit. Die Farbauswahl
  bleibt nach einer Wahl offen. Blockfarben nennen ihre Art („Rot (Text)“)
  und die zuletzt genutzte steht oben.
- **Blockhinweise** (Tooltips der Griffe) sind dunkel: Fläche `--text`,
  Schrift `--bg`.
- **„/“ ohne Suchtext** zeigt grau „Tippen zum Suchen …“ in der Zeile; nur
  Darstellung, nicht Teil des Dokuments. Gefilterte Zeilen nennen ihre Gruppe.
- **Spalten:** 46 px Abstand, ohne Rahmen; beim Bearbeiten ein schwacher
  Umriss nur bei Hover oder Fokus.
- **Zitat** mit Balken in 80 % `--text`; **Aufklappblock** mit gefülltem
  Dreieck.
- **Tabellen:** neue Tabellen ohne Kopfzeile; Kopfzeile, Kopfspalte und „In
  Datenbank umwandeln“ stehen im Blockmenü (nur beim Bearbeiten).
- **Bildleiste:** Kommentar, Beschriftung, Zuschneiden, Markieren,
  Herunterladen, Vergrößern und „…“ (Ersetzen, Duplizieren, Drehen).
  Größengriffe sind graue Pillen innen am linken und rechten Rand; sie
  mischen festes Schwarz, weil sie über dem Bild liegen.

## Logo

- **Bildmarke:** eine massive Planfläche oben, darunter zwei Ebenen, die
  nach unten „auslaufen“ (Deckkraft 100 % → 72 % → 42 %), weiß auf einer
  abgerundeten Kachel mit Verlauf `#4146e6 → #6a3fe0`. Weiterentwicklung der
  bisherigen Ebenen-Marke.
- **Wortmarke:** `K-Note`, Instrument Sans, Gewicht
  ~620, Laufweite `-0.035em`.
- Quelle: `modules/ui/ui/brand-mark.tsx` (React) und `public/icon.svg`
  (Favicon, in `app/layout.tsx` eingetragen; keine `app/icon.*`-Datei, sie
  würde mit `public/icon.svg` kollidieren). Die PNGs (`public/icons/*`,
  `desktop/build/icon.png`) werden aus derselben SVG gerendert; das
  Apple-Touch-Icon ist randlos (iOS rundet selbst), das Desktop-Icon hat
  100 px Rand auf 1024 px.
- Mindestgröße 16 px; keine Umfärbung, keine Schatten außer dem
  eingebauten weichen Kachelschatten (`.brand-mark`).

## Form und Tiefe

- Die Scrollleiste misst in beiden Richtungen 12 px (`--scrollbar-size`).
  Der sichtbare Griff misst 8 px mit je 2 px Luft (`--scrollbar-inset`).
  Der abgerundete Griff verwendet die Tokens
  `--scrollbar-thumb`, `--scrollbar-thumb-hover` und `--scrollbar-thumb-active`.
  Die Spur bleibt transparent, ohne Rahmen oder Pfeile. In Firefox gilt
  die native schmale Breite, bei erzwungenen Farben die Systemdarstellung.

- `--radius-control` (7 px, Tailwind `rounded-control`) gilt für Knöpfe,
  Felder, Tabs, Menüeinträge, Chips und Tags. Avatare, Statuspunkte und
  Schalter behalten ihre runde Form.
- `--radius` (10 px) für Karten und Menüs. Dialoge haben 12 px Eckenradius
  und 20 px Innenabstand. Menüeinträge sind mindestens 32 px hoch, auf
  Touchscreens mindestens 44 px. Menüs und Dialoge nutzen `--popover-bg`.
- Linien vor Schatten. Schatten (`--shadow`) nur für schwebende Ebenen:
  Menüs, Dialoge, Popover, gezogene Elemente. Warm getönt, nie grau-blau.

## Zustände

Jedes Bedienelement (Knopf, Symbolknopf, Chip, Listenzeile, Menüeintrag,
Tab) zeigt dieselben Zustände (#1354):

| Zustand | So sieht er aus |
| --- | --- |
| Fokus (Tastatur) | `:focus-visible` mit `outline: 2px solid var(--blue)`; der Abstand (`outline-offset`) passt sich an, in Listen und Tabs nach innen (`-2px`). Nicht `--focus-border` oder `--focus-ring`: die sind für den Rahmen und Schein von Eingabefeldern und auf Knöpfen kaum zu sehen. Ausnahmen nur auf dunklen Flächen (Anruf, Bildschirm-Bühne) |
| Hover | `--hover`-Fläche, nur in `@media (hover: hover)` |
| Gedrückt | Maus: `scale: 0.98`; Finger: `data-pressing` (`modules/ui/ui/touch-feedback.tsx`) |
| Deaktiviert | `opacity: var(--disabled-opacity)` (0,45), Zeiger `not-allowed` |

## Bewegung

- Dauer nur aus den Tokens `--motion-fast` (100 ms: Hover, Farben,
  Einblenden kleiner Teile), `--motion-base` (150 ms: Zustände, Aufklappen,
  Dialoge) und `--motion-slow` (200 ms: Seitenleisten, Paneele). Die Stufe
  „Animationen: Reduziert“ kürzt sie, „Aus“ und `prefers-reduced-motion`
  schalten sie ab. Feste Werte nur für Gesten, Ziehen und
  Fortschrittsanzeigen, die an Skript-Zeiten hängen.
- Kurven: `--ease-out` für Übergänge (`transition`), `--ease-standard` für
  Öffnen und Schließen (`animation`), `--ease-spring` (leichtes Nachfedern)
  nur bei Erscheinen und Markenmomenten, nie in Menüs und Dialogen.
- **Board-Karten** heben sich beim Ziehen ab: eine leicht gekippte Kopie
  (3°, weicher Schatten) folgt dem Zeiger, das Original bleibt als blasser
  Platzhalter stehen, und die Zielspalte öffnet gleitend eine Lücke. Beim
  Loslassen setzt sich die Kopie in die Lücke, die echte Karte übernimmt
  nahtlos. Das Layout ändert sich während des Ziehens nicht (nur
  Verschiebungen per `translate`), Treffer werden gegen die Positionen vom
  Ziehbeginn gerechnet – so springt nichts (`modules/databases/ui/board-card-drag.ts`).
- **Blöcke, Listen und Tabellen** zeigen beim Ziehen eine Einfügelinie;
  erst nach dem Loslassen gleitet das Element an die neue Stelle, die
  Blockgriffe gleiten in derselben Animation mit.
- **Menüs und Popover** öffnen in 200 ms (`--motion-menu`) mit
  Einblenden und `--motion-scale`; reduzierte Bewegung: 70 ms, ohne Skalierung.
- **Kalendermonat:** der neue Monat gleitet 16 px von der Seite herein,
  aus der er kommt. Bewegung „reduziert“: nur kurzes Einblenden; „aus“ oder
  `prefers-reduced-motion`: keine Animation.
- Animationen mit `fill-mode: both` und `transform` nie auf Vorfahren von
  `position: fixed`-Elementen (Vollbild, Popover) – dafür `backwards`.
- `prefers-reduced-motion` schaltet Bewegung ab; Zustandswechsel bleiben
  sichtbar.

## Seitenkopf

Ab 768 px Breite zeigt die obere Leiste einer Seite „Bearbeitet …“,
Teilen, Link kopieren, Stern und „…“. Von diesen Aktionen bleibt unter
768 px nur „…“. Teilen
öffnet ein verankertes Popover (`modules/ui/ui/anchored-panel.tsx`), auf
dem Telefon ein Bottom Sheet; der Fokus springt erst nach der Platzierung
hinein, Escape gibt ihn an den Auslöser zurück. Über 600 px ist das
Seitenmenü „…“ eine flache, durchsuchbare Liste mit dem Untermenü
„Darstellung & Layout“; bis 600 px öffnet es als Bottom Sheet ohne Suche,
Darstellung und Layout stehen dort als Abschnitt. Über dem Titel erscheint
bei Hover eine Zeile mit Symbol, Cover und Kommentar hinzufügen; auf
Touchscreens bleibt sie sichtbar, umbrochene Zeilen halten 12 px Abstand,
damit sich die 44-px-Trefferflächen nicht überlappen.

## Komponentenregeln (Kurzform)

- **Knöpfe:** `.button` neutral mit Rahmen; `.button.primary` Akzentfläche
  mit `--on-accent`, Hover `--accent-strong`. Pro Bereich höchstens ein
  Hauptknopf. Hover-Regeln stehen in `@media (hover: hover)`, sonst bleibt
  der Hover-Zustand nach dem Tippen hängen (iOS).
- **Auswahllisten:** `modules/ui/ui/select.tsx` – natives `<select>` bleibt
  als unsichtbare Basis (Tastatur, Screenreader, Tests), die Liste wird
  gestaltet darüber gerendert.
- **Symbole:** Phosphor Icons, Stärke „regular“, 16–20 px in der
  Oberfläche.
- **Aktiver Tab** außerhalb der Seitenleiste: `--blue-light`-Fläche plus
  Akzentschrift.
- **Leere Zustände und Skelette** nutzen `--surface`/`--hover`, keine
  eigenen Grautöne.
- **Tastenkürzel in Tooltips** immer über `useKeyboardHints().suffix(…)`
  (`modules/ui/keyboard-hints.ts`): `t("Schließen", "Close") + keyHints.suffix("Escape")`
  ergibt „Schließen (Esc)“, auf dem Mac „(⌘ G)“, sonst „(Ctrl + G)“, und
  auf Touch-Geräten nichts. Nie „(Strg/⌘+G)“ von Hand in den Text, nie in
  `aria-label`.

## Wörter

Dasselbe Ding heißt überall gleich (#1354). Texte stehen deutsch und
englisch nebeneinander (`t("…", "…")`), deutsch in der Du-Form.

| Deutsch | English | Wofür |
| --- | --- | --- |
| Seite | page | alles im Seitenbaum, gleich welcher Art |
| Dokument | document | nur die Seitenart mit Fließtext |
| Datenbank | database | die Seitenart mit Einträgen; **Tabelle** / table nur für die Ansicht und den Tabellenblock |
| Eintrag | record | eine Zeile einer Datenbank |
| Unterseite | sub-page | |
| Arbeitsbereich | workspace | |
| Bereich | space | |
| Papierkorb | trash | |
| Tag | tag | der Tag, die Tags (nicht „Schlagwort“) |
| Symbol | icon | auch „Seitensymbol“ (nicht „Icon“) |
| E-Mail | e-mail | |
| Checkbox | checkbox | der Eigenschaftstyp (nicht „Kontrollkästchen“) |
| URL | URL | der Eigenschaftstyp (nicht „Webadresse“) |
| erstellen | create | etwas Neues machen: „Seite erstellen“, „Konto erstellt“ (nicht „anlegen“) |
| löschen | delete | das Ding ist danach weg (Seite, Eintrag, Kommentar, Regel, Datei) |
| entfernen | remove | das Ding bleibt, nur seine Verknüpfung, Zuordnung oder sein Platz hier geht (Tag von einer Seite, Link aus dem Text, Person aus einer Gruppe, Eigenschaft aus einer Ansicht, Filter); auch das Entfernen eines Kommentars durch die Moderation, das einen Platzhalter stehen lässt |

- Englische Knöpfe und Menüeinträge in Satzschreibung: „New page“, nicht
  „New Page“.
- Auslassungspunkte „…“ (ein Zeichen) mit Leerzeichen davor, in beiden
  Sprachen: „Suchen …“, „Upload file …“ – an Einträgen, die erst einen
  Dialog öffnen, und in Platzhaltern. Ohne Leerzeichen nur, wo ein Wort
  gekürzt ist („Adresse {0}…“) oder ein fremdes Menü zitiert wird (macOS
  „Settings…“).

## Leere Seite und neue Seite

- **Neue Seite** in der Seitenleiste erstellt sofort eine Seite ohne Titel
  und setzt den Cursor in den Titel; Umschalt-Klick öffnet die Auswahl
  (Art, Bereich, Vorlage).
- **Start-Chips** unter dem Text einer leeren Seite: Pillen (32 px hoch,
  Radius 16 px, `--hover`-Fläche, Hover und geöffnet
  `--sidebar-list-active`), 48 px Abstand nach oben, 8 px dazwischen,
  darüber eine gedämpfte Beschriftung in `--text-sm`. „Mehr“ öffnet ein
  Dropdown nach oben (mind. 200 px breit). Sichtbar nur, solange die Seite
  leer ist und keine Unterseiten hat; ein deaktivierter Chip ist zu 60 %
  deckend.
