---
keywords: Workflow, Automatisierung, Zapier, n8n, Auslöser, Canvas
---

# Workflows

Ein Workflow ist ein Ablauf aus Knoten auf einer Fläche: ein **Auslöser** (eine neue Seite, ein geänderter Eintrag, ein Zeitplan, eine E-Mail …), dann **Logik** und **Aktionen** – Einträge und Seiten ändern, Personen benachrichtigen, KI fragen, andere Dienste aufrufen. Ganz ohne Code.

Workflows sind ein eigener Seitentyp. Sie laufen im Hintergrund auf dem Server, Schritt für Schritt, überstehen Neustarts, wiederholen sich bei Fehlern und warten auch Tage auf ein Datum oder eine Freigabe. Ein Workflow kann nie mehr als die Person, die ihn aktiviert hat.

## Erste Schritte: die Vorlage aus dem Issue

So verlinkst du jede neue Unterseite einer Übersichtsseite automatisch dort – mit einem Satz Beschreibung:

::: steps

1. In der Seitenleiste **+ → Workflow** wählen und einen Titel geben.
2. Auf der leeren Fläche die Vorlage **Unterseiten auf der Übersicht verlinken** wählen.
3. Der kurze Assistent fragt nach der **Übersichtsseite** und ob eine **Kurzbeschreibung mit KI** dazukommt. **Als Entwurf erstellen**.
4. **Probelauf** (nichts wird verändert) oder **Testlauf** (echt, als du) – das Ergebnis steht an jedem Knoten.
5. **Aktivieren**. Ab jetzt landet jede neue Unterseite als „• Link – Kurztext“ auf der Übersicht, nie doppelt.

:::

## Wie ein Workflow beginnt

Eine neue Workflow-Seite zeigt vier Wege:

- **Leer beginnen** – du wählst den Auslöser und baust selbst.
- **Vorlagen** – sechs fertige Abläufe mit Lücken, die ein Assistent abfragt (Seite, Datenbank, Eigenschaft, Person, Chat-Webhook, E-Mail-Adresse):

| Vorlage | Was sie tut |
| --- | --- |
| Unterseiten auf der Übersicht verlinken | Neue Seite direkt unter X → optional KI-Kurzbeschreibung → „• Link – Kurztext“ an X anhängen, nie doppelt |
| Erinnerung vor Fälligkeit | Zwei Tage vor dem Datum um 9:00 → nur wenn nicht erledigt → Verantwortliche per Push erinnern |
| Formular → KI-Kategorie → Zuweisung | Formularantwort → KI ordnet einer Kategorie zu → je Kategorie zuständig machen und benachrichtigen; unklar → Teamleitung |
| Wochenbericht | Freitags 15:00 → diese Woche erledigte Einträge finden → KI fasst zusammen → Berichtsseite anlegen → optional im Chat posten |
| Eingehende Mail → Ticket | E-Mail an die Adresse des Workflows → KI liest Titel, Beschreibung, Dringlichkeit → Eintrag erstellen → Absender bestätigen |
| Webhook → Eintrag | Ein anderer Dienst ruft die Adresse des Workflows auf → Eintrag erstellen |

