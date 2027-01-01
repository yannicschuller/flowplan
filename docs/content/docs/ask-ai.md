---
keywords: KI fragen, Fragen, Chat, Antworten, Quellen, semantische Suche, verwandte Seiten
---

# Fragen an den Arbeitsbereich

**KI fragen** (Seitenleiste, ++⌘ ⌥ A++ bzw. ++Strg Alt A++, ++⌘ K++ → „KI fragen …“ oder der Knopf in der Suche) beantwortet Fragen zu deinen Seiten und Datenbanken – etwa „Wann ist die nächste Wartung der Heizung fällig?“ oder „Was haben wir zum Thema Onboarding beschlossen?“.

![Ask AI als Leiste rechts neben der Seite „Launch plan“: oben der Bereich „Whole workspace“ und der Anbieter, darunter die Frage nach dem Launch und eine Antwort mit nummerierten Quellen-Chips, unten die Liste der Quellen mit Links zu den Seiten](/screenshots/ask-ai.webp "KI fragen als Leiste neben der Seite: eine Antwort mit Quellen.")

**Als Leiste am rechten Rand:** Auf dem Computer und dem iPad öffnet sich **KI fragen** als Leiste rechts neben der Seite; die Seite wird schmaler, nichts wird verdeckt. Du kannst weiterschreiben, scrollen und andere Seiten öffnen, während die Antwort entsteht – sie läuft weiter, und das Gespräch bleibt beim Seitenwechsel erhalten. Ein Klick auf eine Quelle öffnet die Seite daneben, die Leiste bleibt offen. Die Leiste ist anfangs etwa 420 px breit und höchstens 45 % des Fensters; die Breite änderst du am linken Rand (ziehen oder mit den Pfeiltasten, Doppelklick setzt zurück), dieser Browser merkt sie sich. Die Seite daneben ordnet sich nach dem Platz, der ihr bleibt: Wird es eng, zeigt sie ihre schmale Ansicht, und das **Inhaltsverzeichnis** klappt zu einem Knopf zusammen, der die Gliederung als Liste öffnet. In schmalen Fenstern (unter etwa 1100 px) liegt die Leiste über der Seite, statt sie zusammenzudrücken; **Anheften** stellt sie wieder daneben, **Lösen** legt sie wieder darüber – auch das merkt sich der Browser. <kbd>Esc</kbd> in der Leiste, das <kbd>×</kbd> oder derselbe Kurzbefehl schließen sie wieder. **KI fragen** und die **Kommentare** teilen sich den rechten Rand: Öffnest du das eine, schließt sich das andere. Im Fokusmodus ist die Leiste ausgeblendet. Auf dem Handy erscheint **KI fragen** als Blatt über der unteren Leiste; nach unten wischen (oder der Pfeil oben) verkleinert es zu einem Knopf „KI antwortet …“ – die Antwort läuft weiter.

**Ein Chat mit Vorschlägen** {since=0.11.0}: Vor der ersten Frage begrüßt dich die Leiste mit deinem Vornamen – „Hallo Anna“, „Was möchtest du wissen?“ – und bietet bis zu vier Fragen an, die zu dem passen, was offen ist und was du zuletzt angesehen hast: **Fasse „…“ zusammen** für die geöffnete Seite, **Was ist diese Woche fällig?** für eine geöffnete Datenbank mit Datum, **Was steht in „…“?** für Seiten, die du zuletzt geöffnet hast, und eine Frage zu Flowplan selbst, die die Hilfe beantwortet. Ein Klick stellt sie sofort. Die Vorschläge entstehen aus dem, was dein Browser ohnehin geladen hat – ohne Anfrage und ohne KI. Darunter steht das Eingabefeld: Du tippst die Frage (<kbd>Enter</kbd> fragt, ++Umschalt Enter++ macht eine neue Zeile), und in seiner unteren Zeile liegen die Optionen – der Chip **Diese Seite**, wo gesucht wird, das Modell – und der runde Senden-Knopf, der beim Antworten zu **Stopp** wird. Unter dem Feld klappt **Liest nur, was du lesen darfst · bleibt in diesem Tab** den Hinweis zum Datenschutz auf.

