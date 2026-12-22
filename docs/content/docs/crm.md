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
- **Dubletten**: **Kontakte → Dubletten finden** zeigt Einträge mit gleicher E-Mail, gleicher Telefonnummer oder ähnlichem Namen und führt sie zusammen – je Eigenschaft der Wert, den du wählst; Kommentare, Verlauf (auch Anrufe, Notizen und angehängte Mails), Text und Relationen (etwa zu Deals) kommen zum bleibenden Eintrag ([Dubletten finden und zusammenführen](/contacts#dubletten-finden-und-zusammenfuehren)).
- **Auf dem Telefon**: **Kontakte → Als Adressbuch abonnieren (CardDAV)** bringt die Kontakte nur lesend in Apple Kontakte, Thunderbird oder DAVx⁵, mit eigenem Passwort und nur den Eigenschaften, die du ankreuzt ([CardDAV](/contacts#als-adressbuch-abonnieren-carddav)).

## Mails am Datensatz {since=0.16.0}

Hat ein Eintrag eine Eigenschaft vom Typ **E-Mail** mit einer Adresse – ein Kontakt, eine Firma –, zeigt er unter seinen Inhalten den Abschnitt **Mail**: die Mails von, an und in Kopie an diese Adressen, die neuesten zuerst. Mehrere E-Mail-Eigenschaften (oder mehrere Adressen in einer, durch Komma getrennt) zählen alle.

- Gesucht wird **live in deinen entsperrten Postfächern** – deinen eigenen und den mit dir geteilten – im Posteingang, in **Gesendet** und im Archiv (bei Gmail in „Alle Nachrichten“). Die Suche läuft nur in deinem Browser; der Server sieht weder die Mails noch, welche gefunden wurden, und nichts davon wird gespeichert. Jede Person sieht also die Mails ihrer eigenen Postfächer.
- Ist Mail **gesperrt** (oder in diesem Tab noch nicht geöffnet), steht dort **Entsperren**; das öffnet Mail. Nach dem Entsperren zeigt der Eintrag die Mails.
- Ein Klick auf eine Mail öffnet sie im **Mail-Client**. **Schreiben** beginnt eine neue Mail an die (erste) Adresse des Eintrags.
- **Anhängen** hängt eine Mail **bewusst** an den Eintrag. Wie bei einer [Mail-Karte](/mail-client#mail-karten-in-seiten) werden dann Betreff, Absender, Datum und – nur wenn du es ankreuzt – ein kurzer Auszug **unverschlüsselt im Arbeitsbereich** gespeichert, sichtbar für alle, die den Eintrag lesen dürfen; der Dialog sagt das vor dem Speichern. Die ganze Mail öffnet nur, wer das Postfach hat. Angehängte Mails stehen unter **Angehängt**; das Papierkorb-Symbol löst sie wieder vom Eintrag. Anhängen und Lösen dürfen alle, die den Eintrag bearbeiten dürfen.

Den Abschnitt sehen Personen, für die der [Mail-Client](/mail-client) eingeschaltet ist. Angehängte Mails sehen alle mit Zugriff auf den Eintrag auch im **Verlauf**.

## Verlauf am Datensatz {since=0.16.0}

Über den Kommentaren jedes Eintrags wählst du **Kommentare**, **Aktivität** oder **Verlauf**. Der **Verlauf** zeigt alles, was mit dem Eintrag geschah, nach Tagen und in zeitlicher Reihenfolge:

- die **Mails** mit seinen Adressen – live aus deinen entsperrten Postfächern, wie im Abschnitt [Mail](#mails-am-datensatz) – und die angehängten,
- **Serienmails**, die an den Eintrag gingen, mit Betreff und wer sie geschickt hat,
- **Anrufe**, **Treffen** und **Notizen**, die jemand festgehalten hat,
- **Termine** und **Aufgaben** anderer Datenbanken, die den Eintrag verknüpfen: Einträge mit einem Datum und einer [Relation](/properties-and-formulas) zu ihm, etwa Termine aus einem Kalender. Hat ihre Datenbank eine Regel für „erledigt“ (eine Status-Eigenschaft mit „Erledigt“ oder eine Checkbox „Erledigt“), gelten sie als Aufgaben,
- die **Aufgaben** im Inhalt des Eintrags mit Fälligkeit,
- die **Kommentare** und die **Änderungen** des Eintrags.

Darüber stehen **Letzter Kontakt** und **Nächster Schritt**. Mit **Anruf**, **Treffen** und **Notiz** unter dem Verlauf hältst du selbst etwas fest: wann (Standard: jetzt) und was. Flowplan merkt sich, wer es eingetragen hat. Bearbeiten und löschen dürfen alle, die den Eintrag bearbeiten dürfen; lesen alle, die ihn lesen dürfen. Termine und Aufgaben aus Datenbanken, die du nicht öffnen darfst, siehst du nicht.

## Letzter Kontakt und Nächster Schritt {since=0.16.0}

Zwei Eigenschaftstypen füllt Flowplan selbst – füge sie wie jede [Eigenschaft](/database-properties) hinzu:

- **Letzter Kontakt**: das Neueste aus Anrufen, Treffen, angehängten Mails und verknüpften Terminen, die schon begonnen haben. Notizen, Kommentare und Änderungen zählen nicht. Mails, die nur live in deinem Postfach liegen, kennt der Server nicht: Damit eine Mail zählt, hänge sie an. Auch Serienmails zählen nicht.
- **Nächster Schritt**: der früheste offene Termin oder die früheste offene Aufgabe, die mit dem Eintrag verknüpft ist – auch eine überfällige. Der Verlauf nennt dazu ihren Titel.

Beide sind Datumswerte: Du filterst („Letzter Kontakt vor mehr als 30 Tagen“, „Nächster Schritt ist leer“), sortierst und zeigst sie in jeder Ansicht wie ein Datum. Flowplan rechnet sie neu, sobald sich ein Eintrag im Verlauf oder ein verknüpfter Termin ändert, und alle paar Minuten, damit vergangene Termine und Aufgaben im Inhalt mitzählen. Eintippen lassen sie sich nicht.

Alle, die den Eintrag lesen, sehen dieselben Werte. Deshalb zählt nicht, was nicht alle wissen dürfen: private Einträge, Eigenschaften mit eigenen Leserechten und Datenbanken in einem anderen Bereich, der nicht für den ganzen Arbeitsbereich offen ist, oder hinter einer PIN. Im Verlauf sehen es die Personen, die es lesen dürfen.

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