- **Mit KI entwerfen** – ein Satz genügt, siehe [KI-Builder](#ki-builder).
- **Aus Datei importieren** – eine exportierte Workflow-Datei, siehe [Export und Import](#export-und-import).

Was du wählst, landet als **Entwurf** auf der Fläche – mit **Rückgängig** wieder weg. Aktiv wird ein Workflow nie von selbst.

Weitere Workflows findest du im [Marketplace](/marketplace). Einen eigenen Workflow teilst du über das Marketplace-Symbol im Kopf der Workflow-Seite – ohne Zugangsdaten, Läufe, Webhook-Adressen und Namen von Personen. Übernommene Workflows kommen immer pausiert als Entwurf an; Angaben, die zu deinem Arbeitsbereich gehören (Seite, Datenbank, Person …), legst du danach im Editor fest.

## Die Fläche

- **Knotenliste** links: Auslöser, Logik, Einträge, Seiten, Benachrichtigen, KI, HTTP – mit Suche. Ziehen oder anklicken (hängt hinter dem gewählten Knoten an).
- **Knoten** zeigen Symbol, Bezeichnung und eine Zeile Zusammenfassung; ein Punkt markiert Fehler oder Warnungen der Prüfung. Das ⚡ heißt: läuft sofort beim Speichern des Eintrags (der „Sofortteil“).
- **Seitenpanel** rechts: die Einstellungen des gewählten Knotens, „Bei Fehler“, Notiz und Ein-/Ausgabe des letzten Tests.
- **Liste** zeigt denselben Ablauf als Gliederung – voll per Tastatur bedienbar. **⋯ → Aufräumen** {since=0.18.0} ordnet die Knoten von links nach rechts.
- Mehrere Personen bearbeiten denselben Entwurf gleichzeitig; was läuft, ändert sich erst mit **Aktivieren**.

## Platzhalter und Filter

In jedem Textfeld fügt **{}** (oder `{{` tippen) Werte früherer Knoten ein, etwa `{{Neue Seite.Titel}}` oder `{{Auslöser.Eintrag.Felder.Status}}`. Filter hängen mit `|` an:

| Filter | Beispiel | Ergebnis |
| --- | --- | --- |
| `truncate` / `kürzen` | `{{KI.summary \| kürzen: 140}}` | höchstens 140 Zeichen |
| `date` / `datum` | `{{$heute \| datum: "dd.MM.yyyy"}}` | Datum in eigener Form |
| `add_days` / `plus_tage` | `{{$heute \| plus_tage: 3}}` | drei Tage später |
| `default` / `standard` | `{{Webhook.body.titel \| standard: "Ohne Titel"}}` | Ersatz für leere Werte |
| `required` / `pflicht` | `{{Webhook.body.titel \| pflicht}}` | Fehler, wenn leer |
| `join`, `first`, `last`, `count` | `{{Finden.records \| verbinden: ", "}}` | Listen zu Text |
| `upper`, `lower`, `trim`, `replace`, `number`, `plain`, `json` | | Text umformen |

Eingebaute Werte: `$heute`, `$jetzt`, `$lauf`, `$workflow`, `$ausführende`, in „Für jedes“ `$element` und `$index`. Platzhalterwerte werden immer als Text eingefügt, nie als HTML.

**Bedingungen** (Wenn, Unterscheiden, Einträge finden) vergleichen auch mit mehreren Werten („ist eines von“), einer Spanne („liegt zwischen“) oder einem Zeitraum. Ein Datum zählt für den Tag in der Zeitzone des Workflows. {since=0.17.0} Datumsvergleiche wie „vor“ nehmen auch einen beweglichen Wert, etwa **Heute**, „Heute plus N Tage“ oder „Ende des Monats“; er wird bei jedem Lauf neu bestimmt. {since=0.17.1}

**Ins Leere:** Zeigt ein Platzhalter auf einen Knoten, den es nicht gibt, oder auf einen Wert, den der Knoten nicht liefert, warnt die Prüfung auf der Fläche und beim Aktivieren – auch über [API](/api-and-webhooks#workflows) und MCP. Aktivieren lässt sich der Workflow trotzdem; der Platzhalter bleibt dann leer. In API und MCP steht am Anfang die Kennung des Knotens (`{{n_start01.page.id}}`), nicht sein Name. Werte, die erst der Lauf kennt, etwa der Inhalt eines Webhooks, werden nicht gemeldet. {since=0.16.1}

## Testen

- **Probelauf**: Schreibende Knoten berichten nur, was sie täten („würde Eintrag erstellen …“); E-Mail, Chat und Push gehen nicht raus, Warten wird übersprungen, Freigaben gelten als genehmigt oder abgelehnt (wählbar). KI-Knoten laufen und kosten Tokens. Ein Probelauf prüft dieselben Rechte wie Test- und Live-Läufe: An privaten Einträgen, geschützten Eigenschaften, Journalen mit PIN und verschlüsselten Bereichen scheitert er genauso. {since=0.11.5}
- **Testlauf**: führt echt aus – als **du**, nicht als die ausführende Person. Bestimmen KI- oder Auslöser-Daten Empfänger oder Ziele, braucht auch ein Testlauf die [Einstellung dafür](#einstellungen-des-workflows); ein Probelauf geht immer. {since=0.10.0}
- Daten des Auslösers: **Beispiel**, **letztes echtes Ereignis**, ein **Eintrag** oder eine **Seite** zum Auswählen oder **eigene Werte**. Das Beispiel nennt keine echte Seite und keinen echten Eintrag: Schreibt ein Schritt in die Seite oder den Eintrag des Auslösers, sagt der Lauf, dass du dafür eine Seite, einen Eintrag oder das letzte echte Ereignis wählen sollst. {since=0.13.0}

Tests nutzen immer den Entwurf. Das Ergebnis steht als Statusring an jedem Knoten; ein Klick zeigt Ein- und Ausgabe.

## Aktivieren, pausieren, „läuft als“

**Aktivieren** prüft den Entwurf (fehlende Angaben, gelöschte Datenbanken, Seiten ohne Zugriff …) und zeigt, was der Workflow tun wird und **als wer** er läuft: als die Person, die aktiviert. Er sieht und ändert nur, was diese Person darf. Verliert sie ihre Rechte, pausiert der Workflow und meldet sich. Ein Lauf bleibt bei der Person, für die er gestartet ist, auch wenn danach jemand anderes den Workflow aktiviert. Fehlgeschlagene Läufe der bisherigen Person lassen sich dann nicht wiederholen („Dieser Lauf lief als eine andere Person. Bitte starte ihn neu.“) – starte sie neu. {since=0.11.5}

**Pausieren** hält offene Läufe an (wahlweise brechen sie ab); nach dem Aktivieren laufen sie auf ihrer Version weiter. Nach zehn Fehlschlägen in Folge oder wenn die Hälfte der letzten Läufe scheitert, pausiert ein Workflow von selbst.

## Einstellungen des Workflows {since=0.10.0}

**⋯** oben im Editor öffnet die **Einstellungen des Workflows** {since=0.18.0}. Sie gehören zum Entwurf und gelten ab dem nächsten Aktivieren.

**KI und Auslöser-Daten dürfen Empfänger und Ziele bestimmen** – standardmäßig aus. Dann darf nicht aus einer KI-Antwort, einer HTTP-Antwort oder aus Daten, die der Auslöser von außen bringt (Formularantworten, Webhook-Inhalte, eingehende E-Mails, Kommentartexte), kommen,

- wen der Workflow benachrichtigt oder wem er E-Mails schickt,
- wer eine Freigabe erteilt,
- welche Seite oder welchen Eintrag er ändert.

Wer solche Daten schickt, könnte darin Anweisungen verstecken (Prompt-Injection) und so bestimmen, an wen der Workflow schreibt oder was er ändert. Die Prüfung verfolgt Platzhalter auch über Zwischenschritte (Werte setzen, „Für jedes“, eine Suche mit dem Wert im Filter) und meldet jede solche Stelle als **Fehler** – aktivieren lässt sich der Workflow dann nicht. Schalte die Einstellung nur ein, wenn genau das gewollt ist, etwa eine Bestätigung an die Adresse aus dem Formular: Die Stellen erscheinen dann als Hinweis. Die Vorlage **Eingehende Mail → Ticket** und der offizielle Workflow „Formular: Bestätigung“ antworten dem Absender und bringen die Einstellung schon mit.

Auch mit der Einstellung bleiben Ziele im **Arbeitsbereich des Workflows**: Seiten, Datenbanken und Einträge eines anderen Arbeitsbereichs erreicht ein Knoten nie, auch nicht im Probelauf und auch dann nicht, wenn die ausführende Person dort Mitglied ist.

**Bestehende Workflows**: Aktive Versionen werden nicht neu geprüft und laufen unverändert weiter. Lässt eine solche Version Daten von außen Empfänger oder Ziele bestimmen, steht im Kopf der Workflow-Seite ein Hinweis; beim nächsten Aktivieren – auch nach einer Pause – legst du die Empfänger und Ziele fest oder schaltest die Einstellung ein.

E-Mails an Adressen aus Platzhaltern und die Hosts von HTTP-Anfragen haben eigene Regeln, siehe [Knoten-Referenz](/workflow-nodes#benachrichtigen).

## Läufe und Versionen

Der Reiter **Läufe** listet die neuesten 100 Läufe mit Status, Dauer und Version; ältere findest du über die Filter (fehlgeschlagen, wartend, offen, Tests) und die Suche nach Fehlern. Ein Lauf öffnet die Fläche in seiner Version mit der Zeitleiste der Schritte (Versuche, Wartezeiten, Fehler). **Wiederholen ab fehlgeschlagenem Knoten** und **Abbrechen** stehen dort.

Ein- und Ausgaben eines Laufs sieht nur die Person, als die er lief; Kolleginnen sehen Status und Fehler und debuggen mit einem eigenen Testlauf.

**Versionen** zeigt aktivierte Versionen und Entwurfsstände in einer Zeitleiste, vergleicht zwei Stände und stellt einen als Entwurf wieder her. Der bisherige Entwurf bleibt dabei unter den Versionen, auch bei **Verwerfen**. {since=0.18.0}

## KI-Builder

**Mit KI entwerfen** (auf der leeren Fläche oder oben in der Leiste) baut aus einem Satz einen Entwurf – zum Beispiel: *„Wenn im Wiki unter Docker eine Seite entsteht, trage sie mit einem Satz Beschreibung auf der Übersicht ein.“*

- Die KI sieht nur **Namen** von Datenbanken, Eigenschaften, Optionen, Bereichen und Seiten, die du sehen darfst und die für die KI freigegeben sind – keine Inhalte.
- Was sie vorschlägt, wird gegen den Knotenkatalog geprüft: Unbekannte Knoten fallen weg, unbekannte Seiten oder Eigenschaften bleiben leer und sind markiert.
- Du siehst den Vorschlag zuerst; **In den Entwurf übernehmen** fügt ihn als eine Änderung ein. Aktivieren musst du selbst.
- Es zählt dein persönliches KI-Kontingent, nicht das Budget des Workflows. Siehe [KI](/ai-actions#ki-in-workflows).

## Workflow-Knopf auf Seiten

Mit **/Workflow-Knopf** kommt ein Knopf in ein Dokument, der einen Workflow mit dem Auslöser **Manuell starten** startet. Hat der Auslöser Eingabefelder, zeigt der Knopf ein kleines Formular. Nach dem Klick steht dort **Gestartet** – Bearbeitende des Workflows sehen den Weg zu den Läufen.

Wer drücken darf, legt der Auslöser fest: standardmäßig die **Bearbeitenden des Workflows**, umschaltbar auf **alle Mitglieder**, die die Seite mit dem Knopf sehen. Gäste und Freigabelinks sehen den Knopf nie. Der Lauf läuft immer als die ausführende Person; die klickende Person steht als „Gestartet von“ im Lauf.

## Knopf-Eigenschaft in Datenbanken {since=0.18.0}

Mit dem Eigenschaftstyp **Knopf** startest du eine Automation von Hand, für genau einen Eintrag. Das hilft, wenn Einträge erst erfasst, später geprüft und dann freigegeben werden:

::: steps

1. In der Datenbank eine Eigenschaft vom Typ **Knopf** anlegen, zum Beispiel „Freigeben“. Die **Beschriftung** ist optional; ohne sie steht der Name auf dem Knopf.
2. In den Einstellungen der Eigenschaft **Automation einrichten** wählen. Die neue Regel hat den Knopf schon als Auslöser.
3. Bedingung und Aktion festlegen: *nur wenn* „Geprüft“ angehakt ist, *dann* Status auf „Freigegeben“ setzen.
4. Den Eintrag prüfen und **Freigeben** drücken.

:::

Der Knopf steht in Tabellen, auf Karten, in Listen und im Eintrag. Danach sagt Flowplan kurz, ob etwas ausgeführt wurde oder die Bedingungen nicht zutrafen. Ein Knopf kann mehrere [Regeln](/projects-and-tickets#automationen) und Workflows (Auslöser **Knopf gedrückt**) starten; sie laufen mit den Rechten der Person, für die sie eingerichtet sind.

**Wer drücken darf**: wer den Eintrag bearbeiten darf. In den Einstellungen der Eigenschaft schränkst du das unter **Sichtbarkeit → Drücken** auf Besitzer oder Gruppen ein. Jeder Druck steht in der Aktivität des Eintrags. Ohne Verbindung ist der Knopf gesperrt.

Ein Knopf hat keinen Wert: Er fehlt in Filtern, Sortierung, Formeln, Formularen und Exporten, und Freigabelinks und veröffentlichte Seiten zeigen ihn nie. Andere Eigenschaften lassen sich nicht in einen Knopf umwandeln.

## Export und Import

**Als JSON exportieren** (Pfeil oben rechts) speichert den Ablauf als `.flowplan-workflow.json`: Bearbeitende bekommen den Entwurf, Lesende die aktive Version. Die Datei nennt die verwendeten Seiten, Datenbanken (mit Eigenschaften) und Personen mit Titel. **Zugangsdaten, Webhook-Adressen und Läufe sind nie enthalten** – Zugangsdaten nur mit Name, Art und Host, damit du sie neu verknüpfen kannst.

**Aus Datei importieren** ordnet Verweise im Arbeitsbereich zu: gleiche ID, sonst gleicher Titel (Seiten, Datenbanken), gleicher Name (Personen, Eigenschaften). Was offen bleibt, fragt der Assistent ab oder bleibt leer. Importiert wird immer als Entwurf.

Fertige Workflows anderer zum Übernehmen findest du im [Flowplan Marketplace](https://marketplace.flowplan.org).

Inhaltsarchive und der [Instanzumzug](/move-instance) nehmen Workflows mit Entwurf und Versionen mit, ohne Läufe und Geheimnisse. Aktive Workflows kommen **pausiert** an, damit auf der neuen Instanz nichts unbeabsichtigt loslegt.

## Telefon und Tablet

- **Telefon**: Status mit Ein/Aus-Schalter, der Ablauf als Liste, Läufe und Freigaben. Bearbeitet wird auf Tablet oder Computer.
- **Freigaben**: Die Benachrichtigung öffnet die Workflow-Seite mit dem Reiter **Freigaben** – Nachricht, Kommentar, **Ablehnen** oder **Genehmigen**.
- **Freigaben in der App**: In der iPhone- und Android-App trägt die Mitteilung die Knöpfe **Genehmigen** und **Ablehnen**, sofern Mitteilungen auf dem Sperrbildschirm ihren Text zeigen. **Genehmigen** fragt vorher Face ID, Touch ID oder den Fingerabdruck ab – ohne Biometrie öffnet sich stattdessen der Reiter **Freigaben**. **Ablehnen** geht ohne Biometrie, das Telefon muss aber entsperrt sein. Das Gerät muss angemeldet und in den letzten 14 Tagen aktiv gewesen sein; auf Android öffnet das allererste Genehmigen einmal den Reiter, weil dabei der Schlüssel angelegt wird.
- **Tablet**: der volle Editor; Verbinden auch per Tippen auf einen Ausgang und dann das Ziel oder mit **Verbinden …** im Panel des Knotens. Eine ausgewählte Verbindung hat einen Knopf, der sie entfernt. {since=0.18.0}

## Tastatur

| Taste | Wirkung |
| --- | --- |
| <kbd>Tab</kbd> / ++Umschalt Tab++ | zwischen Knoten |
| Pfeiltasten (mit <kbd>Umschalt</kbd> weiter) | gewählten Knoten verschieben |
| <kbd>Enter</kbd> / <kbd>Esc</kbd> | ins Panel des Knotens / zurück zum Knoten, noch einmal schließt es {since=0.18.0} |
| <kbd>A</kbd> | Knoten anhängen |
| <kbd>C</kbd> | verbinden mit … |
| <kbd>Entf</kbd> | löschen |
| ++Strg Z++ / ++Strg Y++ | rückgängig / wiederholen |
| ++Strg D++ | duplizieren |
| <kbd>L</kbd> | Liste ↔ Fläche |
| <kbd>F</kbd> | Ansicht einpassen |

## Grenzen

| Grenze | Standard |
| --- | --- |
| Läufe je Minute und Workflow | 60 |
| Läufe je Minute und Arbeitsbereich | 600 |
| Schritte je Lauf | 200 |
| Gegenseitige Auslösung (Kaskade) | 5 Ebenen |
| Elemente je „Für jedes“ | 100 |
| KI-Tokens je Workflow und Tag | 100 000 |
| E-Mails je Workflow und Tag | 100 |
| Aufbewahrung der Läufe | 30 Tage |
| Aktive Workflows je Arbeitsbereich | 100 |

> [!ADMIN]
> Admins ändern die Werte unter [Einstellungen → Instanz → Grenzen & Aufbewahrung](/administration#workflows) oder per [Umgebungsvariable](/configuration-integrations#workflows). Bearbeitende können je Workflow niedrigere Werte setzen.

## API, MCP und SDKs

Workflows lassen sich per [REST-API](/api-and-webhooks#workflows) anlegen, prüfen, testen, **aktivieren** (mit Schreib-Token) und starten; die SDKs bringen fertige Methoden mit. Über [MCP](/mcp-tools#workflows) liest ein KI-Assistent Workflows und Läufe, speichert Entwürfe, testet und startet – aktivieren und Freigaben entscheiden kann er nicht. Tests über MCP sind immer Probeläufe, die nichts außerhalb von Flowplan erreichen. {since=0.10.0}

## Häufige Fragen

**Ersetzen Workflows die Automationen der Datenbanken?** Nein. Die einfachen Regeln bleiben im Formular unter **… → Regeln → Automationen** und laufen über dieselbe Engine. Jede Regel lässt sich mit **Im Canvas öffnen** zu einem Workflow erweitern, siehe [Automationen](/projects-and-tickets#automationen).

**Warum sehe ich eine Workflow-Seite nicht?** Gäste sehen keine Workflow-Seiten. Sonst gelten die normalen Seitenrechte.

**Gibt es Workflows in verschlüsselten Bereichen?** Nein – der Server müsste die Inhalte lesen.

Alle Knoten im Einzelnen: [Knoten-Referenz](/workflow-nodes).
