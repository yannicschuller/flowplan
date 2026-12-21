---
keywords: CRM, Vertrieb, Pipeline, Deals, Verkaufschancen, Forecast, Kunden, Firmen, Kontakte
---

# CRM mit Flowplan

Flowplan wird zum CRM aus Bausteinen, die es schon gibt: verknüpfte Datenbanken für Kontakte, Firmen und Deals, ein Board als Pipeline und ein Dashboard für Forecast und Abschlüsse.

**Mehr zum Thema:** [Vorlagen](/templates) · [Kontakte](/contacts) · [Dashboards](/dashboards) · [Eigenschaften und Formeln](/properties-and-formulas#formeln) · [Mail-Client](/mail-client)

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
