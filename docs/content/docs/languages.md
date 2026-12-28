---
keywords: Sprache, Übersetzung, Japanisch, 日本語, Englisch, English (US), übersetzen helfen, translate.flowplan.org, Community, Uhrzeit, 24 Stunden, 12 Stunden, AM/PM
new: beim-uebersetzen-helfen 2026-11-17
---

# Sprachen und Übersetzungen

Flowplan gibt es in {{facts.languages|word}} Sprachen: **Japanisch** (日本語) **und Englisch**. Englisch ist britisches Englisch und zusätzlich gibt es **English (US)**: Datumsangaben mit dem Monat zuerst, Wochen ab Sonntag und die Oberfläche in [amerikanischer Schreibweise](#englisch-britisch-oder-amerikanisch). Japanisch ist die Voreinstellung.

> [!TIP]
> Hilf mit, Flowplan in deine Sprache zu bringen: Auf [translate.flowplan.org](https://translate.flowplan.org) übersetzt du direkt im Browser, angemeldet mit GitHub – [so geht’s](#beim-uebersetzen-helfen).

## Sprache wählen

Flowplan folgt der Sprache deines Browsers; Browser in jeder anderen Sprache bekommen Japanisch. Unter **Einstellungen → Darstellung & Sprache → Sprache** wählst du aus der Liste 日本語 🇯🇵, English 🇬🇧 oder English (US) 🇺🇸 – sie gilt dann auf allen Geräten, auch für E-Mails und Push-Hinweise; **Automatisch (folgt dem Browser)** nimmt die Festlegung zurück und wählt für Browser auf amerikanischem Englisch (`en-US`) English (US), für andere englische Browser Englisch und für alle übrigen Japanisch. Auf der Anmeldeseite öffnet der kleine Knopf in der Fußzeile (z. B. **🇯🇵 JA**) ein Menü mit diesen Sprachen. {since=0.15.0}

Datum, Uhrzeit und Zahlen folgen der Sprache (Japanisch: `ja-JP`, z. B. „2026年10月15日“; Englisch: `en-GB`, z. B. „15 Oct 2026“; English (US): `en-US`, z. B. „Oct 15, 2026“). {since=0.15.0} Kalender beginnen die Woche in English (US) am Sonntag, in Japanisch und Englisch am Montag – sofern die Ansicht keinen eigenen Wochenbeginn hat.

### Uhrzeit: 24 oder 12 Stunden {since=0.14.0}

Unter **Einstellungen → Darstellung & Sprache → Uhrzeit** legst du fest, wie Flowplan Uhrzeiten zeigt: **24 Stunden** („21:05“) oder **12 Stunden** („9:05 PM“) – unabhängig von der Sprache, auf allen Geräten. Ein Beispiel neben der Auswahl zeigt das Format gleich. **Automatisch** (die Voreinstellung) folgt in der App für iPhone, iPad und Android der 24-Stunden-Einstellung des Telefons, auch wenn du sie änderst, während die App im Hintergrund ist; im Browser und in der Desktop-App folgt es dem Regionalformat, das der Browser für die Sprache von Flowplan angibt – Englisch mit einem Browser auf `en-GB` oder `en-DK` zeigt 24 Stunden, mit `en-US` 12. {since=0.14.3} Nennt der Browser für diese Sprache keine Region, folgt es der Sprache – English (US) zeigt dann 12 Stunden, alle anderen Sprachen 24. Mit 12 Stunden steht keine führende Null davor („1:00 PM“, nicht „01:00 PM“). {since=0.14.3}

Das gilt für Uhrzeiten überall in der Oberfläche, etwa „An diesem Tag erledigt“ im [Journal](/journal), Meine Aufgaben, Chat, Besprechungen, Erinnerungen und Daten im Text. Datumseigenschaften in Datenbanken folgen ihr ebenfalls, außer die Eigenschaft legt selbst 24 oder 12 Stunden fest. {since=0.16.0} Auch E-Mails, Push-Hinweise, Chat-Apps, Einladungen zu Besprechungen und Live Activities zeigen Uhrzeiten in deinem Format. Bei **Automatisch** nehmen sie das Format, das dein Gerät zuletzt gemeldet hat – Flowplan merkt es sich, wenn du die Web-App, die Desktop-App oder die App öffnest; vorher gilt die Sprache. {since=0.16.0}

Was du selbst anlegst – Seiten, Datenbanken, Eigenschaften –, bleibt in der Sprache, in der es entstanden ist. Vorlagen und Beispielinhalte gibt es auf Deutsch und Englisch; Konten auf Japanisch bekommen die englischen. Womit neue [Office-Dateien](/office-editing) beginnen können (Brief, Rechnung, Pitch und so weiter), gibt es in allen Sprachen. {since=0.17.0}

### Englisch: britisch oder amerikanisch {since=0.17.0}

**English** schreibt durchgehend britisch, **English (US)** durchgehend amerikanisch:

| | English | English (US) |
| --- | --- | --- |
| Schreibweise | colour, favourite, centre, licence, cancelled | color, favorite, center, license, canceled |
| Endungen | customise, organise, summarise | customize, organize, summarize |
| Wörter | tick off, on holiday | check off, on vacation |
| Datum | 26 Nov 2026 | Nov 26, 2026 |
| Wochenbeginn | Montag | Sonntag |

Das gilt für die Oberfläche, E-Mails, Push-Hinweise, Meldungen des Servers, „Was ist neu“ und mitgelieferte Vorlagen. Was du selbst schreibst, bleibt, wie es ist. Diese Dokumentation nennt die britischen Beschriftungen.

## Beim Übersetzen helfen

Auf **[translate.flowplan.org](https://translate.flowplan.org)** übersetzt die Community Flowplan direkt im Browser – ohne Git, ohne eigene Werkzeuge und ohne die Kataloge selbst anzufassen. Übersetzt werden die Texte der Web-App, der App für iPhone, iPad und Android (mit Widgets, Siri-Befehlen und den Texten in den App-Stores) und der Desktop-App. Heute sind das **Französisch**, **vereinfachtes Chinesisch**, **Russisch**, **Polnisch**, **Portugiesisch** und, für die Web-App, **traditionelles Chinesisch** {since=0.14.2}; Deutsch und Englisch sind die Originale und werden dort nur angezeigt. Das Werkzeug ist kostenlos, ohne Tracking und Open Source ([flowplan-translate auf GitHub](https://github.com/yannicschuller/flowplan-translate)).

::: steps

1. Auf [translate.flowplan.org](https://translate.flowplan.org) mit **GitHub** anmelden. Zum Stöbern und Lesen brauchst du kein Konto.
2. Einen **Teil** (z. B. die Web-App oder die Texte im App Store) und eine **Sprache** wählen.
3. Texte übersetzen oder vorhandene Übersetzungen verbessern. Neben dem englischen Original siehst du den deutschen Text und die Begriffe aus dem Glossar; Platzhalter wie `{0}` und Längengrenzen prüft das Werkzeug schon beim Tippen.
4. Deine Vorschläge prüft ein Reviewer (der Maintainer). Angenommene Übersetzungen gehen als **Pull Request** in die Repositorys von Flowplan und kommen mit der nächsten Version in die Apps.

:::

Wer übersetzt, steht im Pull Request und im Commit als **Co-Autor** – deine Beiträge erscheinen also auch in deinem GitHub-Profil.

Du vermisst eine Sprache? Wünsch sie dir mit einem [Issue auf GitHub](https://github.com/yannicschuller/flowplan/issues/new/choose) – weitere Sprachen kommen auf Anfrage dazu.

## Wie die Übersetzung funktioniert

Deutsch und Englisch stehen direkt im Code nebeneinander. Jede weitere Sprache ist ein **Katalog** im Ordner `locales/` der App, der den englischen Text auf die Übersetzung abbildet:

```json
{
  "Sign in": "Se connecter",
  "{0} commented on “{1}”": "{0} a commenté « {1} »"
}
```

- `locales/en.json` enthält alle Texte der App (über 3.500) und ist die Vorlage für Übersetzungswerkzeuge. Die Datei wird erzeugt, nicht von Hand bearbeitet.
- `{0}`, `{1}` … stehen für Werte wie Namen oder Zahlen. Sie müssen in der Übersetzung vorkommen, ihre Reihenfolge darf sich ändern.
- Ein leerer oder fehlender Eintrag zeigt den englischen Text – eine Sprache kann also Schritt für Schritt wachsen, und neue Texte der App brechen nie etwas.

## Eine Sprache hinzufügen

> [!TIP]
> Diese Schritte sind für Entwicklerinnen und Entwickler, die eine Sprache im Code der App anlegen. Um eine vorhandene Sprache zu verbessern, ist [translate.flowplan.org](#beim-uebersetzen-helfen) der einfachere Weg – und eine neue Sprache wünschst du dir mit einem Issue.

::: steps

1. Katalog anlegen, z. B. für Italienisch:

   ```sh
   npm run i18n -- --add it
   ```

   Das erzeugt `locales/it.json` mit allen Texten und leeren Übersetzungen.
2. Übersetzen – von Hand oder mit einem Werkzeug wie Weblate, Crowdin, POEditor oder Lokalise (Format „JSON key-value“ bzw. „i18next JSON“, Quelldatei `locales/en.json`). Maschinelle Übersetzung (z. B. DeepL) eignet sich als Entwurf; Platzhalter und HTML-Tags bitte unverändert lassen.
3. Sprache anmelden: in `modules/i18n/i18n.ts` unter `LANGUAGES` mit Namen und Datumsformat (`it: { name: "Italiano", tag: "it-IT" }`) und in `modules/i18n/i18n-catalogs.ts` den Katalog importieren. Damit sie in der Sprachauswahl steht, trägst du sie außerdem in `modules/i18n/i18n.ts` unter `LOCALES` ein. {since=0.15.0}
4. Prüfen:

   ```sh
   npm run i18n -- --check            # Fortschritt und falsche Platzhalter
   npm run i18n -- --check --missing  # was noch fehlt, mit Fundstelle im Code
   ```

:::

Die Sprache erscheint danach in der Auswahl auf der Anmeldeseite und im Profil, und Browser in dieser Sprache bekommen sie automatisch.

## Kataloge aktuell halten

Nach Änderungen an Texten im Code sammelt `npm run i18n` alle Texte neu: neue kommen leer in jeden Katalog, nicht mehr verwendete fallen heraus, vorhandene Übersetzungen bleiben. Die Tests melden fehlende Übersetzungen nur als Hinweis; falsche Platzhalter lassen sie fehlschlagen.

Texte für den Code gibt es als `t("Deutsch", "English")` in Komponenten, `tr()` außerhalb davon und `ct()` für Inhalte, die der Server anlegt. Tabellen mit Textpaaren bekommen eine Markierung, damit `npm run i18n` sie findet, z. B. `// i18n-table: 1` für `[Deutsch, Englisch]`-Paare.

## Texterkennung

Die Texterkennung für gescannte PDFs und Bilder ist davon unabhängig: Sie erkennt Deutsch und Englisch, mit `FLOWPLAN_OCR_LANGS=fra,eng` auch Französisch und mit `FLOWPLAN_OCR_LANGS=chi_sim,eng` chinesische Kurzzeichen (siehe [Konfiguration](/configuration)).
