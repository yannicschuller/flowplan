---
keywords: Projekt, Ticket, Sprint, Scrum, Jira, Epic, Zeiterfassung, Automation, Fälligkeitsdatum, erledigt
new: wann-ist-ein-eintrag-faellig 2026-11-13
---

# Projekte, Tickets und Sprints

Werkzeuge für Teams, die mit Tickets arbeiten – alle optional: Eine Datenbank verhält sich wie bisher, bis du eines davon einrichtest.

Die meisten findest du im Menü **…** rechts in der Werkzeugleiste einer Datenbank: Datensatzvorlagen, **Zeiten auswerten**, unter **Regeln** **Automationen**, **Statusregeln und Erledigt** und **SLA (Fristen)**, unter **Verbindungen** **Git-Anbindung**. {since=0.18.0}

**Mehr zum Thema:** [Git und Issues](/git-and-issues)

## Ticketnummern

Eine Eigenschaft vom Typ **ID (Ticketnummer)** zeigt für jeden Eintrag eine fortlaufende Nummer wie `WEB-123`.

- Das **Präfix** wählst du beim Anlegen; es ist im Arbeitsbereich eindeutig. Eine kopierte Datenbank, eine aus einer Vorlage angelegte und eine wiederhergestellte, deren Präfix inzwischen vergeben ist, bekommen das nächste freie (`WEB2`, `WEB3`, …).
- **Ohne Präfix** {since=0.9.8}: Das Präfix ist optional – leerst du das Feld, zählt die ID einfach hoch (1, 2, 3 …). Verweise wie `WEB-123` in Texten und Git-Commits gibt es nur mit Präfix. Setzt du später eins, behalten die Einträge ihre Nummern (aus 3 wird `WEB-3`), und umgekehrt.
- Nummern werden nie doppelt vergeben, auch nicht nach dem Löschen. Ein wiederhergestellter Eintrag behält seine Nummer.
- **Nächste Nummer** {since=0.14.3}: in den Einstellungen der ID-Eigenschaft – mindestens die höchste Nummer + 1.
- **Vorhandene Nummern übernehmen** {since=0.14.3}: Wird eine Text- oder Zahl-Eigenschaft zur ID, bietet Flowplan an, Werte wie `17`, `0042` oder `PRJ-17` zu den Nummern der Einträge zu machen – mit Vorschau der übernommenen Nummern, der ungültigen Werte und der doppelten. Diese bekommen neue Nummern nach der höchsten; die alten Werte bleiben in „Name (alt)“, ein gemeinsames Präfix der Werte wird vorgeschlagen. Geänderte Nummern ändern Verweise wie `WEB-17`; verknüpfte Git-Commits bleiben. Die [Version](/import-export-versions#versionsverlauf) von davor bringt die alten Nummern zurück. Der [CSV-Import](/import-export-versions#importieren) kann das auch für eine Spalte.
- **Im Text** wird `WEB-123` in jedem Dokument hervorgehoben: Beim Darüberfahren siehst du Titel und Status, <kbd>⌘</kbd>/<kbd>Strg</kbd>-Klick öffnet den Eintrag. Das klappt auch für Text, der vor der ID-Eigenschaft geschrieben wurde.
- Die **Suche** findet Einträge über ihre Nummer, und **Git-Commits** können darauf verweisen (siehe unten).

## Unteraufgaben und Epics

Der Typ **Übergeordneter Eintrag (Unteraufgaben)** lässt Einträge unter einem anderen Eintrag derselben Datenbank stehen – etwa Epic → Story → Aufgabe. Schleifen lehnt Flowplan ab.

- **Im Eintrag** listet **Unteraufgaben** alles Darunterliegende mit Stand; neue legst du dort an.
- **Rechtsklick → Als Untereintrag duplizieren** (Handy: `⋯`) legt eine Kopie mit Eigenschaften und Text unter das Original und öffnet sie. {since=0.17.1}
- **In Tabellen** zeigt **Ansicht → Unteraufgaben als Baum zeigen** die Einträge eingerückt und auf- und zuklappbar.
- **Fortschritt der Unteraufgaben** ist eine eigene Eigenschaft: Sie zeigt den erledigten Anteil über alle Ebenen als Balken.
- **Auf Boards** entstehen Epic-Swimlanes mit **Swimlanes nach** und der Eigenschaft für den übergeordneten Eintrag.

## Wann ist ein Eintrag erledigt?

Sprints, Fortschritt, überfällige Einträge und „Meine Aufgaben“ müssen wissen, wann ein Eintrag erledigt ist. Flowplan erkennt das selbst:
- an einer Status-Auswahl mit einer Option wie „Erledigt“, „Done“, „Terminé“, „Fermé“, „Completato“, „Hecho“ oder „已完成“,
- sonst an einer Checkbox „Erledigt“ (oder „Done“, „Terminé“ …).

Unter **Regeln → Statusregeln und Erledigt** legst du es fest, wenn es anders sein soll. Status wie „Abgelaufen“, „Expiré“ oder „Utilisé“ zählen nicht von selbst als erledigt – sollen sie das, hakst du sie dort an.

## Wann ist ein Eintrag fällig?

„Meine Aufgaben“, die Erinnerungen an fällige Einträge (auch die tägliche Übersicht für Chat-Apps und Webhooks), die Widgets der App und die Schnellerfassung nehmen das Fälligkeitsdatum einer Datenbank. Unter **Regeln → Statusregeln und Erledigt → Fälligkeitsdatum** wählst du:
- **Automatisch** (Standard): eine Datums-Eigenschaft, die wie ein Fälligkeitsdatum heißt – etwa „Fällig“, „Deadline“, „Échéance“ oder „截止日期“, danach Namen wie „Termin“ oder „Gültig bis“ –, sonst die erste Datums-Eigenschaft. Beginnt dort ein Zeitraum (Kalender- oder Zeitleisten-Ansicht), zählt sein Ende, falls gesetzt. {since=0.16.0} Die Auswahl zeigt, welche das gerade ist.
- **Eine bestimmte Datums-Eigenschaft**, z. B. „Fin de validité“ statt „Date d'achat“.
- **Kein Fälligkeitsdatum**: Einträge erscheinen überall ohne Datum und lösen keine Erinnerungen aus.

Wird die gewählte Eigenschaft gelöscht, gilt wieder **Automatisch**.

## Statusregeln

Im selben Dialog schaltest du **Erlaubte Wechsel und Pflichtfelder festlegen** ein:

- **Erlaubte Wechsel**: In der Tabelle „von (Zeile) nach (Spalte)“ nimmst du Haken weg, etwa „Offen → Erledigt“. Dann muss ein Eintrag erst „In Arbeit“ gewesen sein.
- **Pflichtfelder**: Ein Status braucht bestimmte Eigenschaften – z. B. „Erledigt nur mit Lösung“.
- **Nur Verantwortliche**: Manche Status setzen nur Personen mit der Rolle *Verantwortlich* der Datenbank.

Die Regeln gelten überall: in Tabelle und Board, bei Sammeländerungen, für Gäste und für die Git-Anbindung. Ein Wechsel, der nicht passt, wird mit einer Erklärung abgelehnt.

## Automationen

**Regeln → Automationen** erledigt wiederkehrende Handgriffe nach dem Muster *Wenn … nur wenn … dann …*:

- **Wenn**: ein Eintrag erstellt wird, ein Eintrag über ein Formular kommt, sich eine Eigenschaft ändert (wahlweise auf einen bestimmten Wert), ein Datum überschritten ist, eine [SLA](#sla)-Frist gefährdet oder verpasst ist oder es [nach Zeitplan](#geplante-automationen) so weit ist.
- **Nur wenn** (optional): Bedingungen wie „Priorität ist Hoch“, „Zuständig ist leer“ oder „Fällig vor [Heute](/databases#filtern-sortieren-gruppieren)“. {since=0.17.1}
- **Dann**: Eigenschaften setzen, benachrichtigen, eine **Vorlage anwenden** oder eine [Aufgabe erstellen](#aufgaben-erstellen).
  - Werte für Eigenschaften können fest sein oder *heute*, *jetzt*, *die auslösende Person* oder *der Ersteller* lauten.
  - Benachrichtigt werden können die Person in einer Personen-Eigenschaft, der Ersteller, die auslösende Person oder ein bestimmtes Mitglied.
  - **Vorlage anwenden** setzt eine [Datensatzvorlage](/templates#datensatzvorlagen) auf den auslösenden Eintrag – mit ausgefüllten [Platzhaltern](/templates#platzhalter). Wahlweise **nur wenn der Inhalt leer ist** (vorhandener Text bleibt dann unberührt) oder **unten anhängen**. Leere Eigenschaften erhalten die Werte der Vorlage. Jede Regel wendet eine Vorlage pro Eintrag nur einmal an – auch wenn der Status später hin- und herwechselt.

Vorschläge legen die üblichen Regeln mit einem Klick an:
- „Wenn Status → Erledigt, Datum setzen“,
- „Wenn die Fälligkeit überschritten ist, benachrichtigen“,
- „Neue Formular-Einträge zuweisen“,
- „Wenn Status → Genehmigt, Vorlage anwenden“ (wenn die Datenbank Datensatzvorlagen hat).

Beispiel: *Wenn* Status sich auf „Genehmigt“ ändert, *nur wenn* Firma nicht leer ist, *dann* Vorlage „Kickoff“ anwenden. Angewendete Vorlagen stehen im [Aktivitätsprotokoll](/administration#aktivitaetsprotokoll) (`row.template.applied`).

Die **Nachricht** einer Benachrichtigung formatierst du wie die eines Workflows: fett, kursiv, unterstrichen, durchgestrichen, Code, Links, neue Zeilen, `@`-Erwähnungen von Mitgliedern (nur angezeigt – erwähnte Personen werden nicht benachrichtigt) und Formeln wie `$x^2$`. Der Titel des Eintrags bleibt dabei immer Text. Was Posteingang, E-Mail und Push zeigen, steht bei [Person benachrichtigen](/workflow-nodes#benachrichtigen). {since=0.10.0}

Regeln lassen sich einzeln ausschalten.

### Aufgaben erstellen {since=0.11.0}

**Aufgabe erstellen** macht aus einem Ereignis eine Aufgabe, die jemand abhaken kann – wahlweise an einem von zwei Orten:

- **ins Dokument des Eintrags**: eine Aufgabe mit Person und Fälligkeit am Ende des Eintragstexts oder unter einer Überschrift, die du angibst (fehlt sie, entsteht sie am Ende). Sie erscheint in [Meine Aufgaben](/tasks-in-documents#aufgaben-mit-person-und-datum) wie jede Aufgabe.
- **als Eintrag in einer Datenbank**: ein neuer Eintrag in einer Aufgaben-Datenbank deines Arbeitsbereichs. Du wählst, in welche Personen- und Datumseigenschaft Person und Fälligkeit kommen, kannst Auswahl-Eigenschaften wie Priorität oder Status vorbelegen und – wenn die Aufgaben-Datenbank eine Relation zu dieser Datenbank hat – den neuen Eintrag mit dem auslösenden verknüpfen. Hat die Aufgaben-Datenbank einen Status oder ein Erledigt-Häkchen, steht der Eintrag auch in Meine Aufgaben.

Der **Text** nimmt [Platzhalter](/templates#platzhalter) wie bei Datensatzvorlagen: „Nachfassen: {{Titel}} ({{Status}})“ wird mit den Werten des Eintrags ausgefüllt. **Person** ist niemand, die Person in einer Personen-Eigenschaft des Eintrags, die auslösende Person, der Ersteller des Eintrags oder ein bestimmtes Mitglied. **Fällig** zählt Tage ab dem Auslösen („+3“); leer heißt ohne Fälligkeit.

Der Knopf **{}** neben **Aufgabe** und **Unter der Überschrift** – oder `{{` getippt – listet die Eigenschaften und eingebauten Platzhalter zum Einfügen; auch die Überschrift nimmt Platzhalter. {since=0.11.1}

Beispiel: *Wenn* Status sich auf „Erledigt“ ändert, *dann* Aufgabe „Rechnung zu {{Titel}} schreiben“ in der Datenbank „Buchhaltung“, Person „Anna“, fällig +2 Tage, verknüpft über „Projekt“.

> [!NOTE]
> Eine Regel erstellt ihre Aufgabe einmal je Eintrag – auch wenn der Status später hin- und herwechselt. Sie handelt mit den Rechten der Person, die sie gespeichert hat: Wer die Regel speichert, muss in der Aufgaben-Datenbank Einträge erstellen dürfen; Formulare und Gäste lösen sie trotzdem aus. Fehlt dieses Recht später, wird die auslösende Änderung mit einer Meldung abgelehnt, die die Regel nennt. Für einen Eintrag, den diese Person nicht sehen darf, entsteht keine Aufgabe, und Titel verknüpfter Einträge kommen nur so in den Aufgabentext, wie sie sie sehen darf. {since=0.11.5} Einträge, die eine Regel so anlegt, durchlaufen die Regeln ihrer Datenbank einmal; deren Aufgaben erzeugen aber keine weiteren – so entsteht keine Kette. Regeln mit „Aufgabe erstellen“ lassen sich noch nicht im Canvas öffnen.

### Im Canvas öffnen: aus einer Regel wird ein Workflow

Reicht eine Regel nicht mehr – mehrere Schritte, Warten, Freigaben, KI, E-Mails oder andere Dienste –, öffnet das Symbol **Im Canvas öffnen** neben der Regel sie als [Workflow](/workflows): eine Workflow-Seite neben der Datenbank mit der Regel als Entwurf. Die Regel läuft weiter, bis du den Workflow aktivierst; dann wird sie in derselben Änderung durch einen Verweis ersetzt („Erweitert als Workflow“). So läuft nie beides und nie keins von beiden.

Der Unterschied: Eine Regel handelt für die Datenbank, ein Workflow läuft als die Person, die ihn aktiviert – der Aktivieren-Dialog sagt das.

> [!NOTE]
> Regeln laufen auf dem Server, egal wie ein Eintrag sich ändert. Was eine Regel ändert, löst keine weiteren Regeln aus – so entstehen keine Schleifen. Überfällige Einträge prüft Flowplan alle paar Minuten; jede Regel meldet sich einmal je Eintrag und Datum. Scheitert eine, steht das einmal im Posteingang ihres Erstellers, sonst der Eigentümer. {since=0.18.0} Benachrichtigungen erscheinen als „Automationen in Datenbanken“ und lassen sich in den Einstellungen abstellen.

### Geplante Automationen

Mit dem Auslöser **es so weit ist (Zeitplan)** legt eine Regel regelmäßig einen neuen Eintrag an, etwa für Wochenberichte, Monatsabschlüsse oder Wartungen:

- **Wann**: täglich bzw. alle N Tage, wöchentlich bzw. alle N Wochen an einem Wochentag oder monatlich bzw. alle N Monate an einem Tag (der 31. wird in kürzeren Monaten zum letzten Tag), jeweils zu einer Uhrzeit in deiner Zeitzone. Beispiele: „Jeden Montag 09:00“, „Monatlich am 1.“, „Alle 3 Tage“.
- **Dann**: **Datensatz erstellen** aus einer Datensatzvorlage (Eigenschaften und Text) oder leer. Datumsfelder lassen sich relativ zum Termin setzen, z. B. „Fällig: +3 Tage“; 0 heißt am Tag selbst. Oder **Aufgabe erstellen** als Eintrag in einer Aufgaben-Datenbank, etwa „Standup {{Heute}}“ für die Person, die die Regel speichert {since=0.11.0}. Klappt das einmal nicht, gilt der Termin als erledigt, und die Meldung steht in deinem Posteingang.

Der Vorschlag „Jeden Montag 09:00 einen Datensatz anlegen“ richtet das mit der Standardvorlage ein.

> [!NOTE]
> Eine geplante Regel läuft einmal je Termin – auch nach einem Neustart – und erst, seit sie gespeichert ist. Von Terminen, an denen der Server nicht lief, läuft nur der letzte, einmal. Die Einträge legt die Regel im Namen der Person an, die sie zuletzt geändert hat; hat diese kein Bearbeitungsrecht mehr oder ist die Datenbank gesperrt, ruht die Regel. Ein- und Ausschalten ändert die Person nicht.

Wiederkehrende Aufgaben, deren nächster Eintrag erst entsteht, wenn der vorige erledigt ist, stellst du im Eintrag ein, siehe [Wiederkehrende Aufgaben](/databases#wiederkehrende-aufgaben).

## WIP-Limits

In einem Board legst du unter **Ansicht → WIP-Limits** eine Höchstzahl je Spalte fest, z. B. „In Arbeit: 3“.

- Der Spaltenkopf zeigt dann `2/3`.
- Wird es mehr, ist die Spalte markiert.
- Mit **sperren** nimmt die Spalte keine weiteren Einträge an – egal, von wo sie kommen.

## SLA {since=0.16.0}

**Regeln → SLA (Fristen)** gibt neuen Einträgen Fristen für die **erste Antwort** und die **Lösung**, in **Arbeitszeit** (Arbeitstage, Uhrzeiten, Zeitzone, Feiertage).

- **Fristen**: für alle gleich oder je Wert einer Auswahl wie der Priorität.
- **Erste Antwort**: der erste Statuswechsel oder ein Kommentar eines Mitglieds, das den Eintrag nicht angelegt hat. **Lösung**: der Eintrag ist [erledigt](#wann-ist-ein-eintrag-erledigt).
- **Pause**: In gewählten Status wie „Wartet auf Kunde“ steht die Uhr.
- **Ampel**: Die Eigenschaft „SLA“ zeigt die Restzeit – grün im Plan, gelb gefährdet, rot verpasst, grau pausiert, ✓ eingehalten – und ist filterbar, etwa für Dashboard-Kacheln.
- **Gefährdet** (einstellbar) und **verpasst** benachrichtigen die Personen des Eintrags und die Verantwortlichen und lösen Automationen und [Workflows](/workflow-nodes) aus.

## Sprints

Eine Ansicht vom Typ **Sprints (Backlog und Planung)** plant Arbeit in Zeitabschnitten. **Sprints einrichten** legt beim ersten Mal die Eigenschaft „Sprint“ und den ersten Sprint an.

- **Planen**: Einträge aus dem **Backlog** in einen Sprint ziehen – mit der Maus am Eintrag, auf Touchgeräten den Griff ⋮⋮ kurz halten und ziehen –, oder über **Verschieben nach**, auch am Handy. Mit der Tastatur: Griff fokussieren, <kbd>Leertaste</kbd>, mit <kbd>↑</kbd>/<kbd>↓</kbd> den Abschnitt wählen, <kbd>Leertaste</kbd> oder <kbd>Enter</kbd> legt ab, <kbd>Esc</kbd> bricht ab.
- **Sprint**: Name, Start, Ende und Ziel; **+ Sprint** schließt den nächsten an.
- **Starten** und **Abschließen**: Beim Abschluss wählst du, wohin Offenes geht – in den nächsten Sprint oder zurück ins Backlog.
- **Umfang messen in**: Anzahl Einträge oder eine Zahl-Eigenschaft wie Story Points.
- **Burndown**: Der laufende Sprint zeigt die verbleibende Arbeit pro Tag gegen die ideale Linie.
- **Velocity**: Abgeschlossene Sprints zeigen, was geplant und was erledigt wurde.

## Zeiterfassung

Eine Eigenschaft vom Typ **Zeiterfassung** summiert die Zeit, die an einem Eintrag gearbeitet wurde. Optional zeigt sie daneben eine Schätzung aus einer Zahl-Eigenschaft in Stunden.

- **Im Eintrag**: **Start** und **Stopp** – ein laufender Timer pro Person, ein neuer stoppt den alten.
- **In der Ansicht**: **Ansicht konfigurieren → Zeiterfassung-Knopf zeigen** (Tabelle, Liste, Board, Galerie; standardmäßig aus) setzt auf jeden Eintrag ▶️. Ein Klick startet deinen Timer dort, der laufende Eintrag zeigt ⏹️ mit der vergangenen Zeit. Nur wer dort Zeit erfassen darf, sieht den Knopf. {since=0.14.0}
- **Nachtragen**: Dauer als `45m`, `1h 30m` oder `1,5h`, mit Datum und Notiz. Verantwortliche wählen auch andere Mitglieder; es zählt als deren Zeit. {since=0.17.0}
- **Korrigieren**: Du löschst eigene Einträge, Verantwortliche alle.
- **… → Zeiten auswerten**: der Zeitbericht dieser Datenbank, umschaltbar auf den ganzen Arbeitsbereich ([Zeitberichte und Abrechnung](#zeitberichte-und-abrechnung)); diesen auch unter **Einstellungen → Zeiten**.

Falscher Eintrag? **Rückgängig** im Hinweis **Timer gestartet: …** (oder ⌘Z / Strg+Z) löscht den Zeiteintrag und lässt den vorigen Timer weiterlaufen. {since=0.14.2}

### Zeitberichte und Abrechnung

Der Zeitbericht fasst die Zeiteinträge einer Datenbank oder des ganzen Arbeitsbereichs zusammen.

- **Zeitraum**: Diese Woche (ab Montag), Dieser Monat, Letzter Monat oder ein eigener Zeitraum mit Start- und Enddatum (höchstens drei Jahre). Es gilt die Zeitzone des Servers.
- **Filter**: Person, Datenbank (im Arbeitsbereich), Projekt, Abrechnungsstatus und abrechenbar ja/nein. **Projekt** ist der Eintrag, auf den die erste Relation eines Eintrags zeigt (nicht die Eltern-Relation von Unteraufgaben). Einträge ohne Relation stehen unter **Ohne Projekt**.
- **Gruppieren** nach Person, Projekt, Eintrag, Datenbank, Tag oder Woche. Oben stehen die Summen (gesamt, offen, abgerechnet, nicht abrechenbar und – mit Stundensätzen – der Betrag), darunter ein Balkendiagramm und eine Tabelle je Gruppe. Ein Klick auf einen Balken filtert danach.
- **Zeiteinträge**: die einzelnen Einträge mit Datum, Person, Eintrag, Projekt, Notiz, Dauer und Abrechnungsstatus (die ersten 1000; der Export enthält alle).
- **Export**: **CSV** (Komma, Dezimalpunkt), **CSV für Excel** mit Semikolon, Dezimalkomma und BOM für ein deutsches Excel. Formelartige Zellen beginnen mit einem Apostroph.
- **Drucken** gibt Summen, Diagramm und Tabelle aus (auch als PDF); aufgeklappte Zeiteinträge kommen mit.

**Wer was sieht**: Jede Person sieht ihre eigenen Zeiteinträge und die Einträge anderer an Datensätzen, die sie lesen darf. Ist die Zeiterfassungs-Eigenschaft für jemanden [verborgen](/properties-and-formulas#sichtbarkeit-von-eigenschaften), sieht er dort nur seine eigenen Zeiten. Eigene Zeiten an einem Datensatz, der inzwischen privat ist, erscheinen ohne Titel als „Eintrag ohne Zugriff“.

**Abrechnungsstatus**: Jeder Zeiteintrag ist **offen**, **abgerechnet** oder **nicht abrechenbar**. Den Status ändert, wer den Datensatz und die Zeiterfassungs-Eigenschaft bearbeiten darf – einzeln in der Liste der Zeiteinträge oder mit **Als abgerechnet markieren** für alle offenen Einträge der aktuellen Auswahl. Nicht abrechenbare Einträge und laufende Timer bleiben. Jede Änderung steht im Aktivitätsprotokoll (`time.billing`).

**Stundensätze** (optional): Eigentümer des Arbeitsbereichs legen unter **Stundensätze** einen Satz je Person und/oder je Projekt fest, dazu die Währung (z. B. EUR, CHF). Ein Projektsatz geht dem Satz der Person vor. Beträge sehen Mitglieder mit Bearbeitungsrechten; Lesende und Gäste nur Stunden.

## Einträge aus allen Datenbanken

**Meine Aufgaben** zeigt zusammen mit den Aufgaben aus Dokumenten die Einträge aller Datenbanken des Arbeitsbereichs, die einen Status oder ein Erledigt-Häkchen haben, in einer Liste ([Meine Aufgaben](/tasks-in-documents#aufgaben-mit-person-und-datum)). {since=0.9.8} Standardmäßig sind das die offenen, die dir zugewiesen sind – über irgendeine Personen-Eigenschaft.

- Filtern kannst du nach Fälligkeit und Person; **Quelle: Datenbanken** zeigt nur Einträge, unter **Nur Datenbanken:** wählst du Datenbank und Suchtext. {since=0.9.8}
- Welches Datum als Fälligkeit gilt, legt jede Datenbank fest – siehe [Wann ist ein Eintrag fällig?](#wann-ist-ein-eintrag-faellig)
- **Als Ansicht speichern** macht daraus eine eigene, persönliche Ansicht, z. B. „Alle meine offenen Tickets in allen Projekten“.

## Import aus Jira und Trello

**Importieren** (oder die Datei hineinziehen) nimmt einen Jira-CSV-Export (alle Felder) oder einen Trello-JSON-Export. {since=0.14.1}

Daraus entsteht eine neue Datenbank mit Tabelle und Board. Übernommen werden:
- Status bzw. Liste, Priorität, Typ, Labels, Termine und Story Points,
- Zuständige – als Personen-Eigenschaft, wenn alle Mitglieder sind,
- Checklisten und übergeordnete Vorgänge als Unteraufgaben,
- Beschreibungen als Inhalt und Kommentare als Kommentare,
- Anhänge als Links (die Dateien bleiben bei Jira bzw. Trello).
