# Flowplan – Designsystem „Papier und Tinte“

Verbindliche Gestaltungsregeln für Flowplan. Produktkontext steht in
[PRODUCT.md](PRODUCT.md). Die Tokens leben in `app/globals.css` (`:root` und
`[data-theme="dark"]`); diese Datei erklärt, was sie bedeuten und wann man
sie nimmt.

## Idee

Flowplan ist ein Werkzeug, in dem man stundenlang arbeitet. Die Oberfläche
ist deshalb **warmes Papier mit dunkler Tinte**: ruhige, leicht gelbliche
Neutraltöne statt kaltem Weiß und Grau, ein einziger kräftiger
**Ultramarin**-Akzent für Handlungen und Auswahl, und ein kleiner
**Signalton** (Orange) für seltene, persönliche Momente. Ausdruck entsteht an
den Eingängen (Anmeldung, Startseite) und in präzisen Details – nicht in
Dekoration, die beim Arbeiten stört.

## Farben

| Token | Hell | Dunkel | Verwendung |
| --- | --- | --- | --- |
| `--bg` | `#fcfbf8` | `#16151b` | Seitenfläche, Karten, Editor |
| `--surface` | `#f6f4ef` | `#1d1c23` | abgesetzte Flächen, Tabellenköpfe, Anmeldung |
| `--sidebar` | `#f3f1eb` | `#121117` | Seitenleiste |
| `--hover` | `#ebe8e0` | `#29272f` | Hover- und gedrückte Zustände |
| `--border` | `#e4e0d6` | `#2e2c35` | Linien, Rahmen |
| `--text` | `#1d1c22` | `#ecebf1` | Fließtext, Titel |
| `--secondary` | `#5e5a66` | `#b3afbd` | Beschreibungen, sekundäre Beschriftung |
| `--muted` | `#696572` | `#9995a3` | Metadaten, Platzhalter (4,5:1 auch auf `--hover` und `--blue-light`) |
| `--blue` (Akzent) | `#3b3fd8` | `#959bff` | Hauptknöpfe, Auswahl, Links, Fokus |
| `--blue-light` | `#ecebfc` | `#2a2a55` | aktive Einträge, Hinweisflächen |
| `--accent-strong` | `#2c2fb5` | `#b9bcff` | Akzent auf Akzentflächen, Hover des Hauptknopfs |
| `--on-accent` | `#ffffff` | `#121117` | Schrift/Symbol auf `--blue` |
| `--focus-border` | `#6a7bc9` | `#9fb3ff` | Rahmen eines Eingabefelds mit Fokus (3:1 auf jeder Fläche und gegen `--border`); Akzentthemen leiten ihn ab (`lib/workspace-theme.ts`) |
| `--signal` | `#f0663a` | `#ff8a5c` | nur Markenmomente (Punkt der Begrüßung) |
| `--danger` | `#b42318` | `#ff8f96` | Fehlertexte, Pflicht-`*`, rote Schrift destruktiver Aktionen, „voll“ bei Speicher und Kontingent |
| `--danger-solid` | `#b42318` | `#c62f33` | gefüllte destruktive Knöpfe (`.button.danger-solid`), Schrift `--on-danger` (weiß) |
| `--danger-soft` / `--danger-border` | `#fdecea` / `#e3b3b4` | `#3a2224` / `#7a3a3c` | getönte Warnflächen und ihre Rahmen |
| `--ok` | `#3f6d52` | `#a8d8b9` | Erfolg und „in Ordnung“ als Schrift oder kleine Marke: gespeichert, verbunden, Ziel erreicht |
| `--warn` | `#bf6a17` | `#e8a35a` | „fast voll“ als Fläche: Balken und Ringe von Speicher, Kontingent und KI-Nutzung ab 80 % (mindestens 3:1 auf `--surface` und der `--hover`-Spur); keine Schrift |

Regeln:

