---
keywords: CRM, Vertrieb, Pipeline, Deals, Verkaufschancen, Forecast, Kunden, Firmen, Kontakte, Team-Postfach, geteiltes Postfach, Zuweisung, Status, interne Notiz, Helpdesk, Support, Serienmail, Vorlage, Platzhalter, Abmelden, Newsletter, Mail, Verlauf, Einladung, Termin, Teilnehmer
---

# CRM mit Flowplan

Flowplan wird zum CRM aus Bausteinen, die es schon gibt: verknüpfte Datenbanken für Kontakte, Firmen und Deals, ein Board als Pipeline und ein Dashboard für Forecast und Abschlüsse. Mit dem Mail-Client kommen Mails und Termine mit deinen Kontakten dazu, ein Team-Postfach in geteilten Postfächern, Vorlagen und Serienmails an eine gefilterte Ansicht – ohne dass der Server deine Mails liest.

**Mehr zum Thema:** [Vorlagen](/templates) · [Kontakte](/contacts) · [Dashboards](/dashboards) · [Eigenschaften und Formeln](/properties-and-formulas#formeln) · [Mail-Client](/mail-client) · [Datenbanken](/databases) · [Eigenschaften](/database-properties)

## Vorlage CRM {since=0.16.0}

**Vorlagen → Sonstiges → CRM** legt eine Startseite an und darunter drei verknüpfte [Datenbanken](/databases) und ein [Dashboard](/dashboards). Die Startseite erklärt den Aufbau und verlinkt alles; die Beispieleinträge zeigen, wie es zusammenhängt, und lassen sich einfach löschen. Die Vorlage gibt es in der Sprache, in der du Flowplan nutzt.

- **Deals**: jede Verkaufschance mit **Phase** (Lead, Qualifiziert, Angebot, Verhandlung, Gewonnen, Verloren), **Betrag**, **Wahrscheinlichkeit** in Prozent, **Erwartetem Abschluss**, **Verantwortlich**, **Nächster Schritt** und den Relationen **Firma** und **Kontakt**. **Gewichteter Wert** ist eine [Formel](/properties-and-formulas#formeln): Betrag × Wahrscheinlichkeit.
- **Kontakte**: eine [Kontakte-Datenbank](/contacts) mit Kontaktkarte, Position, E-Mail und Telefon, dazu die Firma und die Deals der Person.
- **Firmen**: Art (Kunde, Interessent, Partner), Branche, Website und Ort, ihre Kontakte und Deals; **Deal-Volumen** zählt die Beträge ihrer Deals zusammen (ein [Rollup](/properties-and-formulas#rollups)).

Die Relationen gelten in beide Richtungen: Trägst du bei einem Deal einen Kontakt ein, steht der Deal auch beim Kontakt.

### Pipeline und Ansichten

In **Deals** ist **Pipeline** ein Board nach Phase: Zieh einen Deal in die nächste Spalte, sobald er weiterkommt. Daneben stehen die Tabellen **Offen** (ohne Gewonnen und Verloren, mit der Summe von Betrag und gewichtetem Wert), **Gewonnen**, **Verloren** und **Abgeschlossen** sowie der Kalender **Abschlüsse** nach erwartetem Abschluss. Gewonnene und verlorene Deals gelten als erledigt.

Eigene Phasen fügst du wie bei jeder Auswahl-Eigenschaft hinzu. Die Wahrscheinlichkeit trägst du je Deal ein, etwa 60 % für ein Angebot.

### Das Vertriebs-Dashboard

Das Dashboard **Vertriebs-Dashboard** zeigt über die Deals:

- **Offene Pipeline** und **Gewichteter Forecast**: die Summe der Beträge und der gewichteten Werte aller offenen Deals.
- **Gewonnen** und **Verloren**: die Summe der Beträge.
- **Pipelinewert je Phase**: ein Balkendiagramm der offenen Deals.
- **Forecast je Monat**: der gewichtete Wert nach dem Monat des erwarteten Abschlusses.
- **Gewonnen und verloren**: ein Ringdiagramm der abgeschlossenen Deals.
- Die **Pipeline** als Board zum Arbeiten.

Jede Person sieht im Dashboard nur, was sie in den Deals sehen darf. Sind Dashboards für den Arbeitsbereich ausgeschaltet, legt die Vorlage nur die drei Datenbanken an.

Die Vorlage entsteht nur mit Verbindung zum Server und gibt es nicht als Marketplace-Paket.

## Kontakte übernehmen und pflegen {since=0.16.0}

Ein CRM ist nur so gut wie seine Kontakte. In einer [Kontakte-Datenbank](/contacts):

- **Import**: Adressbücher als vCard (`.vcf`) über **Kontakte → vCard importieren** oder als CSV über **Importieren**; die üblichen Spalten von Google, Outlook und Thunderbird ordnet Flowplan den Kontakt-Eigenschaften zu ([CSV importieren](/contacts#csv-importieren)). Ist die Firma eine Relation zur Firmen-Datenbank, findet der Import die Firma über ihren Namen; der vCard-Import legt fehlende an.
- **Dubletten**: **Kontakte → Dubletten finden** zeigt Einträge mit gleicher E-Mail, gleicher Telefonnummer oder ähnlichem Namen und führt sie zusammen – je Eigenschaft der Wert, den du wählst; Kommentare, Verlauf, Notizen und Relationen (etwa zu Deals) kommen zum bleibenden Eintrag ([Dubletten finden und zusammenführen](/contacts#dubletten-finden-und-zusammenfuehren)).
- **Auf dem Telefon**: **Kontakte → Als Adressbuch abonnieren (CardDAV)** bringt die Kontakte nur lesend in Apple Kontakte, Thunderbird oder DAVx⁵, mit eigenem Passwort und nur den Eigenschaften, die du ankreuzt ([CardDAV](/contacts#als-adressbuch-abonnieren-carddav)).

## Team-Postfach {since=0.16.0}

In einem [geteilten Postfach](/mail-client#postfaecher-teilen) arbeitet das Team gemeinsam an Unterhaltungen. Über der geöffneten Unterhaltung (am Telefon darunter) stehen:

- **Zugewiesen an** – jemand mit Zugriff auf das Postfach, oder **Niemand**.
- **Status** – **Offen**, **Wartet** oder **Erledigt**. Kommt nach **Wartet** oder **Erledigt** eine neue Mail, ist die Unterhaltung wieder offen („Neue Antwort“).
- **Interne Notiz** – Notizen nur für das Team. Sie werden nie gesendet; der Absender sieht sie nie. Löschen kann jede Person ihre eigenen.

Über der Liste wählst du die Ansicht: **Alle**, **Meine**, **Nicht zugewiesen**, **Offen**, **Wartet** und **Erledigt**. Jede Zeile zeigt, wem sie zugewiesen ist und ihren Status. Gezählt werden die geladenen Mails; **Ältere laden** holt mehr.

Was dir zugewiesen ist, siehst du, sobald du Mail entsperrst: als Hinweis und im Mail-Tab unter dem Postfach („2 Unterhaltungen dir zugewiesen“). Der Server schickt dazu nichts – er kennt die Zuweisungen nicht.

**Datenschutz.** Zuweisungen, Status und Notizen speichert dein Browser verschlüsselt mit dem Schlüssel des geteilten Postfachs. Der Server sieht nur, dass sich etwas geändert hat – nie wer, was oder zu welcher Mail. Wer aus dem Postfach entfernt wird, kann nach dem neuen Schlüssel nichts mehr davon lesen. Wird das Teilen beendet oder das Postfach gelöscht, sind Zuweisungen und Notizen weg.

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

## Einladungen mit Kontakten verknüpfen {since=0.16.0}

Kommt eine Kalendereinladung (`.ics`) per Mail, übernimmt **In Kalender übernehmen** im [Mail-Client](/mail-client#newsletter-und-einladungen) sie als Eintrag einer Datenbank mit Datum. Unter **Kontakte verknüpfen** wählst du einmal deine **Kontakte-Datenbank**; Flowplan merkt sich die Wahl verschlüsselt in den Mail-Einstellungen.

Der Dialog listet den Organisator und die Teilnehmer der Einladung, ohne deine eigenen Adressen und ohne Räume:

- Wer mit derselben Mailadresse in der Kontakte-Datenbank steht (in einer Eigenschaft vom Typ E-Mail), ist angehakt und wird mit dem neuen Termin verknüpft. Nimm den Haken weg, wenn jemand nicht dazugehören soll.
- Wer noch kein Kontakt ist, wird mit **Als Kontakt anlegen** zum neuen Eintrag mit Name und Mailadresse – und ist dann ebenfalls angehakt.

Verknüpft wird über eine Relation der Termin-Datenbank zur Kontakte-Datenbank. Gibt es keine, legt **Eigenschaft „Kontakte“ anlegen** sie an (dafür musst du die Datenbank bearbeiten dürfen); bei mehreren wählst du unter **Verknüpfen über**. Der Termin steht danach bei jedem verknüpften Kontakt unter **Verknüpft von** (siehe [Datenbanken](/databases)) und in seinem Verlauf.

Nur der Eintrag mit Titel, Zeit und den verknüpften Kontakten kommt auf den Server – die Mail und die Einladung selbst nicht. Dem Absender wird nicht geantwortet.

## Für Administratoren {since=0.16.0}

**Einstellungen → Instanz → Name & Version → Mail → Serienmails erlauben** ist eingeschaltet, solange der Mail-Client an ist. Ausgeschaltet verschwindet **An diese Ansicht senden …**, und der Server startet keinen neuen Lauf; die Abmeldelinks gesendeter Mails gelten weiter.
