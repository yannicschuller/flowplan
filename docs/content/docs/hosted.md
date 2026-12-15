---
keywords: gehostet, Hetzner, inaktive Konten, Kontolöschung, Flowplan Cloud, Cloud, app.flowplan.org, SaaS, Hosting, Datenstandort, Deutschland, DSGVO, Sicherung, Backup, Tarife, Preise, Free, Plus, Pro, Team, Grenzen, Speicher, KI-Kontingent, Creem, Anthropic, Export, Umzug auf eigenen Server, selbst hosten, kündigen
---

# Flowplan gehostet

Unter [app.flowplan.org](https://app.flowplan.org) betreiben wir Flowplan für dich: nichts zu installieren, mit denselben Funktionen wie auf einem eigenen Server.

## Was du bekommst

- **Dasselbe Flowplan.** Jede Funktion gibt es auch ohne bezahlten Tarif; die Tarife erweitern nur Ressourcen. Selbst gehostet bleibt Flowplan kostenlos und vollständig ([Installation](/installation)).
- **Updates und Sicherungen sind inklusive.** Du betreibst keinen Server, die Seiten unter „Betreiben“ betreffen dich also nicht.
- **Sofort loslegen:** [app.flowplan.org](https://app.flowplan.org) öffnen und **Konto erstellen** wählen ([Erste Schritte](/first-steps)). Die [Desktop-App](/desktop-app) und die [Apps für iPhone, iPad und Android](/mobile-apps) schlagen beim ersten Start `https://app.flowplan.org` vor.

## Wo deine Daten liegen

- **Server in Deutschland:** Der gehostete Dienst läuft bei Hetzner in einem Rechenzentrum in Deutschland; die Sicherungen liegen ebenfalls in Deutschland, getrennt vom Server im Object Storage von Hetzner.
- **Was gespeichert wird:** dein Konto (Name, E-Mail-Adresse, das Passwort nur als sicherer Hash, Passkeys), deine Inhalte (Seiten, Datenbanken, Kommentare, Dateien) und Nutzungsdaten wie Anmeldungen, Sitzungen, das Aktivitätsprotokoll und Versionen. Das liegt auf unseren Servern und in unseren Sicherungen.
- **Kein Tracking, keine Werbung:** keine Analyse in der App, und keine Daten werden zu Werbezwecken weitergegeben.
- **KI nur, wenn du sie einschaltest:** Die KI-Funktionen des gehosteten Dienstes nutzen Claude von Anthropic.
- **Zahlungen** laufen über Creem (Armitage Labs OÜ, Tallinn, Estland) als Händler. Der Abrechnungsdienst speichert keine Zahlungsdaten und sieht deine Inhalte nie: Er findet dein Konto nur über die E-Mail-Adresse und setzt oder entfernt die Gruppe deines Tarifs in Flowplan.
- Die Einzelheiten – Rechtsgrundlagen, Auftragsverarbeiter, Speicherdauer, deine Rechte – stehen in der [Datenschutzerklärung](https://flowplan.org/datenschutz) und in den [Bedingungen der Tarife](https://billing.flowplan.org/agb).

## Sicherungen des gehosteten Dienstes

- **Laufend und täglich:** Die Datenbank wird laufend gesichert, dazu kommt jeden Tag eine vollständige Kopie. Die letzten sieben Tageskopien werden aufbewahrt.
- **Getrennt und verschlüsselt:** Die Sicherungen liegen nicht auf dem Server selbst, sondern im Object Storage von Hetzner in Deutschland. Die Kopien werden verschlüsselt, bevor sie den Server verlassen.
- **Für den Dienst als Ganzes:** Die Sicherungen sind dafür da, den Dienst nach einem Ausfall wiederherzustellen, nicht für einzelne Seiten. Lässt du dein Konto löschen, werden deine persönlichen Daten gelöscht, und die Sicherungen überschreiben sich innerhalb ihrer Aufbewahrungsfrist.

Für eigene Versehen brauchst du uns nicht: Gelöschte Seiten warten im Papierkorb, und jede Seite hat ihren [Versionsverlauf](/import-export-versions#versionsverlauf). Willst du eine eigene Kopie, exportiere deinen Arbeitsbereich ab und zu (unten) – die [Offline-Kopie](/storage-and-backups#offline-kopien-sind-keine-sicherung) auf deinen Geräten ist keine Sicherung.

## Konten ohne Nutzung

Damit keine verwaisten Konten liegen bleiben, räumt der gehostete Dienst unbenutzte Konten auf:

- **Nach 90 Tagen ohne Anmeldung** ruht ein Konto: Deine Inhalte bleiben erhalten. Melde dich an und bestätige den Link, den wir dir per E-Mail schicken – dann ist es wieder aktiv.
- **Nach 120 Tagen ohne Nutzung** wird es gelöscht. 14 Tage und 3 Tage vorher bekommst du je eine E-Mail mit dem Datum und einem Link, mit dem du dein Konto behältst.

Das Löschen läuft wie beim [Löschen deines Kontos](/sign-in): Deine persönlichen Daten werden gelöscht, Beiträge in geteilten Arbeitsbereichen bleiben ohne deinen Namen. Nutzt du Flowplan länger nicht, [exportiere deine Inhalte](#export-und-umzug-auf-deinen-eigenen-server) vorher, wenn du sie behalten willst.

## Tarife und Grenzen

Die Tarife erweitern **Ressourcen**: Dateispeicher, die Größe einzelner Uploads, das monatliche KI-Kontingent (in Tokens gezählt) und die verfügbaren KI-Modelle. Es gibt **Free** und die bezahlten Tarife **Plus**, **Pro** und **Team**, dazu eine **Speicher-Erweiterung**. Die aktuellen Preise und Grenzen stehen auf der [Preisseite](https://billing.flowplan.org/preise).

- **Dein Verbrauch:** **Einstellungen → Speicher & KI** zeigt Speicher- und KI-Verbrauch und woher deine Grenzen kommen ([Speicher & KI in den Einstellungen](/account-limits#speicher-ki-in-den-einstellungen)).
- **KI-Kontingent aufgebraucht:** Plus und Pro laufen mit dem kleinsten Modell weiter; bei Free pausiert die KI bis zum nächsten Monat.
- **Über der Speichergrenze:** Es wird nichts gelöscht. Deine Dateien bleiben lesbar und herunterladbar; nur neue Uploads sind gesperrt, bis du wieder unter der Grenze bist.
- **Bezahlen und kündigen:** monatlich oder jährlich über den Checkout von Creem, in Euro oder US-Dollar mit der Umsatzsteuer deines Landes. Du kannst jederzeit zum Ende des bezahlten Zeitraums kündigen; danach gelten die kostenlosen Grenzen. Schlägt eine Zahlung fehl, bleibt der Tarif sieben Tage aktiv. Plus kannst du einmal pro Konto ohne Zahlungsdaten testen.
- **Team:** Eine Person kauft Plätze und vergibt sie per E-Mail an Flowplan-Konten; ein Platz gilt, sobald die eingeladene Person zustimmt.

## Export und Umzug auf deinen eigenen Server

Deine Inhalte gehören dir – du kannst sie jederzeit mitnehmen:

::: steps

1. Im gehosteten Flowplan **Einstellungen → Import & Export → Export → Arbeitsbereich als ZIP** herunterladen – für jeden Arbeitsbereich, den du mitnehmen willst.
2. Flowplan auf deinem eigenen Server [installieren](/installation) und das erste Konto anlegen.
3. Dort unter **Einstellungen → Import & Export** **Sicherungen → Flowplan-Archiv wiederherstellen** wählen. Die Inhalte kommen als Kopie in neuen privaten Bereichen an ([Inhaltsarchiv](/import-export-versions#inhaltsarchiv)).

:::

- Das Archiv enthält, was **du** sehen darfst: Seiten, Datenbanken mit Ansichten und Einträgen, Dokumente, Kommentare, Versionen, Vorlagen, Tags und Dateien. Private Bereiche und Einträge anderer bleiben draußen – die exportieren sie selbst.
- **Konten gehören nicht dazu:** Lade die anderen Personen auf deine Instanz neu ein und teile die Bereiche mit ihnen; importierte Bereiche sind privat, Freigabelinks und Formulare sind noch nicht aktiv.
- Für lesbare Kopien außerhalb von Flowplan – Markdown, PDF, Word, E-Book – siehe [Export](/export).
- Um ganz zu gehen, löschst du dein Konto unter **Einstellungen → Konto & Sicherheit → Konto löschen** ([Anmeldung](/sign-in)). Deine persönlichen Daten werden gelöscht; Beiträge in gemeinsamen Arbeitsbereichen bleiben ohne deinen Namen erhalten.
