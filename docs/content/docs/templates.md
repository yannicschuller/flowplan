---
keywords: Dokumentvorlage, Seitenvorlage, Eintragsvorlage, Datensatzvorlage, Vorlage bearbeiten, Vorlage, Template, Tagesvorlage, Platzhalter
---

# Vorlagen

Vorlagen sind gespeicherte Seiten – Dokumente, Datenbanken oder ganze Seitenbäume –, aus denen neue Seiten entstehen. Dazu kommen Eintragsvorlagen innerhalb einer Datenbank.

Mehr Vorlagen – aus der Community und offizielle von Flowplan, auch für Workflows, Whiteboards, Erscheinungsbilder und automatische Links – findest du im [Flowplan Marketplace](https://marketplace.flowplan.org).

## Startervorlagen

**Vorlagen** in der Seitenleiste – oder **Aus Vorlage** im Dialog **Neue Seite** – zeigt {{facts.templates}} eingebaute Vorlagen in {{facts.templateCategories|word}} Kategorien, jeweils mit Beispieleinträgen und passenden Ansichten:

| Kategorie | Vorlagen |
| --- | --- |
| Projekte | Projektplanung, Produkt-Roadmap, Sprint-Board, Projektsteckbrief, Roman / Buchprojekt |
| Meetings | Meeting-Notizen, Besprechungsnotiz, 1:1-Gespräch, Retrospektive, Besprechungsprotokolle |
| Wissen & Dokumentation | Team-Wiki, Anleitung, Diagramm-Seite, Entscheidungsprotokoll, FAQ |
| Planung & Ziele | OKR-Ziele, Quartalsplanung, Content-Kalender, Budgetplanung |
| Persönlich | Aufgabenliste, Leseliste, Gewohnheiten-Tracker, Reiseplanung |
| Sonstiges | Kontakte & Kunden, Bewerbungen, Inventar, Eventplanung, Service-Desk, CRM |

Ein Klick öffnet den Dialog **Neue Seite** mit der gewählten Vorlage. Hast du dort schon einen Namen eingegeben, bleibt er stehen; sonst steht der Name der Vorlage im Feld – markiert, sodass du ihn einfach überschreibst. **Enter** legt die Seite an. Datumswerte der Beispiele werden relativ zum heutigen Tag gesetzt.

Die **Diagramm-Seite** ist eine Seite in voller Breite mit einem leeren [draw.io-Diagramm](/math-and-code#formeln-diagramme-und-code); draw.io öffnet sich, sobald die Seite erstellt ist (wenn die Instanz draw.io nutzt).

Sobald es [eigene Vorlagen](#eigene-vorlagen) gibt, steht gleich nach **Alle** die Kategorie **Eigene Vorlagen**: Sie zeigt nur die gespeicherten Vorlagen – deine eigenen („Nur für mich“), die des Arbeitsbereichs und die für alle Arbeitsbereiche – ohne die eingebauten.

Öffnest du die Galerie aus dem Dialog **Neue Seite**, landet die Seite dort, wo du sie anlegen wolltest – im gewählten Bereich und unter der gewählten Seite –, auch mit einer eigenen Vorlage. Schließt du die Galerie, bist du wieder im Dialog.

Das gilt genauso für eigene Vorlagen: **Verwenden** führt in den Dialog **Neue Seite**, wo du der Seite einen eigenen Namen gibst, bevor sie entsteht. Der Name der Vorlage ist nur der Vorschlag.

### Vorlagen aus mehreren Datenbanken {since=0.14.2}

Einige eingebaute Vorlagen legen eine Startseite an und darunter mehrere [Datenbanken](/databases), verbunden über beidseitige [Relationen](/properties-and-formulas#relationen). Die Startseite erklärt den Aufbau und verlinkt die Datenbanken; die Beispieleinträge zeigen, wie alles zusammenhängt, und lassen sich einfach löschen.

- **Roman / Buchprojekt** (Projekte): *Szenen* mit Nummer, Kapitel, Akt, Status, Perspektive, Figuren, Ort, Handlungsstrang und Wortzahl; *Kapitel*, die die Wörter ihrer Szenen zählen; *Figuren* mit Rolle, Alter, Beziehungen und Bild; *Orte & Welt* – Ort, Gebäude, Region, Welt, Gegenstand oder Organisation, verschachtelt über **Gehört zu**; *Quellen* mit Autor:in, Jahr, Link oder DOI und Zitat, an Szenen und Figuren gehängt über **Belege**. Das Board **Plot-Matrix** zeigt Kapitel als Spalten und Handlungsstränge als Zeilen. [Erwähnungen](/links-and-mentions#erwaehnungen-in-farbe) von Figuren tragen die Farbe ihrer Rolle, Szenen die ihres Handlungsstrangs.
- **Service-Desk** (Sonstiges): ein kleines Ticketsystem. *Tickets* mit Ticketnummer (SD-1 …), Status mit Erledigt-Werten, Priorität, Kategorie, Bearbeitung, der E-Mail-Adresse der **Anfragenden Person**, Kontakt und Geräten; festen Kommentaren; den Ansichten **Offen**, **Meine Tickets** und **Neu und unzugewiesen** und einem **Anfrage-Formular** nur für Mitglieder. *Kontakte* als [Kontakte-Datenbank](/contacts), *Geräte* mit Art, Modell, Seriennummer, Person, Garantie und Status. Dazu der Workflow **Bei Gelöst: Antwort an Anfragende** als Entwurf. Die Startseite führt durch die Einrichtung – siehe [Service-Desk einrichten](/inbound-email#service-desk-einrichten). {since=0.14.3}
- **CRM** (Sonstiges): *Deals* mit Phase, Betrag, Wahrscheinlichkeit, erwartetem Abschluss und **Gewichtetem Wert** als Formel, verknüpft mit *Kontakten* (eine [Kontakte-Datenbank](/contacts)) und *Firmen*; dazu ein [Dashboard](/dashboards) mit Pipelinewert je Phase, Forecast je Monat, Gewonnen und Verloren. Mehr unter [CRM mit Flowplan](/crm#vorlage-crm). {since=0.16.0}

Diese Vorlagen entstehen nur mit Verbindung zum Server und gibt es nicht als Marketplace-Paket.

### Lernkarten als Vorlage {since=0.10.0}

Drei eingebaute Vorlagen sind [Lernkarten-Stapel](/flashcards): **Lernkarten-Datenbank** (Wissen) mit einer Beispielkarte je Kartentyp, auch Multiple Choice und Bildverdeckung; **Vokabeln** (Persönlich) – Wort und Übersetzung zum Eintippen in beide Richtungen, Akzente zählen, der Beispielsatz als Hinweis, eine Lernen-Ansicht für Lektion 1; **Flowplan-Tastenkürzel** (Wissen) – „Was macht ⌘ K?“ und umgekehrt, die Tasten für Mac und für Windows und Linux in eigenen Spalten. Wer Windows oder Linux nutzt, wählt unter **Karten einrichten** die Spalte **Windows und Linux** als Vorderseite.

Ein Stapel als Vorlage – eingebaut, gespeichert, exportiert oder aus dem Marketplace, dort in seiner Kategorie mit dem Schlagwort **Lernkarten** – bringt Kartenzuordnung, Lernen-Ansichten, Lücken und Bildverdeckungen mit, nie den Lernstand einer Person.

## Eigene Vorlagen

::: steps

1. Auf einer Seite **Seitenaktionen → Als Vorlage speichern …**.
2. Name, Kategorie und Sichtbarkeit wählen:
   - **Nur für mich**,
   - **Arbeitsbereich**: alle Mitglieder dieses Arbeitsbereichs,
   - **Alle Arbeitsbereiche** der Instanz,
   - **Öffentliche Galerie** (nur Admins): auch ohne Konto sichtbar.

:::

### Vorlagen eines Bereichs oder des ganzen Arbeitsbereichs

Wie [Tags und Eigenschaften](/page-tags#geltungsbereich-arbeitsbereich-oder-bereich) gehört eine eigene Vorlage **zu einem Bereich** oder **zum ganzen Arbeitsbereich**. Beim Speichern ist **Nur in diesem Bereich** (dem Bereich der Seite) voreingestellt; **Im ganzen Arbeitsbereich** speichern nur Eigentümer (private Vorlagen jeder). Was es vor dieser Unterscheidung gab, gilt im ganzen Arbeitsbereich.

- **Die Galerie** zeigt zuerst die Vorlagen des Bereichs, in dem die neue Seite entsteht, und die des Arbeitsbereichs. Öffnest du sie über **Vorlagen** in der Seitenleiste, ist das der Bereich, in dem du gerade bist: der Bereich der offenen Seite, sonst der zuletzt geöffneten, sonst der erste aufgeklappte. {since=0.9.8} Im Filter unter **Deine Vorlagen** steht dieser Bereich als **„…“ und Arbeitsbereich** zuerst, danach jeder andere Bereich ebenso – mit ihm siehst du dessen Vorlagen und die des Arbeitsbereichs – und zuletzt **Alle Bereiche**. {since=0.9.8} Die Seite entsteht trotzdem im aktuellen Bereich. Ein Etikett nennt den Bereich oder „Arbeitsbereich“. Vorlagen eines Bereichs sehen nur, wer ihn öffnen darf – bei privaten Bereichen auch Eigentümer des Arbeitsbereichs nicht. {since=0.17.1}
- **Vorlagen für den ganzen Arbeitsbereich** verwenden nur Tags und Eigenschaften des ganzen Arbeitsbereichs. Trägt die Seite Tags oder Eigenschaften ihres Bereichs, nennt Flowplan sie; **Speichern** nimmt sie dann aus der Vorlage (oder du machst sie vorher arbeitsbereichsweit).
- **Eine Vorlage aus einem anderen Bereich verwenden:** Bringt sie Tags oder Eigenschaften ihres Bereichs mit, fragt ein Zwischenschritt für jede: **zuordnen** (zu einem gleichnamigen oder anderen Tag bzw. einer Eigenschaft gleichen Typs im Zielbereich), **kopieren** (in den Zielbereich, Voreinstellung ohne gleichnamigen) oder **entfernen**.
- **Kopieren** legt eine Kopie der Vorlage für einen anderen Bereich (oder den Arbeitsbereich) an – mit demselben Zwischenschritt; kopierte Tags und Eigenschaften entstehen dabei gleich im Zielbereich. **Bearbeiten → Gilt** verschiebt die Vorlage selbst dorthin.

Vorlagen speichern eigene Kopien der Dateien und bleiben verwendbar, auch wenn die Quellseite gelöscht wird. Auch die [Tags und Eigenschaftswerte](/page-tags#tags-und-eigenschaften) der Seite kommen mit; neue Seiten aus der Vorlage bekommen sie (fehlende Tags werden angelegt). Datenbank-Vorlagen enthalten Ansichten, Einträge samt Inhalten, Eintragsvorlagen und die Formulargestaltung. Vorlagen lassen sich umbenennen, privat oder geteilt schalten und in den Papierkorb legen. Im **Vorlagen-Papierkorb** holt **Wiederherstellen** eine Vorlage zurück, **Endgültig löschen** löscht sie samt ihren Dateien, und **Vorlagen-Papierkorb leeren** löscht alle, die du verwalten darfst (deine eigenen; als Eigentümer alle des Arbeitsbereichs; Vorlagen für alle Arbeitsbereiche nur Admins). Bereits erstellte Seiten bleiben erhalten. Nach der [Papierkorb-Frist](/pages-and-spaces#papierkorb) (Standard 30 Tage) werden Vorlagen im Papierkorb automatisch gelöscht.

Eigene Dokument- und Datenbankvorlagen kannst du im [Marketplace](/marketplace) veröffentlichen (**Im Marketplace veröffentlichen …** in der Zeile der Vorlage). Vorlagen aus dem Marketplace übernimmst du mit **In Flowplan öffnen** dort oder als `.flowplan-template`-Datei über **Vorlage importieren**.

### Inhalt einer Vorlage bearbeiten {since=0.11.5}

Unter **Vorlagen** wählst du bei deiner Vorlage **Bearbeiten** und dann unter **Inhalt**:

- **Inhalt bearbeiten** öffnet einen Entwurf – eine Seite aus der Vorlage, die nur du siehst (nicht in der Seitenleiste, nicht in der Suche). Bearbeite ihn wie jede Seite, bei Datenbanken auch Ansichten und Einträge. **Vorlage speichern** schreibt alles in die Vorlage, **Verwerfen** wirft den Entwurf weg. Öffnest du es erneut, machst du im selben Entwurf weiter; unberührte Entwürfe werden nach 7 Tagen gelöscht.
- **Aus Seite ersetzen …** nimmt nach einer Rückfrage den Inhalt einer bestehenden Seite derselben Art als neuen Inhalt der Vorlage. Die Seite selbst bleibt unverändert.

Bereits aus der Vorlage erstellte Seiten ändern sich nicht. Den Inhalt ändern darf, wer die Vorlage auch umbenennen darf: ihr Ersteller oder ein Eigentümer des Arbeitsbereichs.

### Platzhalter in Seitenvorlagen {since=0.12.3}

Auch eine eigene Dokumentvorlage kann [Platzhalter](#platzhalter) enthalten – wie eine Eintragsvorlage, nur ohne Datenbank. Erstellst du über **Neue Seite** eine Seite aus der Vorlage, setzt Flowplan einmal die Werte ein: im Titel, in Überschriften, im Text, in Tabellen und Hinweisen sowie in Text-Eigenschaften. Beispiel: eine Vorlage „Kickoff {{Kunde}}“ mit der Eigenschaft *Kunde* = „ACME“ ergibt die Seite „Kickoff ACME“.

- **`{{Eigenschaft}}`** – der Wert einer [Eigenschaft](/page-tags#tags-und-eigenschaften), wie ihn die Vorlage mitbringt. Groß- und Kleinschreibung spielen keine Rolle.
- **`{{Titel}}`** ist der Titel, den du im Dialog **Neue Seite** vergibst (ohne einen der Name der Vorlage). **`{{Heute}}`** (auch `{{Datum}}`), **`{{Jetzt}}`**, **`{{Ersteller}}`** und **`{{Ich}}`** (wer die Seite erstellt) sowie **`{{Bereich}}`** (der Bereich der neuen Seite) sind eingebaut, ebenso die englischen Namen (`{{Title}}`, `{{Today}}`, `{{Now}}`, `{{Creator}}`, `{{Me}}`, `{{Space}}`). Heißt eine Eigenschaft genauso, gilt die Eigenschaft.
- Im Entwurf einer Vorlage (**Inhalt bearbeiten**) setzt das Symbol **{ }** in der Leiste oben Platzhalter an der Schreibmarke ein; dort bleiben sie stehen.

Es gelten dieselben Regeln wie bei Eintragsvorlagen: Werte erscheinen als reiner Text, leere Eigenschaften ergeben leeren Text, unbekannte Platzhalter bleiben stehen. Die Werte werden nur beim Erstellen eingesetzt – ändert sich später eine Eigenschaft, bleibt der Text, wie er ist.

### Eigenschaftswerte beim Erstellen {since=0.13.2}

Bringt die gewählte Vorlage [Eigenschaften](/page-tags#tags-und-eigenschaften) mit, zeigt der Dialog **Neue Seite** unter der Vorlage den Abschnitt **Eigenschaftswerte**: jede Eigenschaft der Vorlage in ihrer Reihenfolge, mit dem passenden Feld – Text, Zahl, Datum, Auswahl und Mehrfachauswahl (mit ihren Optionen), Checkbox, URL, E-Mail, Telefon und Person (die Mitglieder). Das gilt auch, wenn du die Vorlage über **tippe, um eine andere zu wählen** wechselst.

- In jedem Feld steht schon der Wert der Vorlage. Lässt du es, wie es ist, bekommt die Seite diesen Wert; leerst du es, bleibt die Eigenschaft leer. Alle Felder sind freiwillig.
- Was du einträgst, wird der Eigenschaftswert der neuen Seite – und zwar bevor die Platzhalter eingesetzt werden: `{{Kunde}}` im Text wird also zu dem Kunden, den du hier eingibst.
- Automatische Eigenschaften (erstellt/bearbeitet am, von) sind nicht dabei; sie setzt Flowplan selbst.
- Ein ungültiger Wert (etwa Text in einer Zahl) wird abgelehnt, und es entsteht keine Seite.
- Bei vielen Eigenschaften (mehr als etwa acht) scrollt der Abschnitt im Dialog. In verschlüsselten Bereichen gibt es ihn nicht – deren Seiten haben keine Eigenschaften.

Über die [API](/openapi) nimmt `page.create` die Werte im Feld `properties` (nach Eigenschafts-ID oder Name), `template.properties` nennt die Eigenschaften einer Vorlage. Ohne `properties` bleibt alles wie bisher.

**Seitenvorlagen und Eintragsvorlagen:** Seitenvorlagen (Dokumente, Datenbanken) erstellen ganze Seiten – gespeichert über **Seitenaktionen → Als Vorlage speichern …**, verwendet bei **Neue Seite**. Eintragsvorlagen gehören zu einer Datenbank und füllen neue Einträge (siehe unten); geändert werden sie mit **Bearbeiten** in der Datenbank.

## Eintragsvorlagen

In einer Datenbank öffnet **Eintragsvorlagen** die Vorlagen für Einträge: Eigenschaftswerte und Inhalt werden bei jedem neuen Eintrag übernommen. Eine Vorlage kann Standard sein, sodass **Neu** sie automatisch nutzt.

Der Pfeil neben **Neu** zeigt die Vorlagen, ab acht mit Suchfeld. Die Nadel neben einer Vorlage macht sie zum Standard dieser Ansicht: **Neu** nutzt sie dort statt der Standardvorlage der Datenbank, auch in einer [verknüpften Ansicht](/views). Ein zweiter Klick hebt das auf. Auf dem Handy wählst du sie beim Anlegen unter **Vorlage**. {since=0.18.0}

Eine Vorlage entsteht aus einem Eintrag: Inhalt schreiben, dann **Als Vorlage speichern**. Zum Ändern wählst du in **Eintragsvorlagen** bei der Vorlage **Bearbeiten** – ein Entwurf öffnet sich als Eintrag; speichere ihn mit **Als Vorlage speichern** und unter **Speichern als** mit **„…“ ersetzen**. Die Vorlage behält dabei ihre Rolle als Standardvorlage und in Automationen. Den Entwurfseintrag kannst du danach löschen.

### Platzhalter

Text in doppelten geschweiften Klammern wird beim Anwenden durch die Werte des Eintrags ersetzt – im Titel, in Überschriften, im Text, in Tabellen und Hinweisen sowie in Text-Eigenschaften der Vorlage. Beispiel: *„Kickoff {{Firma}} am {{Termin}}“*.

- **`{{Eigenschaft}}`** – der Wert einer Eigenschaft der Datenbank. Groß- und Kleinschreibung spielen keine Rolle.
- **`{{Titel}}`**, **`{{Heute}}`** (auch `{{Datum}}`), **`{{Jetzt}}`**, **`{{Ersteller}}`**, **`{{Ich}}`** (wer die Vorlage anwendet) und **`{{Datenbank}}`** sind eingebaut. Die englischen Namen (`{{Title}}`, `{{Today}}`, `{{Date}}`, `{{Now}}`, `{{Creator}}`, `{{Me}}`, `{{Database}}`) funktionieren ebenso. Heißt eine Eigenschaft genauso (etwa „Datum“), gilt die Eigenschaft.
- **`{{Bereich}}`** (auch `{{Space}}`) ist der Name des Bereichs, in dem die Datenbank liegt. {since=0.12.3}
- Das Symbol **{ }** neben **Inhalt** eines Eintrags (**Platzhalter einfügen**) setzt Platzhalter an der Schreibmarke ein und listet alle Eigenschaften der Datenbank.

Werte erscheinen wie in der Tabelle: Datumsangaben in deiner Sprache und im Datumsformat der Eigenschaft, Mehrfachauswahl durch Kommas getrennt, Verknüpfungen als Titel der verknüpften Einträge, Personen mit Namen, Checkboxen als ✓ oder ✗. Leere Eigenschaften ergeben leeren Text; unbekannte Platzhalter bleiben stehen. Werte werden immer als reiner Text eingesetzt, nie als Formatierung oder HTML. Eigenschaften, die nur bestimmte Personen sehen dürfen, bleiben leer – der Text ist für alle sichtbar, die den Eintrag sehen.

Eigenschaften umbenennen ist kein Problem: Vorlagen merken sich die Eigenschaft, nicht nur ihren Namen. Im Entwurf einer Vorlage bleiben die Platzhalter stehen.

`{{Eigenschaft}}` in einer Vorlage wird **einmal** eingesetzt, beim Erstellen des Eintrags. Soll der Text der Eigenschaft folgen, wähl sie im Entwurf mit `@` unter **Dieser Eintrag**: Jeder neue Eintrag zeigt dann [seinen eigenen aktuellen Wert](/links-and-mentions#eigenschaft-eines-eintrags-im-text). Schreibst du eine neue Vorlage in einem normalen Eintrag, wird ein getipptes `{{Eigenschaft}}` ebenfalls zu so einem Wert; den Platzhalter setzt das Symbol **{ }** ein. {since=0.18.0}

### Eine Datenbank je Eintrag {since=0.12.3}

Eine Vorlage kann keine eigene Datenbank enthalten, wohl aber eine [verknüpfte Datenbank](/views#nur-die-eintraege-dieses-eintrags) mit dem Filter *Relation ist Dieser Eintrag*. So zeigt jeder Eintrag, den du aus der Vorlage anlegst, nur seine eigenen Einträge der gemeinsamen Datenbank – etwa jedes Projekt seine Aufgaben –, und **Neu** dort verknüpft neue Einträge gleich mit ihm.

### Vorlage auf einen bestehenden Eintrag anwenden

Im Menü **…** eines geöffneten Eintrags oder per Rechtsklick auf eine Zeile wählst du **Mehr → Vorlage anwenden …** {since=0.18.0}, dann die Vorlage und was mit dem vorhandenen Inhalt geschieht:

- **Nur anwenden, wenn der Inhalt leer ist** – hat der Eintrag schon Text, sagt Flowplan das und ändert nichts.
- **Unten anhängen** – der Text der Vorlage kommt unter den vorhandenen Text.

Vorhandener Text wird nie überschrieben, ausgefüllte Eigenschaften bleiben; nur leere Eigenschaften erhalten die Werte der Vorlage. Der vorherige Inhalt bleibt als Version erhalten, und **Rückgängig** im Hinweis stellt ihn wieder her. Dafür braucht es Bearbeitungsrechte am Eintrag; Workflow-Regeln der Datenbank gelten auch hier. Automatisch geht das mit einer [Automation](/projects-and-tickets#automationen).

## Datenbank duplizieren {since=0.18.0}

**Duplizieren** im `…`-Menü einer Datenbank kopiert Eigenschaften, Ansichten, Einträge, Eintrags- und PDF-Vorlagen samt den Einstellungen: wann ein Eintrag erledigt ist, Fälligkeit, Statusregeln, Sprints, SLA, Vokabular, Lernkarten, kompakter Kopf und gesperrte Kommentare. Automationen kommen mit, wenn sie nur Einträge der Datenbank ändern oder anlegen; sie handeln dann mit deinen Rechten.

Nicht übernommen wird, was die Datenbank teilt oder verbindet: Freigabelinks, Veröffentlichungen, Berechtigungen, Webhooks, Git- und Issue-Abgleich, Kalender, E-Mail-Eingang sowie Automationen, die Personen benachrichtigen oder Aufgaben anlegen. Das Formular ist zunächst ausgeschaltet, und KI-Eigenschaften aktualisieren sich nicht mehr von selbst. Einträge und Eigenschaften, die du nicht siehst, fehlen in der Kopie.

## Öffentliche Vorlagengalerie

Unter `/templates` stehen die eingebauten Vorlagen und alle Vorlagen mit der Sichtbarkeit **Öffentliche Galerie** auch ohne Konto bereit, nach Kategorien gefiltert, jeweils mit Vorschau. **In meinem Arbeitsbereich verwenden** öffnet nach der Anmeldung den Dialog **Neue Seite** mit der Vorlage – Name prüfen oder überschreiben, dann **Seite erstellen**. Nur Admins können eigene Vorlagen in die Galerie geben.

## Whiteboard-Vorlagen

Im Whiteboard fügt **Vorlagen** eine Retrospektive, ein Kanban, eine Mindmap, eine SWOT-Analyse oder ein Flussdiagramm an der aktuellen Stelle ein.

Eigene Whiteboard-Vorlagen lassen sich unter **Eigene Vorlagen** über das Marketplace-Symbol im [Marketplace](/marketplace) veröffentlichen; hochgeladene Bilder und Eintragskarten bleiben dabei im Arbeitsbereich.

## Workflow-Vorlagen

Eine neue Workflow-Seite bietet sechs Vorlagen – von „Unterseiten auf der Übersicht verlinken“ bis „Webhook → Eintrag“. Ein kurzer Assistent fragt die Lücken ab (Seite, Datenbank, Eigenschaft, Person …) und legt den Entwurf an. Siehe [Workflows](/workflows#wie-ein-workflow-beginnt).
