import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FEATURE_BLOCKS, GROUP_TEXTS, FEATURE_GROUPS, isFixedBlock, type Text } from "../feature-blocks";
import { FEATURE_LEVELS } from "../feature-levels";
import { INSTANCE_OPT_IN_MODULES, OPT_IN_MODULES } from "../feature-modules";
import { MEDIA_LOCALES, featureMedia, featureStill, featureVideo } from "../feature-media";
import { QUESTIONS } from "./questions";
import { englishText } from "../i18n";
import { REASON_TEXTS, RULES, SETTING_RULES } from "./rules";
import { setupLinkFormat } from "./setup-link";

// The feature catalogue as one versioned JSON file (#836): the building
// blocks, their groups, the assistant's questions and rules and the reason
// sentences, every text in every language of the app. Written to
// feature-catalog.json in the repository root by `npm run feature-catalog`
// (scripts/feature-catalog.mjs); tests/feature-assistant.test.ts checks the
// committed file is current. The website configurator (#840) and Frag Flo
// (#841) read it, so they name and propose exactly what the app does.
//
// Format "flowplan-feature-catalog", version 1:
//   since      the Flowplan version the catalogue first came with
//   locales    the languages every text has
//   levels     instance, workspace, person (lib/feature-levels.ts)
//   groups     [{ id, title, description }]
//   blocks     [{ id, group, fixed, icon, requires, label, description,
//               content?, optIn?, adminOptIn?, media }]; optIn: true – off in a
//               workspace until its owners switch it on (chat, #951,
//               lib/feature-modules.ts OPT_IN_MODULES); adminOptIn:
//               true – off on an instance until its administrators
//               switch it on with its own setting (mail: Administration →
//               Mail, setting mailClient; INSTANCE_OPT_IN_MODULES)
//   media      { still, video, made, fallback, files } (#837): the
//              pictures, relative to the server (lib/feature-media.ts).
//              still/video: English, light. files: per picture language
//              (de, en) { still, video, stillDark, videoDark }; every
//              other language shows `fallback`'s. made: false – no
//              pictures yet, the icon instead.
//   questions  [{ id, audience, multiple, label, answers: [{ id, label }],
//               skipIf? }]; skipIf: { question, answers } – not asked when
//               one of these answers was given, and its answer then does
//               not count (talk, video, guests for team "alone", 0.14.0)
//   rules      [{ question, answer, on?, off?, force? }] (./rules.ts)
//   settingRules [{ question, answer, settings }]
//   reasons    the sentences of ./rules.ts REASON_TEXTS ({0}, {1})
//   setupLink  the setup link's format (#839, ./setup-link.ts): how a
//              static page builds "#setup?config=v1.…" from a proposal
// A text is { de, en, fr, pl, pt, pt-BR, zh, ru, es, hi, ko, zh-Hant }; a language without a
// translation yet carries the English one.
// A new version number only when a field changes meaning or goes; new
// fields and blocks keep version 1.

export const CATALOG_FORMAT = "flowplan-feature-catalog";
export const CATALOG_VERSION = 1;
export const CATALOG_SINCE = "0.13.0";
export const CATALOG_LOCALES = ["de", "en", "fr", "pl", "pt", "pt-BR", "zh", "ru", "es", "hi", "ko", "zh-Hant"] as const;
type Locale = (typeof CATALOG_LOCALES)[number];
export type CatalogText = Record<Locale, string>;

const root = fileURLToPath(new URL("../../", import.meta.url));
function loadCatalogs(): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const code of CATALOG_LOCALES) {
    if (code === "de" || code === "en") continue;
    out[code] = JSON.parse(readFileSync(`${root}locales/${code}.json`, "utf8")) as Record<string, string>;
  }
  return out;
}

export function featureCatalog() {
  const catalogs = loadCatalogs();
  const text = (x: Text): CatalogText =>
    Object.fromEntries(CATALOG_LOCALES.map((code) => [code, code === "de" ? x.de : code === "en" ? englishText(x.en) : catalogs[code][x.en] || englishText(x.en)])) as CatalogText;
  return {
    format: CATALOG_FORMAT,
    version: CATALOG_VERSION,
    since: CATALOG_SINCE,
    locales: [...CATALOG_LOCALES],
    levels: [...FEATURE_LEVELS],
    groups: FEATURE_GROUPS.map((id) => ({ id, title: text(GROUP_TEXTS[id].title), description: text(GROUP_TEXTS[id].description) })),
    blocks: FEATURE_BLOCKS.map((b) => ({
      id: b.id,
      group: b.group,
      fixed: isFixedBlock(b.id),
      icon: b.icon,
      requires: b.requires,
      label: text(b.label),
      description: text(b.description),
      ...(b.content ? { content: { one: text(b.content.one), other: text(b.content.other) } } : {}),
      ...((OPT_IN_MODULES as readonly string[]).includes(b.id) ? { optIn: true } : {}),
      ...((INSTANCE_OPT_IN_MODULES as readonly string[]).includes(b.id) ? { adminOptIn: true } : {}),
      media: {
        still: featureStill(b.id),
        video: featureVideo(b.id),
        made: !!featureMedia(b.id),
        fallback: "en",
        files: Object.fromEntries(
          MEDIA_LOCALES.map((l) => [
            l,
            { still: featureStill(b.id, l), video: featureVideo(b.id, l), stillDark: featureStill(b.id, l, "dark"), videoDark: featureVideo(b.id, l, "dark") },
          ]),
        ),
      },
    })),
    questions: QUESTIONS.map((q) => ({
      id: q.id,
      audience: q.audience,
      multiple: q.multiple,
      label: text(q.label),
      answers: q.answers.map((a) => ({ id: a.id, label: text(a.label) })),
      ...(q.skipIf ? { skipIf: q.skipIf } : {}),
    })),
    rules: RULES,
    settingRules: SETTING_RULES,
    reasons: Object.fromEntries(Object.entries(REASON_TEXTS).map(([k, v]) => [k, text(v)])),
    setupLink: setupLinkFormat(),
  };
}

export const featureCatalogJson = () => `${JSON.stringify(featureCatalog(), null, 2)}\n`;