- **Diese Seite:** Ist eine Seite geöffnet, steht im Eingabefeld der Chip **Diese Seite** – voreingestellt an, mit dem Titel der Seite daneben. Dann geht die ganze Seite mit der Frage an die KI: Text, Überschriften, Listen, Tabellen und Codeblöcke als Markdown. So beantwortet die KI Fragen wie „Was macht dieser Codeblock?“ oder „Fass diese Seite zusammen“ aus der Seite selbst; sie erscheint als Quelle [1] mit dem Hinweis **Diese Seite**, die Suche im gewählten Bereich läuft zusätzlich. Ist die Seite zu lang für das Modell, geht nur ihr Anfang mit (etwa 60.000 Zeichen, bei lokaler KI 12.000), und unter der Antwort steht ein Hinweis. Der Server prüft vorher, ob du die Seite lesen darfst und die KI sie lesen darf; für gesperrte Seiten und in Ende-zu-Ende-verschlüsselten Bereichen gibt es den Chip nicht. Ein Klick auf den Chip lässt die Seite weg; **+ Diese Seite** nimmt sie wieder mit, und beim nächsten Seitenwechsel ist sie wieder dabei.
- **Als Änderungsvorschlag einfügen:** Unter einer Antwort mit **Diese Seite** übernimmt dieser Knopf die Antwort als [Änderungsvorschläge](/collaboration#aenderungen-vorschlagen) in die Seite – etwa nach „Stell den Stack auf Postgres 16 um“ oder „Korrigiere die Rechtschreibung im zweiten Abschnitt“. Nichts wird überschrieben: Entfernte Wörter erscheinen durchgestrichen, neue markiert, jede Änderung als eigener Vorschlag mit deinem Namen und „(KI)“, den du in der Leiste **Vorschläge** einzeln annimmst oder ablehnst (oder alle auf einmal). In einem **Codeblock** wird Zeile für Zeile verglichen – nur die geänderten Zeilen werden vorgeschlagen. Neue Absätze, Listenpunkte oder Codeblöcke kommen an die passende Stelle; lehnst du sie ab, verschwinden sie wieder ganz. Hat sich eine Stelle inzwischen geändert oder findet Flowplan sie nicht eindeutig wieder, wird sie nicht angewendet – die Leiste sagt, wie viele Vorschläge eingefügt wurden und wie viele nicht. Den Knopf gibt es nur, wenn du die Seite bearbeiten darfst (und sie nicht gesperrt ist); wer nur lesen darf, bekommt die Antwort. Das funktioniert mit jedem Anbieter, auch lokal.
- Die Antwort nennt ihre **Quellen** als nummerierte Verweise [1], [2] …; ein Klick öffnet die Seite oder den Eintrag. Die Verweise stammen aus der Suche, nie aus dem Text der KI. Unter der Antwort stehen die Quellen, die sie wirklich zitiert; weitere gefundene Quellen liegen hinter **n weitere Quellen** und klappen auf Klick auf (zitiert eine Antwort nichts, stehen die ersten drei da).
- Findet die KI nichts Passendes, antwortet sie „Dazu habe ich nichts gefunden.“ statt etwas zu erfinden.
- **Wo gesucht wird:** ganzer Arbeitsbereich, die geöffnete Seite mit ihren Unterseiten oder ein Bereich – in der Auswahl mit der Lupe im Eingabefeld. Mit **Alle meine Arbeitsbereiche** (letzter Eintrag dort) sucht die Frage in allen Arbeitsbereichen, in denen du Mitglied bist – in jedem nur, wenn KI dort für dich nutzbar ist (etwa nicht als Gast, wenn Gäste keine KI haben), und mit deinen Regeln für jeden Arbeitsbereich. Quellen aus anderen Arbeitsbereichen tragen dessen Namen; ein Klick wechselt dorthin.
- **Fragen zu Flowplan selbst:** Die Flowplan-Hilfe – diese Dokumentation, auf Deutsch und Englisch – ist in die App eingebaut und wird bei **Ganzer Arbeitsbereich** und **Alle meine Arbeitsbereiche** mit durchsucht. Fragen wie „Wie richte ich die Zwei-Faktor-Anmeldung ein?“ oder „Wo stelle ich den KI-Anbieter ein?“ beantwortet die KI also aus der Hilfe; solche Quellen tragen den Hinweis **Flowplan-Hilfe** und öffnen den passenden Abschnitt auf docs.flowplan.org. **Nur Flowplan-Hilfe** in der Auswahl fragt ausschließlich dort. Die Hilfe liegt in der App selbst – für sie geht keine Anfrage nach außen, und sie passt zur installierten Version.
- **Journal und Datum:** Tage eines Journals gehen mit ihrem Datum an die KI, ebenso das heutige Datum. Fragen wie „Was war das Letzte mit Batu?“ oder „Was habe ich zuletzt …“ nehmen den jüngsten passenden Tag. Ein Name oder ein seltenes Wort findet seine Seiten auch dann, wenn ein häufiges Wort der Frage viele andere Seiten trifft.
- **Darstellung:** Antworten erscheinen formatiert – fett, kursiv, Listen (auch verschachtelt), Code und Links; die Quellen-Nummern bleiben anklickbar.
- **Kopieren:** **Kopieren** unter den Quellen übernimmt die ganze Antwort. Jeder Codeblock hat zusätzlich oben rechts einen eigenen Knopf **Code kopieren** – praktisch, wenn die KI einen Befehl, ein Snippet oder einen fertigen Text (etwa eine Fehlermeldung für ein Issue) in einen Codeblock schreibt. Das gilt überall, wo KI-Antworten formatiert erscheinen.
- **Aktionen vorschlagen:** Unter einer Antwort schlägt die KI auf Wunsch vor, was sich daraus anlegen lässt – siehe [KI-Aktionen](/ai-actions#ki-aktionen).
- **Gespräch:** Rückfragen beziehen die letzten Fragen und Antworten ein; **Neues Gespräch** beginnt von vorn, **Rückgängig** holt das alte zurück {since=0.18.0}. Das Gespräch bleibt nur in diesem Browser-Tab und wird nicht auf dem Server gespeichert. Meldest du dich auf dem Gerät ab, wird es gelöscht. {since=0.11.5}
- Gesucht wird über den Volltextindex; die passendsten Absätze gehen mit deiner Frage an den Anbieter, dessen Modell im Eingabefeld steht; ein Klick auf das Modell zeigt Anbieter, genaues Modell, Adresse und ob die Texte auf diesem Server bleiben. Die KI liest dabei nur, was du lesen darfst und was für die KI freigegeben ist ([Worauf die KI zugreifen darf](/ai#worauf-die-ki-zugreifen-darf)). [Tags und Eigenschaftswerte](/page-tags#tags-und-eigenschaften) einer Seite gehören zu ihrem Text.
- Während die Antwort entsteht, zeigen ein Schimmer und ein Schreibcursor den Fortschritt; die Quellen erscheinen nacheinander.

Fragen nach dem Letzten oder Neuesten („Was war zuletzt mit …?“) berücksichtigen immer die jüngsten Journaltage, die zur Frage passen. Die KI liest auch Handschrift in Zeichenblöcken und Notizbüchern (getippter Text und auf dem iPhone/iPad erkannter Text) sowie den Text von PDFs, Office-Dateien und Bildern einer Seite – mit denselben Rechten wie die Seite; Journale mit PIN bleiben für die KI gesperrt.

## Anweisungen geben {since=0.11.5}

In **KI fragen** kannst du auch sagen, was zu tun ist – etwa „Lege für jedes Projekt in der Tabelle Projekte eine Seite an und verlinke sie in der Übersicht“ oder „Schreib die Einleitung dieser Seite kürzer“. Die KI erkennt selbst, ob du fragst oder etwas ändern willst: Auf eine Anweisung antwortet sie mit einem **Plan**. Bis du ihn bestätigst, ändert sich nichts.

- **Erst lesen, dann planen:** Vorher darf die KI suchen, Seiten, Seitenbäume und Datenbanken lesen – in höchstens acht Runden, nur lesend, mit deinen Rechten und nach den Regeln unter [Worauf die KI zugreifen darf](/ai#worauf-die-ki-zugreifen-darf). Die Leiste zeigt, was sie gerade liest.
- **Der Plan** erscheint als Karte: jeder Schritt mit Vorschau und Kästchen, darüber die verbrauchten Tokens. Was du abwählst, passiert nicht; **Ausführen** führt den Rest der Reihe nach aus, **Alles rückgängig** nimmt ihn danach zurück. Die Schritte stehen unter [Pläne aus KI fragen](/ai-actions#plaene-aus-ki-fragen).
- **Nur antworten:** Der Schalter im Eingabefeld schaltet Pläne aus. Klare Fragen gehen ohnehin direkt an die Antwort. Bei **Alle meine Arbeitsbereiche** und **Nur Flowplan-Hilfe** gibt es keine Pläne.
- **Tastatur:** ++↑++ / ++↓++ wechseln zwischen den Schritten, ++Leertaste++ wählt an oder ab, ++⌘ Enter++ bzw. ++Strg Enter++ führt aus.
- Pläne gehören zur Funktion **KI-Aktionen** und zählen mit allen Leserunden gegen dein [KI-Kontingent](/ai-quotas). Ist es fast aufgebraucht, liest die KI weiter und der Plan weist darauf hin; erst wenn es aufgebraucht ist, hört sie auf zu lesen.

## Suche nach Bedeutung (optional)

Fragen auf Chinesisch, Japanisch, Koreanisch oder Thai zerlegt Flowplan in Wörter, obwohl diese Sprachen keine Leerzeichen nutzen. „浦东新区的发票在哪里“ sucht also nach 浦东新区 und 发票, kleine Füllwörter wie 的 bleiben außen vor.

Zusätzlich zum Volltext kann Flowplan Inhalte als Vektoren („Embeddings“) speichern. Dann findet **KI fragen** passende Stellen auch ohne gleiche Wörter – „Reise“ findet „Betriebsausflug“.

::: steps

1. Beim Anbieter der Instanz ein **Modell für Embeddings** eintragen:
   - **Ollama:** `nomic-embed-text` herunterladen (unter **Einstellungen → Instanz → KI → Modell herunterladen** oder `ollama pull nomic-embed-text`) und eintragen.
   - **OpenAI-kompatibel:** z. B. `text-embedding-3-small`; **Gemini:** `text-embedding-004`. Anthropic bietet keine Embeddings.
2. **Suche nach Bedeutung einschalten** und speichern. Alternativ per Umgebung: `FLOWPLAN_AI_SEMANTIC_SEARCH=on` und `FLOWPLAN_AI_EMBEDDING_MODEL=nomic-embed-text`.

:::

- Ein Hintergrundauftrag bettet geänderte Seiten und Einträge abschnittsweise ein; unveränderte Abschnitte werden nicht erneut eingebettet. Höchstens `FLOWPLAN_AI_EMBED_PER_HOUR` Abschnitte pro Stunde (Standard 5.000).
- **Nie eingebettet** werden Journale mit PIN, für die KI gesperrte Seiten und Bereiche und der Papierkorb. Rechte und persönliche KI-Regeln gelten bei jeder Frage.
- Die Suche nach Bedeutung nutzt immer den Anbieter der Instanz. Wer einen eigenen Anbieter verwendet, sucht nur im Volltext.
- **Speicherbedarf:** 4 Byte je Dimension und Abschnitt (bis etwa 900 Zeichen) – mit `nomic-embed-text` (768 Dimensionen) rund 3 KB je Abschnitt, etwa das Drei- bis Vierfache des Textes; mit 1.536 Dimensionen rund 6 KB. Gespeichert wird nur ein Prüfwert jedes Abschnitts, nicht sein Text. **Einstellungen → Instanz → KI** zeigt Anzahl und Größe.
- **Ausschalten** löscht alle Vektoren; ein **Modellwechsel** baut sie neu auf.
- Für sehr große Instanzen (Hunderttausende Abschnitte) gibt es noch keinen Vektorindex; die Suche bleibt dann korrekt, wird aber langsamer.

## Verwandte Seiten

Unter einer Seite und im Eintrag einer Datenbank zeigt **Verwandte Seiten** bis zu acht Seiten und Einträge, die dazugehören. Das funktioniert auch ohne KI:

- **Ohne Suche nach Bedeutung** zählen Links von der Seite, Links auf die Seite, Seiten mit denselben Verweisen, bei Einträgen gleiche Tags (Mehrfachauswahl) und ähnliche Titel. Bei Titeln zählen gemeinsame Wörter umso mehr, je seltener sie im Arbeitsbereich sind; Wörter wie „mit“ oder „ganz“ zählen nicht. {since=0.17.0}
- **Mit Suche nach Bedeutung** kommen Seiten mit ähnlichem Inhalt dazu („nach Bedeutung“). Dafür werden nur die schon gespeicherten Vektoren verglichen – es geht keine Anfrage an den Anbieter, kein Text verlässt den Server. Die geöffnete Seite muss für die KI lesbar sein; jeder Treffer durchläuft dieselben Regeln wie bei **KI fragen**.

Angezeigt wird nur, was du lesen darfst – keine privaten Bereiche anderer, keine verborgenen Einträge, nichts aus dem Papierkorb oder gesperrten Journalen. Die eigenen Einträge einer Datenbank fehlen unter ihr; passt nichts, fehlt der ganze Abschnitt. {since=0.17.0}

Unter einer Seite klappt der Pfeil vor **Verwandte Seiten · 3** die Liste zu und wieder auf, wie bei **Nicht verlinkte Erwähnungen**. Offen ist der Standard; Flowplan merkt sich deine Wahl für alle Seiten in deinem Konto, auf allen Geräten. Unter den Eigenschaften eines Eintrags gilt die Wahl je Datenbank. {since=0.15.0}

## Rückverweise filtern und ordnen {since=0.18.0}

Unter **Einstellungen → Darstellung & Sprache → Verwandte Seiten und Rückverweise** legst du fest, was **Verwandte Seiten**, **Verlinkt von** (bei Einträgen **Verknüpft von**) und **Nicht verlinkte Erwähnungen** zeigen. Die Wahl gilt für dein Konto auf allen Geräten; ohne Änderung bleibt alles wie bisher.

- **Schon in Eigenschaften Verknüpftes weglassen:** Einträge, die in einer Relation derselben Seite oder desselben Eintrags stehen, erscheinen nicht noch einmal – auch wenn ihr Text den Titel zusätzlich nennt. Verknüpft nur der andere Eintrag hierher und gibt es hier keine Eigenschaft dafür, bleibt er in der Liste.
- **Bereiche in diesen Listen:** Seiten und Einträge aus ausgeschalteten Bereichen fehlen in allen drei Listen.
- **Listen gruppieren:** nach Bereich oder nach Datenbank. Jede Gruppe zeigt ihre Anzahl und lässt sich einklappen; das Einklappen gilt bis zum Neuladen.
- **Darstellung der Erwähnungen:** als Karte mit dem Satz oder nur als Link.
- **Platz in Einträgen:** unter den Eigenschaften oder unter dem Inhalt.

**Als Block im Text:** `/verlinkt` fügt **Verlinkt von** ein, `/erwähnungen` **Nicht verlinkte Erwähnungen**. Der Block zeigt die Liste dieser Seite oder dieses Eintrags mit deinen Einstellungen, auch wenn der Abschnitt darunter ausgeschaltet ist; steht er im Text, wiederholt sich die Liste unten nicht. Jede Person sieht nur, was sie lesen darf, und auf veröffentlichten Seiten steht dort nichts.