- **Ein Akzent.** Ultramarin ist die einzige Handlungsfarbe. Der Tokenname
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
| `--font-display` | **Instrument Serif** (400, kursiv) | nur Markenmomente: Anmeldung, Begrüßung der Startseite |
| `--font-mono` | **JetBrains Mono** (100–800) | Code, Tastenkürzel, Monospace-Seiten |

Regeln:

- Grundgröße 14 px, Überschriften mit leicht negativer Laufweite
  (`-0.018em`, Seitentitel `-0.028em`, Gewicht 650).
- Die Serifenschrift erscheint **nur an Eingängen**, nie in Menüs, Tabellen
  oder Dialogen. Sie ist Stimme, keine Arbeitsschrift. Auch große Zahlen
  (Kennzahlen, Zeiten, Ergebnisse) stehen in `--font-ui`, Gewicht 600.
- Zahlen, die verglichen werden (Tabellen, Zähler, Timer, Statistiken),
  nutzen `font-variant-numeric: tabular-nums`.
- Die Seitenoption „Serif“ im Editor bleibt Georgia (Lesetext des Nutzers,
  kein Markenelement).

## Skala

Gleiche Elemente sehen gleich aus (#1354). Neue Regeln in `app/*.css`
nehmen die Stufen aus `app/globals.css`, keine festen px-Werte:

| Was | Tokens |
| --- | --- |
| Schriftgrößen | `--text-xs` 11 · `--text-sm` 12 · `--text-md` 13 · `--text-base` 14 · `--text-lg` 16 · `--text-xl` 20 px (auf dem Telefon xs/sm 14, md/base 15) |
| Ecken | `--radius-xs` 4 · `--radius-sm` 6 · `--radius-md` 8 · `--radius-lg` 12 px · `--radius-full` |
| Höhen von Bedienelementen | `--control-sm` 28 · `--control-md` 32 · `--control-lg` 36 px, Touch `--control-touch` 44 px |
| Abstände | `--space-1` … `--space-8` (4 … 32 px in 4er-Schritten) |
| Große Zahlen und Titel | `--display-sm` 24 · `--display-md` 28 · `--display-lg` 34 · `--display-xl` 42 px (überall gleich) |
| Zahlen in Zählern | `--badge-text` 10 px (wächst auf dem Telefon nicht mit) |
| Farben | nur Tokens (siehe oben); Zustände `--danger*`, `--warn*`, `--ok*`; Farben, die in Hell und Dunkel gleich bleiben (Papier, Zeichnungen, Code, dunkle Bühnen, Schatten), aus `app/palette.css` |

`tests/css-scale.test.ts` zählt feste px-Ecken, px-Schriftgrößen und
Hex-Farben pro Datei; bestehende Stellen stehen in
`tests/fixtures/css-scale-allowlist.json`, und diese Liste darf nur
kleiner werden. Dort bleiben nur Größen, die nicht mitwachsen dürfen:
Inhalte auf dem Whiteboard (Maße des Boards), Überschriften im Dokument
(eigene Skala mit `--text-scale`), Miniaturen und der Druck, dazu die
Standardwerte in `var(--accent, #…)`.

## Logo

- **Bildmarke:** eine massive Planfläche oben, darunter zwei Ebenen, die
  nach unten „auslaufen“ (Deckkraft 100 % → 72 % → 42 %), weiß auf einer
  abgerundeten Kachel mit Verlauf `#4146e6 → #6a3fe0`. Weiterentwicklung der
  bisherigen Ebenen-Marke.
- **Wortmarke:** `flowplan` klein geschrieben, Instrument Sans, Gewicht
  ~620, Laufweite `-0.035em`.
- Quelle: `components/brand-mark.tsx` (React) und `public/icon.svg`
  (Favicon, in `app/layout.tsx` eingetragen; keine `app/icon.*`-Datei, sie
  würde mit `public/icon.svg` kollidieren). Die PNGs (`public/icons/*`,
  `desktop/build/icon.png`) werden aus derselben SVG gerendert; das
  Apple-Touch-Icon ist randlos (iOS rundet selbst), das Desktop-Icon hat
  100 px Rand auf 1024 px.
- Mindestgröße 16 px; keine Umfärbung, keine Schatten außer dem
  eingebauten weichen Kachelschatten (`.brand-mark`).

## Form und Tiefe

- Ecken nur aus der Skala (#1354): `--radius-xs` 4 px (Tags, Inline-Code),
  `--radius-sm` 6 px (alle Knöpfe, auch die großen der Anmeldung; Chips),
  `--radius-md` 8 px (Felder, Karten), `--radius-lg` 12 px (Dialoge,
  Popover, große Karten), `--radius-full` (Pillen, runde Knöpfe). Die
  Anmeldekarte bleibt runder (16–17 px).
- Linien vor Schatten. Schatten (`--shadow`) nur für schwebende Ebenen:
  Menüs, Dialoge, Popover, gezogene Elemente. Warm getönt, nie grau-blau.

## Zustände

Jedes Bedienelement (Knopf, Symbolknopf, Chip, Listenzeile, Menüeintrag,
Tab) zeigt dieselben Zustände (#1354):

| Zustand | So sieht er aus |
| --- | --- |
| Fokus (Tastatur) | `:focus-visible` mit `outline: 2px solid var(--blue)`; der Abstand (`outline-offset`) passt sich an, in Listen und Tabs nach innen (`-2px`). Nicht `--focus-border` oder `--focus-ring`: die sind für den Rahmen und Schein von Eingabefeldern und auf Knöpfen kaum zu sehen. Auswahlfelder (`.fp-select`) haben keinen Textcursor und bekommen deshalb mit der Tastatur auch den Ring; liegt ein unsichtbares Feld über seinem Label (`.segmented`), zeigt das Label ihn. Ausnahmen nur auf dunklen Flächen (Anruf, Bildschirm-Bühne) |
| Hover | `--hover`-Fläche, nur in `@media (hover: hover)` |
| Gedrückt | Maus: `scale: 0.98`; Finger: `data-pressing` (`components/touch-feedback.tsx`) |
| Deaktiviert | `opacity: var(--disabled-opacity)` (0,45), Zeiger `not-allowed` |
| Schalter aus | Rand und Knopf in `--muted` auf `--hover`; an: `--blue` mit Knopf in `--bg` |
| Kontrastthemen | `app/forced-colors.css` (`forced-colors: active`): Fokus, Gewähltes, Schalter und Farbfelder in Systemfarben; Neues, das nur Hintergrund oder Schatten zeigt, kommt dort dazu |

Gemeinsame Bausteine statt eigener Lösungen: Pfeiltasten, Pos1, Ende und ein
Tab-Halt in Gruppen aus Radios und Tabs (`components/choice-keys.ts`),
Hochladen als echter Knopf (`components/file-button.tsx`), Namen der Farben
der eigenen Paletten (`lib/color-names.ts`). Ein Umschalter behält seinen
Namen und hat `aria-pressed`, oder er wechselt den Namen und hat keins.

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
  Ziehbeginn gerechnet – so springt nichts (`components/board-card-drag.ts`).
- **Blöcke, Listen und Tabellen** zeigen beim Ziehen eine Einfügelinie;
  erst nach dem Loslassen gleitet das Element an die neue Stelle, die
  Blockgriffe gleiten in derselben Animation mit.
- Animationen mit `fill-mode: both` und `transform` nie auf Vorfahren von
  `position: fixed`-Elementen (Vollbild, Popover) – dafür `backwards`.
- `prefers-reduced-motion` schaltet Bewegung ab; Zustandswechsel bleiben
  sichtbar.

## Komponentenregeln (Kurzform)

- **Knöpfe:** `.button` neutral mit Rahmen; `.button.primary` Akzentfläche
  mit `--on-accent`, Hover `--accent-strong`. Pro Bereich höchstens ein
  Hauptknopf. Hover-Regeln stehen in `@media (hover: hover)`, sonst bleibt
  der Hover-Zustand nach dem Tippen hängen (iOS).
- **Auswahllisten:** `components/select.tsx` – natives `<select>` bleibt
  als unsichtbare Basis (Tastatur, Screenreader, Tests), die Liste wird
  gestaltet darüber gerendert.
- **Symbole:** Phosphor Icons, Stärke „regular“, 16–20 px in der
  Oberfläche.
- **Aktiver Eintrag** in Listen und der Seitenleiste (`ListRow`, #1354):
  ruhiges Grau (`--hover`-Fläche, Textfarbe, Gewicht 500), kein Akzent; in
  Tabs weiter `--blue-light`-Fläche plus Akzentschrift.
- **Seitenleiste** (#1354, `app/sidebar.css`): oben **Neue Seite** (Hauptknopf mit
  ⌘N) und das Suchfeld mit ⌘K; Abschnittstitel in kleinen Großbuchstaben
  (`SectionHeader`), + und … erst beim Zeigen; Zähler rechtsbündig und
  gedämpft (`CountBadge`, Ungelesenes hervorgehoben); im Seitenbaum eine
  feine Führungslinie je Ebene.
- **Leere Zustände und Skelette** nutzen `--surface`/`--hover`, keine
  eigenen Grautöne.
- **Warten** hat ein Zeichen je Sache: Was eine Fläche füllt, hat ein Skelett
  in seiner Form (`components/skeleton.tsx`, `page-skeleton.tsx`; die Balken
  erscheinen erst nach 150 ms, schon bekannte Titel stehen als Text). Was
  nach einem Klick nachlädt und keinen Platz hat (Dialog, Panel, Werkzeug),
  zeigt nach 300 ms die Linie am oberen Rand (`components/progress-line.tsx`),
  über `loadView()` von selbst. Auffrischen im Hintergrund zeigt nichts.
- **Tastenkürzel in Tooltips** immer über `useKeyboardHints().suffix(…)`
  (`lib/keyboard-hints.ts`): `t("Schließen", "Close") + keyHints.suffix("Escape")`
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
| Benachrichtigung | notification | was Flowplan meldet (nicht „Mitteilung“; so heißt nur die Seite in den Systemeinstellungen von macOS und iOS) |
| Konto sperren, gesperrt | block account, blocked | die Administration lässt ein Konto nicht mehr hinein (nicht „deaktiviert“, „stillgelegt“, disabled, suspended) |
| in den Papierkorb (legen) | move to trash | das Ding lässt sich wiederherstellen: Seite, Eintrag, Bereich, Datei. Eintrag im Menü, Frage, Bestätigung und Meldung sagen es gleich, nie „löschen“ |
| löschen | delete | das Ding ist danach weg (Kommentar, Regel, Ansicht, Eigenschaft); aus dem Papierkorb heraus „endgültig löschen“ |
| entfernen | remove | das Ding bleibt, nur seine Verknüpfung, Zuordnung oder sein Platz hier geht (Tag von einer Seite, Link aus dem Text, Person aus einer Gruppe, Eigenschaft aus einer Ansicht, Filter); auch das Entfernen eines Kommentars durch die Moderation, das einen Platzhalter stehen lässt |

- Englische Knöpfe und Menüeinträge in Satzschreibung: „New page“, nicht
  „New Page“.
- Auslassungspunkte „…“ (ein Zeichen) mit Leerzeichen davor, in beiden
  Sprachen: „Suchen …“, „Upload file …“ – an Einträgen, die erst einen
  Dialog öffnen, und in Platzhaltern. Ohne Leerzeichen nur, wo ein Wort
  gekürzt ist („Adresse {0}…“) oder ein fremdes Menü zitiert wird (macOS
  „Settings…“).
