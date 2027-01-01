---
keywords: Sprache, Übersetzung, Deutsch, Englisch, Französisch, Chinesisch, Russisch, Polnisch, Portugiesisch, brasilianisches Portugiesisch, Brasilien, pt-BR, Spanisch, Español, Hindi, हिन्दी, Indien, Koreanisch, 한국어, Hangul, Korea, traditionelles Chinesisch, 繁體中文, zh-Hant, Taiwan, Hongkong, übersetzen helfen, translate.flowplan.org, Community, Uhrzeit, 24 Stunden, 12 Stunden, AM/PM
new: beim-uebersetzen-helfen 2026-11-17
---

# Sprachen und Übersetzungen

Flowplan gibt es in {{facts.languages|word}} Sprachen: **Deutsch, Englisch, Spanisch** (Español), **Französisch, Hindi** (हिन्दी), **Koreanisch** (한국어), **Polnisch** (Polski), **europäisches Portugiesisch** (Português (Portugal)), **brasilianisches Portugiesisch** (Português (Brasil)), **vereinfachtes Chinesisch** (简体中文), **Russisch** (Русский) **und traditionelles Chinesisch** (繁體中文, [Übersetzung in Arbeit](#traditionelles-chinesisch)). Englisch ist britisches Englisch und zusätzlich gibt es **English (US)**: Datumsangaben mit dem Monat zuerst, Wochen ab Sonntag und die Oberfläche in [amerikanischer Schreibweise](#englisch-britisch-oder-amerikanisch). Weitere Sprachen lassen sich ohne Änderungen am Code der App hinzufügen – mit jedem Übersetzungswerkzeug, das JSON-Dateien versteht.

> [!TIP]
> Hilf mit, Flowplan in deine Sprache zu bringen: Auf [translate.flowplan.org](https://translate.flowplan.org) übersetzt du direkt im Browser, angemeldet mit GitHub – [so geht’s](#beim-uebersetzen-helfen).

## Sprache wählen

Flowplan folgt der Sprache deines Browsers; Sprachen, die Flowplan nicht kennt, zeigen Englisch. Unter **Einstellungen → Darstellung & Sprache → Sprache** wählst du aus der Liste eine Sprache (mit Flagge) – sie gilt dann auf allen Geräten, auch für E-Mails und Push-Hinweise; **Automatisch (folgt dem Browser)** nimmt die Festlegung zurück und wählt für Browser auf amerikanischem Englisch (`en-US`) English (US), für andere englische Browser Englisch. Auf der Anmeldeseite öffnet der kleine Knopf in der Fußzeile (z. B. **🇩🇪 DE**) ein Menü mit allen Sprachen.

Chinesische Browser für Taiwan, Hongkong oder Macau (`zh-TW`, `zh-HK`, `zh-MO`) oder mit Langzeichen (`zh-Hant`) bekommen vereinfachtes Chinesisch, solange die [Übersetzung ins traditionelle Chinesisch](#traditionelles-chinesisch) in Arbeit ist – traditionelles Chinesisch (mit Datum und Zahlen in `zh-Hant-TW`) wählst du bis dahin selbst in der Sprachauswahl. Sobald sie fertig ist, bekommen diese Browser es automatisch. Andere chinesische Browser (`zh`, `zh-CN`, `zh-SG`, `zh-Hans`) bekommen vereinfachtes Chinesisch. {since=0.14.2}

Spanisch (Español) ist ein neutrales Spanisch für Spanien und Lateinamerika, mit „tú“. Jeder spanische Browser bekommt es, gleich für welche Region (`es`, `es-ES`, `es-MX`, `es-419` …). {since=0.15.0}

Hindi (हिन्दी) ist Standard-Hindi in Devanagari, mit der höflichen Anrede „आप“. Jeder Browser auf Hindi bekommt es (`hi`, `hi-IN`); Browser auf indischem Englisch (`en-IN`) bleiben bei Englisch. {since=0.15.0}

Koreanisch (한국어) ist in der höflichen Form geschrieben. Jeder koreanische Browser bekommt es (`ko`, `ko-KR`). Fließtext bricht zwischen den Wörtern um, nicht mitten im Wort. {since=0.17.1}

Portugiesisch gibt es in zwei Fassungen: **Português (Portugal)** und **Português (Brasil)**, jede mit eigenen Texten („ficheiro“, „ecrã“ und „palavra-passe“ oder „arquivo“, „tela“ und „senha“). Browser auf brasilianischem Portugiesisch (`pt-BR`) bekommen die brasilianische, alle anderen portugiesischen (`pt`, `pt-PT`, `pt-AO` …) die europäische. Wer Portugiesisch schon früher selbst gewählt hat, behält die europäische und wechselt in der Sprachauswahl. {since=0.17.1}

Datum, Uhrzeit und Zahlen folgen der Sprache (Französisch: `fr-FR`, z. B. „15 oct. 2026“ und „2 400,5“; Chinesisch: `zh-CN`, z. B. „2026年10月15日“; Russisch: `ru-RU`, z. B. „15 окт. 2026 г.“ und „2 400,5“; Polnisch: `pl-PL`; Portugiesisch: `pt-PT`, brasilianisch `pt-BR` {since=0.17.1}; Spanisch: `es-ES`, z. B. „15 oct 2026“ und „2400,5“ {since=0.15.0}; Hindi: `hi-IN`, z. B. „15 अक्टू॰ 2026“ und „12,34,567.5“ mit indischer Zifferngruppierung {since=0.15.0}; Koreanisch: `ko-KR`, z. B. „2026년 10월 15일“ und „12,345.5“ {since=0.17.1}). Beim Rechnen in Notizen gilt das Dezimalkomma auch für Französisch, Polnisch, Portugiesisch, Russisch und Spanisch. Kalender beginnen die Woche in English (US), auf Koreanisch und im brasilianischen Portugiesisch am Sonntag, in allen anderen Sprachen am Montag – sofern die Ansicht keinen eigenen Wochenbeginn hat.

### Uhrzeit: 24 oder 12 Stunden {since=0.14.0}

Unter **Einstellungen → Darstellung & Sprache → Uhrzeit** legst du fest, wie Flowplan Uhrzeiten zeigt: **24 Stunden** („21:05“) oder **12 Stunden** („9:05 PM“) – unabhängig von der Sprache, auf allen Geräten. Ein Beispiel neben der Auswahl zeigt das Format gleich. **Automatisch** (die Voreinstellung) folgt in der App für iPhone, iPad und Android der 24-Stunden-Einstellung des Telefons, auch wenn du sie änderst, während die App im Hintergrund ist; im Browser und in der Desktop-App folgt es dem Regionalformat, das der Browser für die Sprache von Flowplan angibt – Englisch mit einem Browser auf `en-GB` oder `en-DK` zeigt 24 Stunden, mit `en-US` 12. {since=0.14.3} Nennt der Browser für diese Sprache keine Region, folgt es der Sprache – English (US) und Koreanisch („오후 9:05“) zeigen dann 12 Stunden, die meisten anderen Sprachen 24. Mit 12 Stunden steht keine führende Null davor („1:00 PM“, nicht „01:00 PM“). {since=0.14.3}

Das gilt für Uhrzeiten überall in der Oberfläche, etwa „An diesem Tag erledigt“ im [Journal](/journal), Meine Aufgaben, Chat, Besprechungen, Erinnerungen und Daten im Text. Datumseigenschaften in Datenbanken folgen ihr ebenfalls, außer die Eigenschaft legt selbst 24 oder 12 Stunden fest. {since=0.16.0} Auch E-Mails, Push-Hinweise, Chat-Apps, Einladungen zu Besprechungen und Live Activities zeigen Uhrzeiten in deinem Format. Bei **Automatisch** nehmen sie das Format, das dein Gerät zuletzt gemeldet hat – Flowplan merkt es sich, wenn du die Web-App, die Desktop-App oder die App öffnest; vorher gilt die Sprache. {since=0.16.0}

{since=0.18.0} Auch [Mail](/mail-client) zeigt Uhrzeiten in deinem Format.

Was du selbst anlegst – Seiten, Datenbanken, Eigenschaften –, bleibt in der Sprache, in der es entstanden ist. Vorlagen und Beispielinhalte gibt es auf Deutsch und Englisch; Konten in den übrigen Sprachen bekommen die englischen. Womit neue [Office-Dateien](/office-editing) beginnen können (Brief, Rechnung, Pitch und so weiter), gibt es in allen Sprachen. {since=0.17.0}

### Traditionelles Chinesisch {since=0.14.2}

Traditionelles Chinesisch (繁體中文) ist eine eigene Sprache mit eigenem Katalog, keine Variante des vereinfachten Chinesisch. Die Übersetzung ist **in Arbeit**: Noch nicht übersetzte Texte erscheinen auf Englisch, nie in Kurzzeichen – in der Web-App ebenso wie in E-Mails, Push-Hinweisen und Meldungen des Servers. Vorerst gilt das für die Web-App; die App für iPhone, iPad und Android und die Desktop-App folgen. Die KI-Funktionen, die Versionshinweise und diese Dokumentation nutzen dafür Englisch. Beim Übersetzen kannst du auf [translate.flowplan.org](#beim-uebersetzen-helfen) helfen.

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

Auf **[translate.flowplan.org](https://translate.flowplan.org)** übersetzt die Community Flowplan direkt im Browser – ohne Git, ohne eigene Werkzeuge und ohne die Kataloge selbst anzufassen. Übersetzt werden die Texte der Web-App, der App für iPhone, iPad und Android (mit Widgets, Siri-Befehlen und den Texten in den App-Stores) und der Desktop-App. Heute sind das **Französisch**, **vereinfachtes Chinesisch**, **Russisch**, **Polnisch**, **Portugiesisch** (Portugal und Brasilien), **Spanisch**, **Hindi**, **traditionelles Chinesisch** und, für die Web-App, **Koreanisch** {since=0.17.1}; Deutsch und Englisch sind die Originale und werden dort nur angezeigt. Das Werkzeug ist kostenlos, ohne Tracking und Open Source ([flowplan-translate auf GitHub](https://github.com/yannicschuller/flowplan-translate)).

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
3. Sprache anmelden: in `lib/i18n.ts` unter `LANGUAGES` mit Namen und Datumsformat (`it: { name: "Italiano", tag: "it-IT" }`) und in `lib/i18n-catalogs.ts` den Katalog importieren.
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

Die Texterkennung für gescannte PDFs und Bilder ist davon unabhängig: Sie erkennt Deutsch und Englisch, mit `FLOWPLAN_OCR_LANGS=fra,eng` auch Französisch mit `FLOWPLAN_OCR_LANGS=chi_sim,eng` chinesische Kurzzeichen und mit `FLOWPLAN_OCR_LANGS=kor,eng` Koreanisch {since=0.17.1} (siehe [Konfiguration](/configuration)).
