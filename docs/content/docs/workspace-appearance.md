---
keywords: Erscheinungsbild, Themes, Logo, Farben, Schrift, Branding, automatische Links, Druckvorlage
new: druckvorlagen 2026-11-12, themes 2026-12-20
---

# Arbeitsbereich gestalten

Name, Symbol, Farben und Schrift eines Arbeitsbereichs, automatische Links für wiederkehrende Begriffe und eigene Druckvorlagen – eingestellt von den Eigentümern.

## Erscheinungsbild

Eigentümer geben dem Arbeitsbereich unter **Einstellungen → Erscheinungsbild** ein eigenes Aussehen, etwa in den Farben und Schriften eurer Organisation. Es gilt für alle Mitglieder und Gäste, sobald dieser Arbeitsbereich offen ist – beim Wechsel in einen anderen wechselt auch das Aussehen –, und ebenso für seine [veröffentlichten Seiten](/publishing) und [Formulare](/forms). Zwei Vorschaukarten zeigen die Änderungen hell und dunkel, bevor du speicherst; **Auf Standard zurücksetzen** stellt Flowplans eigenes Aussehen wieder her.

- **Akzentfarbe**: eine Farbe aus der Auswahl oder eine eigene. Daraus leitet Flowplan die Farben für Links, Schaltflächen, Auswahl und Markierungen ab, getrennt für den hellen und den dunklen Modus. Damit Text auf der Farbe und die Farbe als Text gut lesbar bleiben (mindestens 4,5 : 1 nach WCAG), dunkelt Flowplan eine zu helle Farbe ab (im dunklen Modus hellt es eine zu dunkle auf) und zeigt dir, welche Farbe tatsächlich verwendet wird. Die Akzentfarbe färbt auch das Flowplan-Logo in der Seitenleiste, das Symbol im Browser-Tab, die Kachel des Arbeitsbereichs, die Profilbilder mit Initialen (die Initialen sind automatisch weiß oder dunkel, je nachdem, was besser lesbar ist) und Abzeichen wie „E-Mail-Konto“ unter Einstellungen → Konto & Sicherheit. {since=0.9.6} Diagramme mit nur einer Farbe – Verlaufslinien, Diagramme mit einer Reihe, Speicherringe und Balken – zeichnet Flowplan ebenfalls in der Akzentfarbe, in der lesbaren Fassung für Hell und Dunkel. {since=0.12.1} Farben mit Bedeutung – Warnungen, Fehler, Hinweis-Kästen, Tag-Farben und Diagramme mit mehreren Reihen, deren Farben für Farbenblindheit geprüft sind – bleiben, wie sie sind; die Anmeldeseite und die Symbole installierter Apps bleiben im Flowplan-Blau, solange die Instanz kein [eigenes Branding](#branding-der-instanz) hat.
- **Logo-Farbe**: Standard ist **Folgt dem Akzent**. Wählst du eine eigene Farbe, färbt sie nur das Logo oben in der Seitenleiste und das Symbol im Browser-Tab; alles andere behält die Akzentfarbe. Das Zeichen im Logo wird automatisch weiß oder dunkel, je nachdem, was besser lesbar ist. {since=0.12.1}
- **Logo und Symbol**: ein eigenes Logo (SVG, PNG oder WebP bis 1 MB) und ein quadratisches Symbol (SVG oder PNG/WebP ab 512 × 512 Pixel, bis 2 MB). Das Logo ersetzt Flowplans Zeichen oben in der Seitenleiste und steht im Kopf der [geteilten Links und Veröffentlichungen](/publishing) des Arbeitsbereichs; das Symbol ist das Symbol im Browser-Tab, solange der Arbeitsbereich offen ist, und auf seinen geteilten Seiten. In Link-Vorschauen nennt Flowplan den Arbeitsbereich und zeigt das Symbol, wenn die Seite kein Titelbild hat. Ein eigenes Logo oder Favicon einer Veröffentlichung geht vor. Der Hinweis „Mit Flowplan veröffentlicht“ bleibt im Fuß. {since=0.15.0}
- **Hintergrund**: Standard (warm), Neutral, Kühl oder Sepia – jeweils mit passender dunkler Fassung. Freie Hintergrundfarben gibt es nicht, damit Texte überall lesbar bleiben.
- **Schriften**: je eine für die Oberfläche, für große Überschriften und für Code. Zur Wahl stehen Flowplans eigene Schriften, die Systemschrift und rund fünfzehn weitere, darunter Inter, Atkinson Hyperlegible Next, IBM Plex, Source Sans/Serif/Code, Lora, Literata, Merriweather, EB Garamond und Fira Code. Alle liegen auf deinem Flowplan-Server: Der Browser lädt nur die gewählten, und keine Anfrage geht an einen fremden Schriftdienst. Seiten, deren Schrift auf Serif gewechselt wurde, verwenden die Überschriftenschrift.
- **Eigene Schriften**: Eine Hausschrift lässt sich als WOFF2, WOFF, TTF oder OTF hochladen (bis 5 MB, bis zu 20 je Arbeitsbereich) und dann für jeden der drei Bereiche wählen. Sie zählt zum [Speicherkontingent](/workspaces-and-permissions#speicherkontingent) des Arbeitsbereichs und wird mit ihm gelöscht. Lade nur Schriften hoch, deren Lizenz die Nutzung im Web erlaubt.

Hell oder dunkel wählt weiterhin jede Person selbst. Unter **Einstellungen → Darstellung & Sprache → Darstellung in Arbeitsbereichen** wählst du, welches Aussehen du siehst: das des **Arbeitsbereichs** (Standard), Flowplans eigenes (**Flowplan**) oder deine **Eigene**. Das gilt für dein Konto in allen Arbeitsbereichen und auf allen Geräten.

{since=0.17.1} Siehst du das Erscheinungsbild selbst nicht, weil für dich ein Theme, Flowplans Aussehen oder eigene Farben gelten, steht das oben unter **Einstellungen → Erscheinungsbild**; **Für mich anzeigen** wechselt zurück.

**Eigene Farben:** Mit **Eigene** wählst du deine Akzentfarbe – aus derselben Auswahl wie oben oder mit **Eigene Farbe** – und deinen Hintergrund. Sie ersetzen Akzentfarbe, Hintergrund, Schriften und Logo-Farbe jedes Arbeitsbereichs, nur für dich; das Logo folgt deinem Akzent, und Flowplan passt die Farbe für Hell und Dunkel genauso an die Lesbarkeit an wie die eines Arbeitsbereichs. Deine **Schriftart** bleibt. Andere Mitglieder, veröffentlichte Seiten und Formulare sehen weiter das Aussehen des Arbeitsbereichs. Wechselst du zurück, bleiben deine Farben für später gespeichert. {since=0.12.4}

**Eigene Schrift:** Unter **Einstellungen → Darstellung & Sprache → Schriftart** wählst du für dich eine andere Schrift für Menüs, Texte und Seiten – die Systemschrift oder eine der mitgelieferten Schriften, serifenlos oder mit Serifen. Große Überschriften, Code und Seiten in Serif oder Mono behalten ihre Schrift. **Standard** ist die Schrift des Arbeitsbereichs oder Flowplans eigene. Die Wahl gilt nur für dich, auf allen Geräten und in den Apps; andere, veröffentlichte Seiten und Formulare sehen weiter die Schrift des Arbeitsbereichs. {since=0.11.5}

**Textgröße:** Unter **Einstellungen → Darstellung & Sprache → Textgröße** wählst du, wie groß du den Text von Seiten, Einträgen und Kommentaren liest: **Klein**, **Normal** (Standard), **Groß** oder **Sehr groß**. Überschriften, Code und Bildunterschriften wachsen mit, der Zeilenabstand passt sich an. Die Wahl gilt nur für dich, auf allen Geräten und in den Apps – Seiten, die du teilst oder veröffentlichst, sehen andere unverändert, und gedruckt wird in normaler Größe. {since=0.13.2}

{since=0.17.0} **Groß** und **Sehr groß** vergrößern auch Seitenleiste, Menüs, Symbolleisten, Tabellen und Dialoge. Auf dem Telefon wachsen sie höchstens um eine Stufe; was auf einem Whiteboard oder in einem Notizbuch liegt, behält seine Größe, damit es für alle gleich aussieht.

{since=0.16.1} In den Apps für iPhone, iPad und Android folgt derselbe Text zusätzlich der **Schriftgröße des Systems**, bis 150 %. Beides zusammen wird nie größer als 150 %.

**Ecken:** Unter **Einstellungen → Darstellung & Sprache → Ecken** legst du fest, wie rund die Ecken in ganz Flowplan sind – Knöpfe, Felder, Karten, Menüs, Dialoge und die Einstellungen gleichermaßen. Drei Kacheln zeigen je eine Ecke: **Eckig** (kantig wie der Fensterrahmen), **Mittel** (Standard) und **Rund**. Die Wahl wirkt sofort; Pillen und Profilbilder bleiben rund. Sie gilt für dein Konto auf allen Geräten. {since=0.16.0}

Eigenes CSS ist bewusst nicht möglich: Mit CSS ließen sich Inhalte unbemerkt nach außen schicken, und es würde bei Updates der App brechen.

Das Aussehen und die hochgeladenen Schriften stecken im [Inhaltsarchiv](/import-export-versions#inhaltsarchiv) des Arbeitsbereichs. Beim Import übernimmt es ein Eigentümer in einen Arbeitsbereich, der noch Flowplans eigenes Aussehen hat; ein schon gewähltes Aussehen bleibt.

Fertige Erscheinungsbilder, auch mit Schriften, findest du im [Flowplan Marketplace](https://marketplace.flowplan.org).

## Themes {since=0.16.0}

Ein **Theme** legt das Aussehen der ganzen Oberfläche fest: Farben für Hell und Dunkel, die drei Schriften, Schriftgrößen, Dichte, Ecken und Abstände – und einige feste **Aufbau-Schalter**, etwa wie die Seitenleiste aussieht. Eigenes CSS oder Code enthält ein Theme nie. Du findest die Themes unter **Einstellungen → Darstellung & Sprache → Themes**.

Mit Flowplan kommen vier Themes:

| Theme | Aussehen |
| --- | --- |
| **Flowplan** | Flowplans eigenes Aussehen (Standard); hier gilt das Erscheinungsbild des Arbeitsbereichs von oben |
| **Klar** | weißes Blatt, ein Blau, große ruhige Schrift, eine schlichte Seitenleiste, die Systemschrift und Werkzeuge erst bei Bedarf |
| **Lagune** | kühle, helle Flächen, ein frisches Cyan, die Systemschrift, schwebende Formatierung |
| **Atelier** | fast schwarzweiß mit klarem Blau, Inter in 15 px und runde Panels |

Klar, Lagune und Atelier sind von Notion, AppFlowy und AFFiNE inspiriert; übernommen sind nur Farben, Größen und Ideen.

**Wer welches Theme sieht:** Eigentümer wählen unter **Standard des Arbeitsbereichs** das Theme für alle, die kein eigenes gewählt haben. Unter **Dein Theme** oder gleich in der [Einführung](/settings#die-einfuehrung) {since=0.17.0} wählst du eines für dich, in allen Arbeitsbereichen und auf allen Geräten; **Wie der Arbeitsbereich** folgt wieder dem Standard. Hell oder dunkel, deine Schriftart, deine Textgröße und deine Ecken bleiben deine Wahl. Admins können Themes für die ganze Instanz installieren.

**Eigene Themes:** **Duplizieren und bearbeiten** macht aus jedem Theme eine Kopie, die du anpasst. Links stehen die Regler – Farben je für Hell und Dunkel, Schriften, Größen, Dichte, Ecken, Abstände und Schalter –, rechts zeigt eine Vorschau Seitenleiste, Dokument, Tabelle, Karte, Kalender, Menü, Dialog, Knöpfe und Felder in Hell und Dunkel. Die App ändert sich erst mit **Speichern und anwenden**. Ist ein Text zu blass (unter 4,5 : 1) oder sind Hell und Dunkel vertauscht, nennt der Editor die Stelle und speichert nicht; den Akzent macht Flowplan selbst lesbar. Ein eigenes Theme gehört dir, dem Arbeitsbereich (Eigentümer) oder der Instanz (Admins).

**Schrift des Arbeitsbereichs behalten:** Ein Theme bringt seine eigenen Schriften mit. Wähle im Editor unter **Schriften** bei Oberfläche, Überschriften oder Code **Wie der Arbeitsbereich**, dann nimmt dein Theme dort die Schrift aus dem Erscheinungsbild des Arbeitsbereichs, der gerade offen ist, auch eine hochgeladene. Hat er keine eigene, gilt Flowplans Schrift. In einer exportierten Datei und im Marketplace steht an der Stelle Flowplans Schrift. {since=0.17.1}

**Schalter:** Seitenleiste schlicht (eine Kopfzeile mit Posteingang und neuer Seite, Startseite und Meetings als Tabs), Arbeitsbereich unten in der Seitenleiste, aktive Zeile grau und fett, Formatierungsleiste nur bei Bedarf (deine eigene Einstellung geht vor), „+ Tag / + Eigenschaft“ erst beim Zeigen auf den Kopf der Seite, Werkzeuge der Datenbank-Ansichten als Symbole neben den Tabs, eine ruhige obere Leiste mit „Bearbeitet vor …“ und „Link kopieren“ und **Loslegen mit** auf leeren Seiten. Kein Schalter entfernt eine Funktion; was er verschiebt, bleibt erreichbar.

**Noch ruhiger:** Vier weitere Schalter, die **Klar** nutzt: **Loslegen mit** steht unten auf der leeren Seite, und der Schreibbereich reicht bis dorthin. Der Knopf für die Dokumentliste fehlt, solange die Liste geschlossen ist (Kürzel und Schnellsuche öffnen sie). Seiten ohne eigenes Symbol zeigen keines; **Symbol hinzufügen** erscheint beim Zeigen auf den Kopf der Seite. **Unterseite hinzufügen** unter der Seite entfällt, das **+** in der Seitenleiste bleibt. {since=0.17.0}

**Ruhiger Seitenbaum:** ein Schalter, ebenfalls in **Klar** an. Bereiche stehen wie **Sammlungen** da, als Text mit dem Pfeil dahinter und nur mit einem Symbol, das jemand ausgesucht hat. Der Pfeil einer Seite mit Unterseiten erscheint an der Stelle ihres Symbols, wenn du auf die Zeile zeigst oder sie den Fokus hat. Auf Touchscreens bleibt er neben dem Symbol. {since=0.17.0}

**Teilen:** **Als Datei exportieren** speichert ein Theme als JSON-Datei, **Theme aus Datei importieren …** öffnet eine solche Datei im Editor. **Veröffentlichen …** reicht es beim [Marketplace](/marketplace) ein, mit vier Vorschaubildern, die Flowplan aus dem Theme zeichnet – auf Wunsch [direkt aus dem Dialog](/marketplace#direkt-aus-flowplan-einreichen). {since=0.16.1}

## Branding der Instanz {since=0.15.0}

Admins geben der ganzen Instanz unter **Einstellungen → Instanz → Name & Version → Branding** ein eigenes Gesicht. Ohne eigene Bilder bleibt Flowplans Darstellung; Rechte und Anmeldung ändern sich nie.

- **Logo**: auf der Anmeldeseite, in der Seitenleiste und im Kopf geteilter Seiten von Arbeitsbereichen ohne eigenes Logo. {since=0.18.0} Auch Formulare, Kundenanfragen, die Vorlagengalerie und die Seite für unbekannte Adressen tragen es, ohne Logo den **Namen der Instanz**.
- **App-Symbol und Favicon**: Aus einem SVG oder einem PNG/WebP ab 512 × 512 Pixel erzeugt der Server das Symbol im Browser-Tab (32 px), das Apple-Touch-Icon (180 px), die Symbole der installierten App (192 und 512 px) und ein maskierbares Symbol.
- **Bild der Anmeldeseite**: im farbigen Feld der Anmeldung auf breiten Bildschirmen (PNG, WebP oder JPEG bis 5 MB).
- **Name der installierten App** und **Kurzname**: im Web-App-Manifest, also beim Installieren als App; der Name der App ist auch der Titel der Startseite und steht im Tab hinter dem Titel der Seiten vor der Anmeldung.
- **Akzentfarbe der Anmeldung**: für die Seiten vor der Anmeldung, für Hell und Dunkel lesbar abgeleitet wie die eines Arbeitsbereichs.

Der **Name der Instanz** steht weiter im Tab **Instanz**. Hochgeladene SVGs bereinigt der Server: Skripte, `foreignObject`, Event-Handler und Verweise nach außen fallen weg. Den Typ einer Datei erkennt er an ihrem Inhalt, nicht am Namen. Jede Änderung steht im [Aktivitätsprotokoll](/administration#aktivitaetsprotokoll).

**Domain-Profile:** Ist die Instanz unter mehreren Adressen erreichbar, bekommt jede auf Wunsch ihr eigenes Branding: Name, Logo, App-Symbol, App-Name, Bild und Akzentfarbe der Anmeldung und ein Arbeitsbereich, in dem Mitglieder unter dieser Adresse zuerst landen. Möglich sind die Adresse der App (`APP_URL`), die [Adresse für öffentliche Seiten](/configuration-storage#eigene-adresse-fuer-oeffentliche-seiten) und die weiteren Adressen aus `APP_ALIASES`; jede andere Adresse zeigt das Branding der Instanz, egal was der Browser als Host schickt. Jede Adresse hat ihre eigene Anmeldung (Cookies gelten je Adresse); Passkeys und SSO funktionieren nur an der Adresse aus `APP_URL`. E-Mails tragen immer den Namen der Instanz.

Geteilte Seiten und Veröffentlichungen behalten den kleinen Hinweis „Mit Flowplan“ im Fuß, dazu Impressum, Datenschutz und Lizenz. Eigene Symbole für die Desktop-App und die Apps für iPhone, iPad und Android gibt es noch nicht.

## Automatische Links

Eigentümer legen unter **Einstellungen → Arbeitsbereich → Automatische Links** Regeln an, die Text wie `ABC-123` beim Schreiben zu einem Link machen – etwa auf das Ticket in Jira oder das Issue auf GitHub. Die Regeln gelten für alle Mitglieder und Gäste des Arbeitsbereichs. Jede Regel hat einen optionalen Namen, ein **Muster** (ein regulärer Ausdruck, höchstens 200 Zeichen), eine **Link-Vorlage** und einen Schalter zum Aus- und Einschalten; bis zu 50 Regeln sind möglich.

In der Vorlage steht `{match}` für den ganzen Treffer, `$1` bis `$9` (oder `{1}` bis `{9}`) für die Gruppen in Klammern. Die Werte werden URL-kodiert eingesetzt, und die Vorlage muss mit `https://`, `http://` oder `mailto:` beginnen. Beispiele:

| Muster | Link-Vorlage | Aus | wird |
| --- | --- | --- | --- |
| `\bABC-\d+\b` | `https://jira.example.com/browse/{match}` | ABC-123 | https://jira.example.com/browse/ABC-123 |
| `#(\d+)` | `https://github.com/acme/app/issues/$1` | #42 | https://github.com/acme/app/issues/42 |

Unter **Ausprobieren** gibst du einen Beispieltext ein und siehst sofort, welche Stellen zu welchem Link werden. Ungültige Muster, Muster, die auf leeren Text passen, verschachtelte Wiederholungen wie `(a+)+` (sie können den Browser ausbremsen) und Vorlagen ohne gültige Adresse werden markiert und nicht gespeichert.

Fertige Link-Regeln für gängige Dienste findest du im [Flowplan Marketplace](https://marketplace.flowplan.org).

## Druckvorlagen

Unter **Einstellungen → Arbeitsbereich → Druckvorlagen** legen Eigentümerinnen und Eigentümer [Druckvorlagen](/print-and-pdf#druckvorlagen) für alle im Arbeitsbereich an – benannte Druckoptionen wie „Sauber für extern“ – und wählen mit dem Stern eine Standardvorlage. Mitglieder und Gäste wählen sie im Druckfenster, ändern können sie sie nicht.

## Funktionen des Arbeitsbereichs {since=0.13.0}

Unter **Einstellungen → Arbeitsbereich → Funktionen** schalten Eigentümerinnen und Eigentümer Bausteine für den ganzen Arbeitsbereich aus – mit denselben Karten wie in den eigenen [Einstellungen](/settings#bausteine-als-karten). Ausgeschaltet kann niemand in diesem Arbeitsbereich mehr etwas davon anlegen:

- **Für alle Mitglieder ausgeblendet:** Die Einstiege fehlen in **Neue Seite**, im „/“-Menü, bei **Ansicht hinzufügen** und an den übrigen Stellen. In den eigenen Einstellungen ist die Karte ausgegraut und gesperrt, mit **In diesem Arbeitsbereich ausgeschaltet**.
- **Der Server lehnt es ab:** Neue Seiten, Ansichten, Eigenschaften, Kommentare, öffentliche Links und anderes Neue antworten mit 403 und „… in diesem Arbeitsbereich ausgeschaltet“ – auch über die API und MCP. Bei **KI** ist die KI in diesem Arbeitsbereich aus.
- **Vorhandenes bleibt lesbar und bearbeitbar:** Ein Whiteboard von vorher öffnet sich wie immer, mit dem Hinweis **„Whiteboards“ ist in diesem Arbeitsbereich ausgeschaltet.**
- {since=0.17.1} **Links zu Chat, Meetings und Kalender:** Wer einen öffnet, liest, dass der Baustein aus ist; Eigentümer kommen mit **In den Einstellungen einschalten** direkt zum Schalter.

Braucht ein Baustein einen anderen, geht er mit aus (**Weitere Ansichten** nimmt **Kalender-Abgleich** mit). Gibt es im Arbeitsbereich schon etwas davon, fragt Flowplan vorher nach, etwa „Dieser Arbeitsbereich hat 2 Whiteboards – „Whiteboards“ trotzdem ausschalten?“. Mitglieder sehen die Karten nur zum Lesen und darunter, wer sie zuletzt geändert hat; jede Person kann darüber hinaus für sich selbst ausblenden. Was die Administration für die ganze Instanz ausgeschaltet hat ([Funktionen dieser Instanz](/instance-features)), ist auch hier ausgegraut. Wie die drei Ebenen – Instanz, Arbeitsbereich und du – zusammenspielen, steht in [Funktionen auswählen](/feature-assistant#drei-ebenen).

**Chat**, **Anrufe**, **Meetings planen** und **Gastlinks** sind in jedem Arbeitsbereich aus, bis die Eigentümer sie hier einschalten ([Chat](/chat), [Anrufe](/calls), [Meetings planen](/scheduled-meetings)), ebenso die [Terminbuchung](/appointments) {since=0.17.0}. Den Chat kann die Administration für neue Arbeitsbereiche gleich einschalten ([Funktionen dieser Instanz](/instance-features#chat-in-neuen-arbeitsbereichen)). {since=0.14.0}
