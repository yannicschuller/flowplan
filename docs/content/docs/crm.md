---
keywords: CRM, Vertrieb, Pipeline, Deals, Verkaufschancen, Forecast, Kunden, Firmen, Kontakte
---

# CRM mit Flowplan

Flowplan wird zum CRM aus Bausteinen, die es schon gibt: verknüpfte Datenbanken für Kontakte, Firmen und Deals, ein Board als Pipeline und ein Dashboard für Forecast und Abschlüsse.

**Mehr zum Thema:** [Vorlagen](/templates) · [Kontakte](/contacts) · [Dashboards](/dashboards) · [Eigenschaften und Formeln](/properties-and-formulas#formeln) · [Mail-Client](/mail-client)

## Kontakte übernehmen und pflegen {since=0.16.0}

Ein CRM ist nur so gut wie seine Kontakte. In einer [Kontakte-Datenbank](/contacts):

- **Import**: Adressbücher als vCard (`.vcf`) über **Kontakte → vCard importieren** oder als CSV über **Importieren**; die üblichen Spalten von Google, Outlook und Thunderbird ordnet Flowplan den Kontakt-Eigenschaften zu ([CSV importieren](/contacts#csv-importieren)). Ist die Firma eine Relation zur Firmen-Datenbank, findet der Import die Firma über ihren Namen; der vCard-Import legt fehlende an.
- **Dubletten**: **Kontakte → Dubletten finden** zeigt Einträge mit gleicher E-Mail, gleicher Telefonnummer oder ähnlichem Namen und führt sie zusammen – je Eigenschaft der Wert, den du wählst; Kommentare, Verlauf, Notizen und Relationen (etwa zu Deals) kommen zum bleibenden Eintrag ([Dubletten finden und zusammenführen](/contacts#dubletten-finden-und-zusammenfuehren)).
- **Auf dem Telefon**: **Kontakte → Als Adressbuch abonnieren (CardDAV)** bringt die Kontakte nur lesend in Apple Kontakte, Thunderbird oder DAVx⁵, mit eigenem Passwort und nur den Eigenschaften, die du ankreuzt ([CardDAV](/contacts#als-adressbuch-abonnieren-carddav)).
