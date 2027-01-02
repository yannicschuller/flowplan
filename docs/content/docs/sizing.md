---
keywords: Dimensionierung, RAM, CPU, Speicherplatz, Nutzerzahl, Hardware
---

# Dimensionierung

Wie viele Personen eine Flowplan-Instanz trägt, was zuerst knapp wird und welche Hardware du für kleine, mittlere und große Teams einplanen solltest – auf Grundlage der Lasttests.

## Aktive Personen statt Konten

Entscheidend ist nicht, wie viele Konten eine Instanz hat, sondern wie viele Personen **im selben Moment** arbeiten: Seiten öffnen, tippen, suchen, Einträge ändern. Ein Konto, das gerade nichts tut, kostet den Server nichts.

Die Zahlen unten zählen **aktive Personen** so, wie der Lasttest sie nachstellt: Jede schickt im Schnitt alle 1,5 Sekunden eine Anfrage oder tippt ununterbrochen in einem gemeinsam bearbeiteten Dokument. Echte Menschen lesen, denken nach und wechseln die Anwendung – sie erzeugen deutlich weniger Last. Die Zahlen sind deshalb eine vorsichtige Grenze: Eine Instanz, die 20 solche Personen trägt, kommt mit spürbar mehr echten gleichzeitig angemeldeten Personen zurecht.

