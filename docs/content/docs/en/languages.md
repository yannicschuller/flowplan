---
keywords: language, translation, German, English, French, Chinese, Russian, Polish, Portuguese, Brazilian Portuguese, Brazil, pt-BR, Spanish, Español, Hindi, हिन्दी, India, Korean, 한국어, Hangul, Korea, Traditional Chinese, 繁體中文, zh-Hant, Taiwan, Hong Kong, help translate, translate.flowplan.org, community, time format, 24-hour clock, 12-hour clock, AM/PM
new: help-translate 2026-11-17
---

# Languages and translations

Flowplan is available in {{facts.languages|word}} languages: **German, English, Spanish** (Español), **French, Hindi** (हिन्दी), **Korean** (한국어), **Polish** (Polski), **European Portuguese** (Português (Portugal)), **Brazilian Portuguese** (Português (Brasil)), **Simplified Chinese** (简体中文), **Russian** (Русский) **and Traditional Chinese** (繁體中文, [translation in progress](#traditional-chinese)). English is British English, and there is also **English (US)**: dates with the month first, weeks starting on Sunday and the interface in [American spelling](#english-british-or-american). Further languages can be added without changing the app's code – with any translation tool that understands JSON files.

> [!TIP]
> Help bring Flowplan to your language: at [translate.flowplan.org](https://translate.flowplan.org) you translate right in the browser, signed in with GitHub – [here’s how](#help-translate).

## Choosing a language

Flowplan follows your browser's language; languages Flowplan does not know show English. Under **Settings → Appearance & language → Language** you pick a language (with its flag) from the list – it then applies on all devices, also to e-mails and push notifications; **Automatic (follows the browser)** undoes the choice and picks English (US) for browsers set to US English (`en-US`), English for other English browsers. On the sign-in page the small button in the footer (e.g. **🇬🇧 EN**) opens a menu with all languages.

Chinese browsers set to Taiwan, Hong Kong or Macau (`zh-TW`, `zh-HK`, `zh-MO`) or to Traditional script (`zh-Hant`) get Simplified Chinese while the [Traditional Chinese translation](#traditional-chinese) is in progress – until then you pick Traditional Chinese (with dates and numbers in `zh-Hant-TW`) yourself in the language menu. Once it is done, these browsers get it automatically. Other Chinese browsers (`zh`, `zh-CN`, `zh-SG`, `zh-Hans`) get Simplified Chinese. {since=0.14.2}

Spanish (Español) is a neutral Spanish for Spain and Latin America, using “tú”. Every Spanish browser gets it, whatever its region (`es`, `es-ES`, `es-MX`, `es-419` …). {since=0.15.0}

Hindi (हिन्दी) is standard Hindi in Devanagari script, using the polite “आप”. Every Hindi browser gets it (`hi`, `hi-IN`); browsers set to Indian English (`en-IN`) stay with English. {since=0.15.0}

Korean (한국어) is written in the polite form. Every Korean browser gets it (`ko`, `ko-KR`). Running text breaks between words, not inside a word. {since=0.17.1}

Portuguese comes in two versions: **Português (Portugal)** and **Português (Brasil)**, each with texts of its own (“ficheiro”, “ecrã” and “palavra-passe” or “arquivo”, “tela” and “senha”). Browsers set to Brazilian Portuguese (`pt-BR`) get the Brazilian one, all other Portuguese browsers (`pt`, `pt-PT`, `pt-AO` …) the European one. Whoever picked Portuguese earlier keeps the European one and switches in the language menu. {since=0.17.1}

Dates, times and numbers follow the language (French: `fr-FR`, e.g. “15 oct. 2026” and “2 400,5”; Chinese: `zh-CN`, e.g. “2026年10月15日”; Russian: `ru-RU`, e.g. “15 окт. 2026 г.” and “2 400,5”; Polish: `pl-PL`; Portuguese: `pt-PT`, Brazilian `pt-BR` {since=0.17.1}; Spanish: `es-ES`, e.g. “15 oct 2026” and “2400,5” {since=0.15.0}; Hindi: `hi-IN`, e.g. “15 अक्टू॰ 2026” and “12,34,567.5” with Indian digit grouping {since=0.15.0}; Korean: `ko-KR`, e.g. “2026년 10월 15일” and “12,345.5” {since=0.17.1}). Calculations in notes use the decimal comma in French, Polish, Portuguese, Russian and Spanish as well. Calendars start the week on Sunday in English (US), Korean and Brazilian Portuguese and on Monday in every other language – unless the view sets its own week start.

### Time format: 24 or 12 hours {since=0.14.0}

Under **Settings → Appearance & language → Time format** you choose how Flowplan shows times of day: **24 hours** (“21:05”) or **12 hours** (“9:05 PM”) – whatever the language, on all devices. An example next to the choice shows the format right away. **Automatic** (the default) follows your phone's 24-hour setting in the iPhone, iPad and Android app, also when you change it while the app is in the background; in the browser and the desktop app it follows the regional format your browser names for Flowplan's language – English with a browser set to `en-GB` or `en-DK` shows 24 hours, with `en-US` 12. {since=0.14.3} If the browser names no region for that language, it follows the language – English (US) and Korean (“오후 9:05”) then show 12 hours, most other languages 24. With 12 hours there is no leading zero (“1:00 PM”, not “01:00 PM”). {since=0.14.3}

This applies to times all over the interface, such as “Completed this day” in the [journal](/journal), My tasks, chat, meetings, reminders and dates in the text. Date properties in databases follow it too, unless the property sets 24 or 12 hours itself. {since=0.16.0} E-mails, push notifications, chat apps, meeting invitations and Live Activities show times in your format as well. On **Automatic** they use the format your device reported last – Flowplan remembers it when you open the web app, the desktop app or the app; until then the language applies. {since=0.16.0}

{since=0.18.0} [Mail](/mail-client) shows times in your format as well.

What you create yourself – pages, databases, properties – stays in the language it was made in. Templates and example content exist in German and English; accounts in the other languages get the English ones. What new [office files](/office-editing) can start with (a letter, an invoice, a pitch and so on) comes in every language. {since=0.17.0}

### Traditional Chinese {since=0.14.2}

Traditional Chinese (繁體中文) is a language of its own with its own catalogue, not a variant of Simplified Chinese. Its translation is **in progress**: texts not translated yet show in English, never in Simplified Chinese – in the web app as well as in e-mails, push notifications and messages from the server. For now it covers the web app; the app for iPhone, iPad and Android and the desktop app follow. The AI features, the release notes and this documentation use English for it. You can help translate at [translate.flowplan.org](#help-translate).

### English: British or American {since=0.17.0}

**English** is British throughout, **English (US)** American throughout:

| | English | English (US) |
| --- | --- | --- |
| Spelling | colour, favourite, centre, licence, cancelled | color, favorite, center, license, canceled |
| Endings | customise, organise, summarise | customize, organize, summarize |
| Words | tick off, on holiday | check off, on vacation |
| Dates | 26 Nov 2026 | Nov 26, 2026 |
| Week start | Monday | Sunday |

This covers the interface, e-mails, push notifications, messages from the server, “What's new” and the templates that come with Flowplan. What you write yourself stays as it is. This documentation names the British labels.

## Help translate

At **[translate.flowplan.org](https://translate.flowplan.org)** the community translates Flowplan right in the browser – no Git, no tools of your own, no need to touch the catalogues. It covers the texts of the web app, the app for iPhone, iPad and Android (with widgets, Siri commands and the app store texts) and the desktop app. Today that means **French**, **Simplified Chinese**, **Russian**, **Polish**, **Portuguese** (Portugal and Brazil), **Spanish**, **Hindi**, **Traditional Chinese** and, for the web app, **Korean** {since=0.17.1}; German and English are the originals and are only shown there. The tool is free, without tracking and open source ([flowplan-translate on GitHub](https://github.com/yannicschuller/flowplan-translate)).

::: steps

1. Sign in at [translate.flowplan.org](https://translate.flowplan.org) with **GitHub**. Browsing and reading need no account.
2. Pick a **part** (e.g. the web app or the App Store texts) and a **language**.
3. Translate texts or improve existing translations. Next to the English original you see the German text and the terms from the glossary; the tool checks placeholders such as `{0}` and length limits as you type.
4. A reviewer (the maintainer) reviews your suggestions. Accepted translations go to Flowplan's repositories as a **pull request** and reach the apps with the next version.

:::

Translators are credited as **co-authors** in the pull request and the commit – so your contributions show up on your GitHub profile, too.

Missing a language? Ask for it in a [GitHub issue](https://github.com/yannicschuller/flowplan/issues/new/choose) – further languages are added on request.

## How translation works

German and English sit side by side in the code. Every further language is a **catalogue** in the app's `locales/` folder that maps the English text to its translation:

```json
{
  "Sign in": "Se connecter",
  "{0} commented on “{1}”": "{0} a commenté « {1} »"
}
```

- `locales/en.json` lists every text of the app (more than 3,500) and is the source for translation tools. It is generated, not edited by hand.
- `{0}`, `{1}` … stand for values such as names or numbers. They have to appear in the translation; their order may change.
- An empty or missing entry shows the English text – so a language can grow step by step, and new texts in the app never break anything.

## Adding a language

> [!TIP]
> These steps are for developers who add a language in the app's code. To improve an existing language, [translate.flowplan.org](#help-translate) is the easier way – and you ask for a new language with an issue.

::: steps

1. Create the catalogue, e.g. for Italian:

   ```sh
   npm run i18n -- --add it
   ```

   This creates `locales/it.json` with every text and empty translations.
2. Translate – by hand or with a tool such as Weblate, Crowdin, POEditor or Lokalise (format “JSON key-value” or “i18next JSON”, source file `locales/en.json`). Machine translation (e.g. DeepL) works as a draft; please keep placeholders and HTML tags unchanged.
3. Register the language: in `lib/i18n.ts` under `LANGUAGES` with its name and date format (`it: { name: "Italiano", tag: "it-IT" }`), and import the catalogue in `lib/i18n-catalogs.ts`.
4. Check:

   ```sh
   npm run i18n -- --check            # progress and wrong placeholders
   npm run i18n -- --check --missing  # what is still missing, with the place in the code
   ```

:::

The language then appears in the choice on the sign-in page and in the profile, and browsers in that language get it automatically.

## Keeping catalogues up to date

After texts change in the code, `npm run i18n` collects all texts again: new ones are added empty to every catalogue, unused ones drop out, existing translations stay. The tests only report missing translations; wrong placeholders make them fail.

In the code, texts are `t("Deutsch", "English")` in components, `tr()` outside of them and `ct()` for content the server creates. Tables of text pairs get a marker so `npm run i18n` finds them, e.g. `// i18n-table: 1` for `[German, English]` pairs.

## Text recognition

Text recognition for scanned PDFs and images is separate: it reads German and English, French with `FLOWPLAN_OCR_LANGS=fra,eng` Chinese (Simplified) with `FLOWPLAN_OCR_LANGS=chi_sim,eng` and Korean with `FLOWPLAN_OCR_LANGS=kor,eng` {since=0.17.1} (see [Configuration](/configuration)).
