---
keywords: KI-Aktion, KI-Eigenschaft, automatisch ausfüllen, KI-Knoten, Agent
---

# KI-Aktionen, Datenbanken und Workflows

Aus einer Antwort der KI werden Aufgaben, Einträge und Seiten; dazu KI-Eigenschaften in Datenbanken, KI auf Whiteboards und KI-Knoten in Workflows.

## KI-Aktionen

Aus einer Antwort von **KI fragen**, aus dem Schreibassistenten (**Aktionen vorschlagen** unter der Antwort) oder aus dem Transkript einer [Besprechung](/media-and-files#sprachnotizen-und-besprechungen) schlägt die KI Aktionen vor:

| Aktion | Was passiert |
| --- | --- |
| **Seite erstellen** | Neue Seite mit Titel und Inhalt in einem Bereich, in dem du Seiten erstellen darfst. |
| **Aufgaben erstellen** | Aufgaben am Ende eines Dokuments, auf Wunsch mit verantwortlicher Person (@Erwähnung) und Fälligkeitsdatum – sie erscheinen in **Meine Aufgaben** wie selbst geschriebene. |
| **Text anfügen** | Etwa eine Zusammenfassung am Ende eines Dokuments. |
| **Eintrag erstellen** / **Eintrag ändern** | In einer Datenbank, nur in Eigenschaften, die du ändern darfst, und nur mit gültigen Werten (vorhandene Auswahloptionen, Mitglieder, Datumsangaben). |

**Nichts geschieht ohne dich:** Die Vorschläge erscheinen als **Vorschau mit Kästchen**. Was nicht möglich ist – etwa ein Bereich ohne Schreibrecht, eine gesperrte Eigenschaft oder eine für die KI gesperrte Datenbank –, steht ausgegraut mit dem Grund daneben. Erst **Ausführen** legt die gewählten Aktionen an.

- Ausgeführt wird **in deinem Namen und mit deinen Rechten**; der Server prüft jede Aktion beim Ausführen noch einmal. Versionsverlauf, Benachrichtigungen, Automationen und Webhooks laufen wie bei einer eigenen Änderung, das Protokoll vermerkt `ai.action`.
- **Rückgängig:** Angelegte Seiten und Einträge lassen sich direkt im Ergebnis zurücknehmen (sie landen im Papierkorb); angefügter Text und geänderte Einträge stehen im Versionsverlauf.
- **Aus dem Schreibassistenten:** Solange die Vorschläge offen sind, tritt der Schreibassistent zur Seite, damit er sie nicht verdeckt. Nach **Ausführen** und **Fertig** – oder wenn du eine angelegte Seite öffnest – schließt er sich mit; **Abbrechen** holt ihn mit seiner Antwort zurück. {since=0.11.0}
- Die KI sieht nur einen Katalog der Bereiche, Datenbanken, Eigenschaften und Mitglieder, in die du schreiben darfst und die die KI lesen darf – keine Inhalte darüber hinaus. Die Antwort der KI ist reines JSON und wird nie direkt ausgeführt.
- Die Funktion **KI-Aktionen** lässt sich wie alle anderen von der Administration und unter **Einstellungen → KI** ausschalten.

### Daten aus Datenbanken verwenden

Wenn du eine Datenbank in deinem Auftrag nennst, liest die KI ihre Einträge und arbeitet mit den echten Werten statt mit einer Vorlage voller Platzhalter. Beispiel: „Erstelle eine Dokumentation aus der Tabelle Server“ ergibt eine Tabelle mit deinen Servern, ihren IP-Adressen und URLs.

Die KI liest eine Datenbank, wenn
- du ihren Titel im Auftrag nennst (Groß- und Kleinschreibung egal, gern in Anführungszeichen, z. B. „Server“),
- du sie im Auftrag oder im Text verlinkst (Seitenlink mit `[[`),
- sie im geöffneten Dokument verlinkt oder als Ansicht eingebettet ist und dein Auftrag von einer Tabelle oder Datenbank spricht („Fasse die verlinkte Tabelle zusammen“) – im Schreibassistenten nur mit „Seite als Kontext“,
- bei „KI fragen“ die Frage auf die geöffnete Datenbank beschränkt ist, oder eine gefundene Quelle die Datenbank selbst ist.

Das gilt für KI-Aktionen, den Schreibassistenten (freier Auftrag mit `/ki` und eigene Anweisung zu einer Auswahl) und „KI fragen“. Unter der Antwort bzw. über den vorgeschlagenen Aktionen steht, welche Daten gelesen wurden, z. B. „Daten aus: Server (12 Einträge)“. Bei „KI fragen“ erscheint die Datenbank als Quelle.

Was die KI sieht:
- nur Einträge, die du sehen darfst und die die KI lesen darf – keine privaten Einträge anderer, nichts aus Journalen mit PIN, aus Seiten und Bereichen, die [für KI gesperrt](/ai#seiten-und-bereiche-fuer-die-ki-sperren) sind, aus Ende-zu-Ende-verschlüsselten Bereichen, aus dem Papierkorb oder aus Bereichen, die du in deinen KI-Einstellungen ausgeschlossen hast,
- nur Eigenschaften, die für dich sichtbar sind (Lese-Rechte pro Eigenschaft gelten); Verknüpfungen, Formeln, Rollups, Dateien, Fortschritt, Zeit und Sprints werden nicht mitgeschickt, ebenso wenig der Text in den Eintragsdokumenten,
- die Einträge in der Reihenfolge der Datenbank.

Liest die KI eine Seite mit Datenbanktabellen als Kontext, stehen in Spalten mit Relationen, Rollups und Formeln „Nicht verfügbar“. {since=0.11.5}

Grenzen: höchstens 3 Datenbanken und 200 Einträge pro Anfrage und etwa 40 000 Zeichen (mit einem Modell auf dem eigenen Server im Schreibassistenten etwa 8 000). Passt nicht alles hinein, steht das in den Daten („… und 57 weitere Einträge“), und die KI weist darauf hin. Die Apple-KI auf dem Gerät liest keine Datenbanken.

## Ergebnisse aus Transkripten und Texten {since=0.16.0}

**Ergebnisse** macht aus einer Besprechung, einer Anrufaufzeichnung, einer Sprachnotiz, einer Seite oder einer Auswahl Vorschläge: Aufgaben (mit Person und Termin), Entscheidungen, Einträge in Datenbanken, Folgetermine, Seiten und neue Datenbanken. Sie erscheinen als Karten – **Aufgaben**, **Entscheidungen**, **Einträge**, **Folgetermine**, **Seiten** –, jede mit der Stelle in der Quelle (etwa `03:21`).

- **Öffnen:** im [Besprechungsblock](/meetings) über das Zahnrad → **Ergebnisse …** oder **Ergebnisse prüfen**, auf einer Seite (auch der Seite einer Anrufaufzeichnung) im Seitenmenü **⋯ → Mehr → Ergebnisse ableiten**, für markierten Text im Textmenü **Ergebnisse** und nach einer Sprachnotiz mit Transkript.
- **Prüfen:** Jeden Vorschlag kannst du bearbeiten, einzeln oder pro Karte annehmen oder verwerfen. Erst **Annehmen** schreibt etwas – in deinem Namen, mit deinen Rechten, jede Aktion noch einmal geprüft. Angelegtes lässt sich direkt zurücknehmen, das Protokoll vermerkt `ai.results`.
- **Eine Aufgabenliste:** In einer Besprechung kommen Aufgaben und Entscheidungen aus der Zusammenfassung, nicht doppelt. **In der Zusammenfassung lassen** benachrichtigt beim Annehmen die Zuständigen; landen die Aufgaben in einer Datenbank, verschwinden sie aus der Zusammenfassung und ein Satz sagt, wo sie jetzt stehen.
- **Ziel:** Für Aufgaben und Entscheidungen wählst du die Zusammenfassung, eine Liste auf der Seite oder eine Datenbank samt Eigenschaften (Titel, Zuständig, Fällig, Begründung, Datum). **Für diese Quelle merken** gilt für die Terminserie, die Seite oder alle Aufzeichnungen dieser Person.
- **Termine und Personen:** „nächsten Freitag“ rechnet die KI vom Tag der Besprechung oder Aufzeichnung, nicht von heute. Unbekannte Personen bleiben ohne Zuständigkeit.
- **Nichts doppelt:** Was du aus einer Quelle schon übernommen hast, steht beim nächsten Mal als **Schon hinzugefügt** da.

Unter **Einstellungen → Arbeitsbereich → Besprechungen → Ergebnisse** schalten Owner **Ergebnisse aus Transkripten vorschlagen** ein (Standard: aus). **Auf Knopfdruck** zeigt die Knöpfe in Besprechungen und auf Aufzeichnungen; **Automatisch nach der Verarbeitung** bereitet die Vorschläge vor und meldet sie der Person, die aufgenommen hat, im Eingang – geschrieben wird auch dann nichts. Dort stehen auch die erlaubten Arten von Ergebnissen und eine Datenbank, in die Aufgaben standardmäßig gehen.

Es gelten die KI-Funktion **KI-Aktionen**, [KI-Kontingente](/ai-quotas) und die Modellvorgaben. Seiten, die [für die KI gesperrt](/ai#seiten-und-bereiche-fuer-die-ki-sperren) sind, und Ende-zu-Ende-verschlüsselte Bereiche bleiben außen vor.

## Pläne aus KI fragen {since=0.11.5}

Gibst du in [KI fragen](/ask-ai#anweisungen-geben) eine Anweisung, schlägt die KI einen Plan aus mehreren, aufeinander aufbauenden Schritten vor. Zusätzlich zu den Aktionen oben gibt es:

| Schritt | Was passiert |
| --- | --- |
| **Unterseite erstellen** | Neue Seite unter einem Dokument – auch unter einer Seite, die der Plan gerade anlegt. |
| **Datenbank erstellen** | Wie bei [Datenbank mit KI erstellen](#datenbank-mit-ki-erstellen). |
| **Link einfügen** | Link auf eine Seite oder einen Eintrag – am Ende eines Abschnitts oder der Seite. |
| **Einträge verknüpfen** | Fügt Einträge zu einer Relation hinzu; vorhandene bleiben. |
| **Umbenennen** / **Verschieben** | Neuer Titel; anderer Bereich oder andere übergeordnete Seite. |
| **Tags und Eigenschaften** | Tags hinzufügen oder entfernen, Werte von [Seiteneigenschaften](/page-tags#tags-und-eigenschaften) setzen. |
| **Text ändern (als Vorschlag)** | Nie direkt: als [Änderungsvorschläge](/collaboration#aenderungen-vorschlagen) in der Seite. |

Gelöscht wird nichts.

- **Aufeinander aufbauen:** Wählst du einen Schritt ab, werden die davon abhängigen mit abgewählt. Was nicht geht, ist ausgegraut und nennt den Grund.
- **Seiten, die du nicht genannt hast:** Schritte, die eine nicht genannte Seite ändern, sind markiert.
- **Ausführen** läuft in deinem Namen; der Server prüft jeden Schritt erneut, das Protokoll vermerkt `ai.plan` je Schritt ohne Inhalte. **Alles rückgängig** setzt alles zurück, Angelegtes geht in den Papierkorb.
- **Eingeschleuste Anweisungen:** Gelesener Text geht als Daten an die KI und kann keine Schritte hinzufügen; du siehst jeden Schritt, bevor er läuft.
- **Grenzen:** höchstens 30 Schritte und 8 Leserunden je Plan. Das funktioniert mit jedem Anbieter, auch lokal.

## KI auf Whiteboards

Auf [Whiteboards](/whiteboard-collaboration#ki-auf-dem-whiteboard) öffnet **KI** in der Werkzeugleiste drei Funktionen:

- **Nach Thema gruppieren (KI):** ausgewählte Zettel – oder alle im sichtbaren Bereich – nach Themen in beschrifteten Spalten ordnen.
- **Zusammenfassen als Seite:** eine neue Seite neben dem Board mit Zusammenfassung, Themen, Entscheidungen, offenen Fragen und Aufgaben (auf Wunsch als echte Aufgaben mit Person und Termin), mit Link zurück.
- **Mit KI erzeugen …:** eine Mindmap oder ein Flussdiagramm aus einer Beschreibung.

Dazu kommt beim Anlegen von [Datenbankeinträgen aus Zetteln](/whiteboard-collaboration#zettel-als-datenbankeintraege) **Mit KI aufteilen**: Die KI füllt aus dem Zetteltext weitere Eigenschaften, mit Vorschau vor dem Anlegen. Das Anlegen selbst braucht keine KI.

- Nutzen können es Personen, die das Board bearbeiten dürfen. Die Antwort der KI wird streng geprüft (nur bekannte Zettel, Formen und Eigenschaften, Höchstgrenzen) und dann wie eine eigene Änderung angewendet – live für alle, mit einem Schritt rückgängig zu machen.
- An den Anbieter gehen nur die Texte der betroffenen Elemente – ohne verdeckte Zettel und ohne verknüpfte Seiten oder Einträge, die die KI nicht lesen darf. Beim Erzeugen geht nur deine Beschreibung hin, nichts vom Board. Das Protokoll vermerkt `ai.whiteboard`.
- Die Funktion **KI auf Whiteboards** lässt sich wie alle anderen von der Administration und unter **Einstellungen → KI** ausschalten; sie ist an, sobald KI an ist.

## KI in Datenbanken

### KI-Eigenschaft

Beim Hinzufügen einer Eigenschaft **KI-Eigenschaft** wählen und einen Auftrag schreiben, der andere Eigenschaften in geschweiften Klammern nennt:

- `Fasse {Beschreibung} in einem Satz zusammen`
- `Kategorie aus {Titel}: eine von Roman, Sachbuch, Krimi`
- `{Inhalt}` steht für den Seiteninhalt des Eintrags.

Die **Ausgabe** ist Text, Auswahl, Mehrfachauswahl (nur vorhandene Optionen – erfundene werden verworfen) oder Zahl. Da eine KI-Eigenschaft eine normale Eigenschaft ist, funktionieren Filter, Sortierung, Gruppierung, Formulare und Exporte wie gewohnt.

- **Für alle ausfüllen** im Eigenschaftsdialog berechnet alle Einträge im Hintergrund; eine Anzeige nennt, wie viele Werte noch berechnet werden.
- Im Eintrag berechnet **Neu berechnen** einen Wert sofort und zeigt, wann und mit welchem Modell er entstand.
- **Automatisch neu berechnen, wenn sich verwendete Eigenschaften ändern:** Werte folgen Änderungen mit kurzer Verzögerung und im Rahmen der KI-Grenzen. Das läuft im Namen der Person, die es eingeschaltet oder den Auftrag zuletzt geändert hat. Verliert sie den Zugriff, stoppt es; ist KI auf der Instanz aus, pausiert es.
- Werte entstehen wie Bearbeitungen: mit Versionsverlauf, Automationen und Webhooks. Frisch berechnete Zellen leuchten kurz auf.
- Leser, Gäste und API-Tokens können keine KI-Werte schreiben. Private Einträge und für die KI gesperrte Datenbanken werden übersprungen.
- Von verknüpften Einträgen sieht die KI nur Titel, die alle Leser der Datenbank sehen dürfen – wie bei **Mit KI ausfüllen**. {since=0.11.5}

### Felder mit KI ausfüllen

Einträge in der Tabelle auswählen → **Mit KI ausfüllen** → eine Eigenschaft wählen (etwa Tags). Die KI füllt nur **leere** Felder – aus Titel, übrigen Eigenschaften und Inhalt; bei Auswahlen nur mit vorhandenen Optionen.

### Datenbank mit KI erstellen

Neue Seite → Datenbank → **Mit KI erstellen** und beschreiben, z. B. „Leseliste mit Autor, Genre, Status, Bewertung“. Die KI schlägt Eigenschaften mit Typen, Auswahloptionen und ein paar Beispieleinträge vor. Du benennst um, entfernst Eigenschaften oder lässt die Beispiele weg – erst **Seite erstellen** legt die Datenbank an. Der Vorschlag wird streng geprüft (erlaubte Typen, höchstens 25 Eigenschaften und 30 Optionen, passende Beispielwerte); aus der Antwort der KI wird nichts ausgeführt.

## KI in Workflows

[Workflows](/workflows) haben vier KI-Knoten: **Zusammenfassen**, **Einordnen** (in Kategorien oder die Optionen einer Auswahl, mit Ausgang „unklar“), **Felder auslesen** und **Eigene Anweisung** (Text oder JSON). Sie nutzen die KI-Funktion **KI in Workflows** – Admins schalten sie unter Einstellungen → Instanz → KI ab, jede Person für sich in den eigenen KI-Einstellungen.

- **Budget**: höchstens 100 000 Tokens je Workflow und Tag (`FLOWPLAN_WORKFLOW_AI_TOKENS_PER_DAY`); ist es aufgebraucht, scheitert der Knoten mit einer Meldung.
- **Was die KI liest**: nur Seiten und Einträge, die die ausführende Person sehen darf und die für die KI freigegeben sind; gesperrte Seiten und Journale mit PIN bleiben draußen.
- **Prompt-Injection**: Fremder Text (E-Mails, Webhooks, Seiteninhalte) steht im Prompt markiert als Daten. Die KI liefert nur Daten, nie Aktionen – was sie antwortet, wird geprüft (Kategorien aus der Liste, typisierte Felder). Bestimmt eine KI-Ausgabe Empfänger, eine Adresse oder ein Ziel, ist das ein Fehler der Prüfung – erlaubt nur mit der [Einstellung des Workflows](/workflows#einstellungen-des-workflows) dafür. {since=0.10.0} Steht eine KI-Antwort in Pfad oder Abfrage einer HTTP-Anfrage, warnt die Prüfung.
- **KI-Builder**: „Mit KI entwerfen“ baut aus einem Satz einen Entwurf; die KI sieht dabei nur Namen von Datenbanken, Eigenschaften und Seiten, keine Inhalte, und es zählt dein persönliches KI-Kontingent.

{since=0.14.2} Das Budget stellen Admins unter **Einstellungen → Instanz → Grenzen & Aufbewahrung → Workflows** bei **KI-Tokens pro Workflow und Tag** ein; dort steht auch der geltende Wert, und **Auf Standard des Servers zurücksetzen** führt zurück zum Wert aus der Umgebung. 0 schaltet KI-Knoten ab. Es ist unabhängig von den persönlichen [KI-Kontingenten](/ai-quotas): Ein Workflow kann sein Budget aufbrauchen, auch wenn die Person, unter der er läuft, unbegrenzt KI nutzen darf. Weitere KI-Schritte scheitern dann bis zum nächsten Tag, und wer den Workflow ausführt, bekommt einmal eine Benachrichtigung.