Wie viele bei dir gleichzeitig aktiv sind, zeigen die Einstellungen der Instanz: **gerade aktiv** im Live-Streifen unter **Instanz auf einen Blick** und das Diagramm **Aktive Personen** je Stunde unter **Einstellungen → Instanz → Überwachung** (siehe [Betrieb](/monitoring#einstellungen-instanz-ueberwachung)). Nimm die Spitzen, nicht den Durchschnitt.

## Was eine Instanz trägt

Gemessen wurde bis zur ersten Laststufe, ab der es langsamer wird: 95 % der lesenden Anfragen über 500 ms, der schreibenden über 1 s oder mehr als 1 % Fehler. „Trägt“ ist die Stufe davor.

| Aufbau | Trägt etwa | Hinweis |
| --- | ---: | --- |
| Einzelner Container mit SQLite | 20 aktive Personen | Ein Prozess, keine weiteren Dienste |
| PostgreSQL, 1 Instanz mit einem eigenen Kern | 30 aktive Personen | Darüber steigen die Lesezeiten steil an |
| PostgreSQL, 2 Instanzen mit je einem Kern (Cluster) | 40–50 aktive Personen | Bei 60 noch ohne Fehler, aber langsam |

Die **Faustregel** für die Planung: **25–30 aktive Personen je Instanz mit einem eigenen CPU-Kern.** Für mehr Personen weitere Instanzen im [Cluster-Modus](/cluster) – das wächst etwa linear, solange PostgreSQL Luft hat. Eine Instanz nutzt für die eigentliche Arbeit im Wesentlichen einen Kern (Node.js); mehr Kerne pro Instanz helfen vor allem bei Nebenarbeiten wie der Texterkennung und bei Exporten und Importen, die in eigenen [Worker-Threads](/configuration#betrieb) laufen (`FLOWPLAN_WORKERS`) und die übrigen Anfragen nicht mehr aufhalten; mehr Instanzen helfen bei mehr Personen.

Gemessen auf 4 vCPU (Intel Xeon, 2,1 GHz) mit 16 GB RAM, PostgreSQL 16 und Redis 7 auf demselben Rechner. Auf einem Server, auf dem nichts anderes läuft, und mit schnelleren Kernen sind die Zahlen höher.

## Was zuerst knapp wird

- **Die CPU der Instanz** – und zwar beim Lesen: das Laden der Seitenleiste mit der Rechteprüfung Seite für Seite, das Öffnen großer Datenbanken (alle Einträge) und die Suche. Diese Anfragen werden zuerst langsam.
- **Schreiben und Live-Bearbeitung bleiben lange schnell.** Bei 60 aktiven Personen auf zwei Instanzen kamen Änderungen am Dokument (95 %) in 182 ms durch, und die Änderung einer Person erreichte die Mitbearbeitenden auf der anderen Instanz über Redis in 195 ms.
- **PostgreSQL** war im Test nicht der Engpass: Schreibende Anfragen blieben überall unter 500 ms.

Woran du es im Betrieb merkst: Unter **Einstellungen → Instanz → Überwachung** steigt die Antwortzeit (p95), ein Kern der Instanz läuft dauerhaft voll, und im Abschnitt **System** stehen bei den Verbindungen Anfragen auf „wartend“.

## Große Datenbanken {since=0.14.1}

Ab 10.000 Einträgen (denen, die eine Person sehen darf) laden Tabellen und Listen die Einträge nicht mehr mit der Seite: Beim Scrollen kommen je 200, gefiltert, sortiert und durchsucht auf dem Server. Anzahl, Spaltenberechnungen, **Alle auswählen** und der CSV-Export gelten trotzdem für alle Einträge der Ansicht. Boards, Kalender, Zeitleisten, Galerien, Diagramme, Feeds und gruppierte Ansichten laden alle Einträge einmal und danach nur, was sich geändert hat; Datenbanken mit einer Relation auf sich selbst laden immer alle Einträge.

Die Einträge erscheinen zuerst, die Spaltenberechnungen unter der Tabelle kommen kurz danach: Über alle Einträge gerechnet brauchen sie länger, und die Tabelle wartet nicht mehr auf sie. {since=0.16.0}

Ändert jemand Einträge, holen andere offene Tabs nur die geänderten, neuen und entfernten Einträge statt der ganzen Datenbank – auch unter 10.000 Einträgen. Die Grenze von 10.000 ändert `FLOWPLAN_ROWS_PAGE_THRESHOLD`.

Tabellen ab 1.000 Einträgen zeichnen nur die Zeilen im sichtbaren Bereich und knapp darüber und darunter; die Bildlaufleiste reicht trotzdem über alle Einträge, und das Ende ist mit <kbd>Ende</kbd> oder der Bildlaufleiste sofort erreichbar. Lädt die Tabelle ihre Einträge vom Server, kommen die fehlenden beim Scrollen dorthin nach. Beim Drucken der Seite kommen bis zu 1.000 Zeilen aufs Papier; darunter steht, wie viele fehlen. {since=0.16.0}

Auch eine Timeline ab 1.000 Einträgen zeichnet nur ihre sichtbaren Zeilen und öffnet dadurch um ein Mehrfaches schneller. Die Bildlaufleiste reicht über alle Einträge, Pfeile führen weiterhin zu Einträgen weit außerhalb des sichtbaren Bereichs, und gedruckt werden alle Zeilen. {since=0.18.0}

Gemessen mit 70.000 Einträgen mit 12 Eigenschaften (SQLite): Das Öffnen einer Tabelle überträgt etwa 14 KB (komprimiert) statt etwa 4 MB, jede weiteren 200 Einträge brauchen auf dem Server etwa 30 ms, und eine Änderung erreicht die anderen Tabs mit etwa 1,5 KB statt der ganzen Datenbank.

{since=0.15.0} Die Suche in einer großen Datenbank liest einen Index der Zellen statt aller Einträge: Mit 65.000 Einträgen findet sie eine Auftragsnummer auf dem Server in unter 100 ms statt in 2–3 Sekunden (SQLite und PostgreSQL). Der Index entsteht bei der ersten Suche oder vorher im Hintergrund und folgt danach jeder Änderung; siehe [In einer Datenbank suchen](/search-and-notifications#in-einer-datenbank-suchen).

### Große Importe wiederholen {since=0.15.0}

Wer einen großen Import wiederholt – etwa eine Bestellübersicht mit 60.000 Zeilen, die erst ausprobiert wird –, nimmt die Wege in dieser Reihenfolge:

- **Nach Schlüsselspalte aktualisieren**: Beim [CSV- oder Excel-Import](/import-export-versions#importieren) in eine Datenbank mit Einträgen **Bestehende aktualisieren (nach Schlüsselspalte)** wählen. Die Datenbank wächst nicht; nur geänderte Werte werden geschrieben, neue Zeilen kommen dazu.
- **Einträge löschen und neu importieren**: Gelöschte Einträge liegen im [Papierkorb](/pages-and-spaces#papierkorb) und belegen weiter Platz, bis er geleert wird oder ihre Frist (standardmäßig 30 Tage) abläuft. Auch der [Versionsverlauf](/import-export-versions#versionsverlauf) behält den Stand vor dem Import, solange Versionen aufbewahrt werden.
- **Eine Testdatenbank ganz löschen** ist der sauberste Neuanfang: Sie geht mit allen Einträgen und Versionen in den Papierkorb, **Endgültig löschen** gibt den Platz sofort frei. Für Versuche also eine eigene Datenbank anlegen, statt die echte mehrfach zu füllen.

So arbeitet das Aktualisieren: Als **Schlüsselspalte** dient eine Spalte, die in eine Text-, Zahl-, Datums-, Auswahl-, URL-, E-Mail- oder Telefon-Eigenschaft geht. Verglichen wird der Text ohne Formatierung und ohne Leerzeichen am Rand; Groß- und Kleinschreibung zählt. Trifft ein Schlüssel genau einen Eintrag, ändert die Zeile nur dessen zugeordnete Eigenschaften; Inhalt und andere Eigenschaften bleiben. Eine leere Zelle lässt den Wert stehen, außer **Leere Zellen leeren** ist an. Zeilen ohne Treffer werden neue Einträge, solange **Neue hinzufügen** an ist. Nichts wird geraten: Kommt ein Schlüssel in der Datei mehrfach vor oder haben ihn mehrere Einträge, werden diese Zeilen übersprungen, ebenso Zeilen ohne Schlüssel und Einträge, die für dich schreibgeschützt sind; Einträge, die du nicht sehen darfst, zählen nicht als Treffer. Vorher zeigt der Dialog, wie viele Einträge aktualisiert, neu angelegt und übersprungen werden, mit den doppelten Schlüsseln; danach nennt ein Hinweis dasselbe. Große Dateien gehen in Schritten zu je 5.000. Ticketnummern und eine Inhalt-Spalte gehen nur in neue Einträge. Geänderte Einträge zeigen in ihrer Aktivität „importiert“, Regeln und Workflows laufen wie bei einer Änderung von Hand.

## Empfehlungen

Richtwerte für gleichzeitig aktive Personen in der Spitze. Plane Arbeitsspeicher für Importe, Exporte und die Texterkennung gescannter PDFs großzügig ein.

| | Klein | Mittel | Groß |
| --- | --- | --- | --- |
| Gleichzeitig aktiv | bis etwa 20 | etwa 20–60 | mehr als 60 |
| Aufbau | ein Container mit SQLite | [PostgreSQL](/postgresql), ein Container – ab etwa 30 aktiven Personen oder für Updates ohne Unterbrechung als [Cluster](/cluster) mit 2–3 Instanzen | Cluster mit einer Instanz je 25 aktiven Personen, plus eine Reserve |
| Flowplan | 2 vCPU, 2–4 GB RAM | je Instanz 1–2 vCPU, 2 GB RAM | je Instanz 1–2 vCPU, 2 GB RAM |
| Datenbank | SQLite auf lokaler SSD (kein NFS) | PostgreSQL mit 2 vCPU, 4 GB RAM, SSD | PostgreSQL mit 4+ vCPU, 8+ GB RAM, SSD, eigener Server oder verwalteter Dienst |
| Weitere Dienste | optional S3 | im Cluster: Redis (klein, ohne Speicherung), S3 | Redis, S3 |

**Datenbankverbindungen:** `FLOWPLAN_PG_POOL` je Instanz auf 10–20 setzen und `max_connections` von PostgreSQL auf mindestens `Instanzen × (FLOWPLAN_PG_POOL + 2)` plus Reserve. Beispiel: 4 Instanzen mit Pool 20 brauchen 88 Verbindungen; mit Reserve passen `max_connections=150`.

**Reserve einplanen:** Im Cluster mindestens eine Instanz mehr, als die Last braucht – bei einem Update oder dem Ausfall eines Knotens tragen die übrigen weiter.

**Anrufe:** Ohne Medienserver gehen Ton und Bild direkt von Browser zu Browser; die Instanz vermittelt nur. Ein [Medienserver](/media-server) für große Anrufe braucht eigene CPU und vor allem Bandbreite – siehe [Größe planen](/media-server#groesse-planen). {since=0.14.0}

## Mehrere Prozesse auf einem Server {since=0.11.1}

Ein Prozess nutzt für Anfragen im Wesentlichen einen Kern. Mit `FLOWPLAN_PROCESSES=auto` (oder einer Zahl) laufen im Container mehrere Prozesse hinter demselben Port; die Hintergrundaufgaben laufen einmal, in Prozess 1. Gemessen auf 4 vCPU mit 200 dauerhaft aktiven Testnutzern sanken die langsamsten 5 % der Lesezugriffe von 1,6 s auf 0,5 s, der Durchsatz stieg von 174 auf 245 Anfragen pro Sekunde; bis etwa 100 Nutzer ist ein Prozess genauso schnell.

- **Wann:** ein Server mit freien Kernen und mehr als etwa 100 Personen, die gleichzeitig arbeiten. Darunter bleibt es beim Standard `1`.
- **Arbeitsspeicher:** etwa 300–450 MB mehr je Prozess.
- **SQLite und Litestream** bleiben sicher: Die Prozesse teilen sich die Datenbankdatei, Sicherungen laufen wie bisher.
- **Im Cluster** zählt jeder Prozess als eigene Instanz, mit eigenem PostgreSQL-Pool und eigener Redis-Verbindung.
- **Instanz umziehen** auf einen anderen Server: dafür auf einen Prozess zurückstellen.
- **Überwachung** zeigt eine Tabelle mit Speicher, CPU und Neustarts je Prozess. Ein abgestürzter Prozess startet nach 1 s neu, bei wiederholtem Fehler mit bis zu 30 s Wartezeit.
- **Arbeitsspeicher je Prozess:** **Einstellungen → Instanz → Überwachung → Server** zeigt jeden Prozess mit seinem RSS, dem belegten und reservierten JavaScript-Heap, dem nativen Speicher außerhalb des Heaps (Node.js und Bibliotheken, Thread-Stacks, freigegebener, aber noch nicht zurückgegebener Speicher – ungefähr), Laufzeit und Live-Verbindungen. Der Container zählt einmal für alle Prozesse, mit dem Datei-Cache getrennt. Der RSS der Prozesse zusammen ist etwas höher als ihr Anteil am Container, weil gemeinsam genutzter Speicher bei jedem mitzählt. {since=0.12.3}
- **Freigegebener nativer Speicher:** Das Docker-Image setzt `MALLOC_ARENA_MAX=2`, damit Speicher, den große Importe und Uploads freigegeben haben, an das System zurückgeht, statt im Prozess zerstückelt liegen zu bleiben. Du kannst den Wert in der Umgebung überschreiben; lass ihn, solange du keinen Grund dafür hast. {since=0.12.3}
- **Was den nativen Speicher wachsen ließ:** Unter **Einstellungen → Instanz → Überwachung → Server** stehen die Hintergrundaufgaben der letzten 24 Stunden, nach denen der native Speicher eines Prozesses am meisten gewachsen ist – Art der Aufgabe, Prozess, Zeit, Zuwachs und was eine Minute später noch belegt war. Texterkennung und das Lesen von PDFs für die Suche laufen in einem eigenen, kurzlebigen Prozess, der seinen Speicher beim Beenden zurückgibt. {since=0.14.2}

## Selbst messen

Die Lasttests liegen im Quellcode unter [`scripts/loadtest`](https://github.com/yannicschuller/flowplan/blob/main/scripts/loadtest/README.md): für einen einzelnen Container und für den Cluster-Modus (`scripts/load-test-cluster.mjs`, 1, 2 … Instanzen gegen PostgreSQL und Redis). Am aussagekräftigsten ist eine Messung auf der Hardware, auf der Flowplan laufen soll.

> [!WARNING]
> Nie gegen eine Instanz messen, die Menschen nutzen: Der Test legt Hunderte Konten, Seiten und Tausende Einträge an und bremst die Instanz für alle aus. Eine frische, eigene Instanz nehmen und danach löschen.
