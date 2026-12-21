---
keywords: CRM, Vertrieb, Kunden, Firmen, Kontakte, Einladung, Termin, Teilnehmer
---

# CRM mit Flowplan

Flowplan wird zum CRM aus Bausteinen, die es schon gibt: verknüpfte Datenbanken für Kontakte, Firmen und Deals, der Kalender und der Mail-Client.

**Mehr zum Thema:** [Kontakte](/contacts) · [Datenbanken](/databases) · [Eigenschaften und Formeln](/database-properties) · [Mail-Client](/mail-client)

## Einladungen mit Kontakten verknüpfen {since=0.16.0}

Kommt eine Kalendereinladung (`.ics`) per Mail, übernimmt **In Kalender übernehmen** im [Mail-Client](/mail-client#newsletter-und-einladungen) sie als Eintrag einer Datenbank mit Datum. Unter **Kontakte verknüpfen** wählst du einmal deine **Kontakte-Datenbank**; Flowplan merkt sich die Wahl verschlüsselt in den Mail-Einstellungen.

Der Dialog listet den Organisator und die Teilnehmer der Einladung, ohne deine eigenen Adressen und ohne Räume:

- Wer mit derselben Mailadresse in der Kontakte-Datenbank steht (in einer Eigenschaft vom Typ E-Mail), ist angehakt und wird mit dem neuen Termin verknüpft. Nimm den Haken weg, wenn jemand nicht dazugehören soll.
- Wer noch kein Kontakt ist, wird mit **Als Kontakt anlegen** zum neuen Eintrag mit Name und Mailadresse – und ist dann ebenfalls angehakt.

Verknüpft wird über eine Relation der Termin-Datenbank zur Kontakte-Datenbank. Gibt es keine, legt **Eigenschaft „Kontakte“ anlegen** sie an (dafür musst du die Datenbank bearbeiten dürfen); bei mehreren wählst du unter **Verknüpfen über**. Der Termin steht danach bei jedem verknüpften Kontakt unter **Verknüpft von** (siehe [Datenbanken](/databases)) und in seinem Verlauf.

Nur der Eintrag mit Titel, Zeit und den verknüpften Kontakten kommt auf den Server – die Mail und die Einladung selbst nicht. Dem Absender wird nicht geantwortet.
