---
keywords: CRM, Kontakte, Firmen, Serienmail, Vorlage, Platzhalter, Abmelden, Newsletter, Mail, Verlauf
---

# CRM mit Flowplan

Mit Datenbanken, dem Mail-Client und Aufgaben wird Flowplan zum CRM: Kontakte und Firmen als Datensätze, Mails und Termine dazu, Vorlagen und Serienmails an eine gefilterte Ansicht – ohne dass der Server deine Mails liest.

**Verwandt:** [Mail-Client](/mail-client) · [Kontakte](/contacts) · [Datenbanken](/databases) · [Eigenschaften](/database-properties)

## Vorlagen und Platzhalter {since=0.16.0}

Eine **Vorlage** ist ein Textbaustein mit Betreff. Du legst sie in den **Mail-Einstellungen → Textbausteine** an: Name, **Betreff (macht daraus eine Vorlage)** und Text. Beim Schreiben fügst du sie wie jeden Textbaustein ein (`/` und der Name oder **Textbaustein einfügen**); ein leerer Betreff wird dabei mit dem der Vorlage gefüllt.

Betreff und Text können **Platzhalter** aus dem Datensatz des Empfängers enthalten:

- `{Vorname}`, `{Firma}` oder jede andere Eigenschaft der Datenbank, mit ihrem Namen in geschweiften Klammern. Groß- und Kleinschreibung zählen nicht.
- `{Vorname|zusammen}` setzt „zusammen“ ein, wenn der Wert leer ist.
- Auswahl und Mehrfachauswahl werden mit Komma verbunden, Daten in deiner Sprache geschrieben, Personen mit ihrem Namen, Kontrollkästchen als „ja“ oder „nein“. Verknüpfungen, Rollups und Formeln bleiben leer – nimm dafür einen Ersatz.

Beim normalen Schreiben kommen die Werte aus der Datenbank, die unter **Kontakte aus Datenbank** gewählt ist (siehe [Mail-Client](/mail-client#signatur-textbausteine-und-kontakte)): Hat die Mail genau einen Empfänger mit einem Datensatz dort, werden die Platzhalter gefüllt, sonst gelten beim Senden die Ersatztexte.

## Serienmail an eine Ansicht {since=0.16.0}

In einer Datenbank mit einer E-Mail-Eigenschaft sendet **An diese Ansicht senden …** (das Briefsymbol in der Leiste der Ansicht) jedem Datensatz der Ansicht eine eigene Mail – gefiltert, sortiert und durchsucht wie sie gerade ist. Niemand steht mit anderen in An oder Cc.

1. Ist Mail gesperrt, entsperrst du sie im Dialog mit deiner Mail-Passphrase oder einem Passkey.
2. Wähle das Konto unter **Von**, bei mehreren E-Mail-Eigenschaften die mit der Adresse, und eine **Vorlage** oder schreib Betreff und Text. Die Knöpfe unter dem Text fügen die Eigenschaften als Platzhalter ein.
3. Die **Vorschau** zeigt die Mail jeder Person, mit den Pfeilen blätterst du durch. Unbekannte Platzhalter halten das Senden auf; der Dialog sagt auch, bei wie vielen Personen ein Platzhalter ohne Ersatz leer bleibt.
4. **An … Personen senden** startet. Ein Fortschritt zeigt, wie viele draußen sind; **Anhalten** beendet den Lauf, der Rest bekommt keine Mail.

Gesendet wird von **deinem Browser über dein eigenes Mailkonto**, solange der Tab offen ist; eine Kopie landet wie gewohnt in „Gesendet“. Der Server sieht weder Text noch Mails. Nach jeder gesendeten Mail notiert Flowplan beim Datensatz **Betreff, Zeitpunkt und wer sie geschickt hat** – das sehen alle, die den Datensatz lesen dürfen.

### Grenzen {since=0.16.0}

- **Höchstens 200 Empfänger je Lauf** und wenige Läufe pro Stunde. Zeigt die Ansicht mehr, filtere sie.
- Zwischen zwei Mails liegt eine **Pause**, 10 Sekunden voreingestellt (2 bis 600). Viele Anbieter begrenzen, wie viele Mails pro Minute oder Tag hinausgehen dürfen.
- Nach drei Fehlern in Folge hält der Lauf an; fehlgeschlagene Adressen stehen in der Liste.
- Übersprungen werden Datensätze ohne gültige Adresse, doppelte Adressen und Abgemeldete.
- Die Ansicht braucht Bearbeitungsrechte; verschlüsselte Datenbanken senden keine Serienmails.

## Abmelden {since=0.16.0}

Jede Serienmail endet mit einer **Abmeldezeile** (Pflicht, der Text ist änderbar) und einem persönlichen Link. Die Mail trägt dazu den Kopf `List-Unsubscribe` für das Abmelden mit einem Klick im Mailprogramm. Wer den Link öffnet und **Abmelden** drückt, wird abgemeldet: Flowplan setzt beim Datensatz das Kontrollkästchen, das du im Dialog unter **Abmeldungen ankreuzen in** gewählt hast – ohne eines legt der erste Lauf die Eigenschaft **Abgemeldet** an. Angekreuzte Datensätze und abgemeldete Adressen überspringt jeder weitere Lauf. Das Häkchen entfernst du wie jedes andere, wenn jemand wieder Mails möchte.

Es gibt kein Öffnungs-Tracking: Flowplan erfährt nicht, wer eine Mail gelesen hat.

## Für Administratoren {since=0.16.0}

**Einstellungen → Instanz → Name & Version → Mail → Serienmails erlauben** ist eingeschaltet, solange der Mail-Client an ist. Ausgeschaltet verschwindet **An diese Ansicht senden …**, und der Server startet keinen neuen Lauf; die Abmeldelinks gesendeter Mails gelten weiter.
