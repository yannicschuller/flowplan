// Flashcards (docs/specs/flashcards.md §3.1): how the records of a database
// become cards – stored per database in `databases.settings.study`, so two
// study views of one database learn the same cards (their filters only pick
// a subset, like sub-decks) – and the small configuration of a view of type
// "study". Client-safe (zod only).
import { isOneOf } from "@/modules/shared/is-one-of";
import { z } from "zod";

const fid = z.string().min(1).max(500);
// All card types of the concept (§5): basic (and its reverse), cloze, typed,
// choice and occlusion (masks over a picture in the record's document,
// modules/document-model/study-occlusion.ts).
export const cardTypes = ["basic", "cloze", "typed", "choice", "occlusion"] as const;
export type CardType = (typeof cardTypes)[number];
// The card type of a record: the same for all, or from a select property
// whose options are mapped to types (unmapped options by their name, see
// typeOfOption; anything else is basic).
const cardTypeSetting = z.union([
  z.object({ fixed: z.enum(cardTypes) }).strict(),
  z.object({ field: fid, map: z.record(z.string().max(100), z.enum(cardTypes)).optional() }).strict(),
]);
// Typed answers (§5.3): what the comparison ignores.
export const typedCompareSchema = z
  .object({ ignoreCase: z.boolean().default(true), ignoreAccents: z.boolean().default(false), ignorePunctuation: z.boolean().default(true) })
  .strict();
export type TypedCompare = z.infer<typeof typedCompareSchema>;
// A side of the card: a property (text) or the record's document – all of
// it, or the part above / below its first top-level horizontal rule (`---`,
// modules/study/study-content.ts).
const frontSource = z.union([z.object({ field: fid }).strict(), z.object({ document: z.enum(["above"]) }).strict()]);
const backSource = z.union([z.object({ field: fid }).strict(), z.object({ document: z.enum(["all", "below"]) }).strict()]);
const stepMinutes = z.number().positive().max(60 * 24 * 7);
const easyDaysSchema = z.array(z.number().int().min(1).max(7)).max(7);
// A BCP 47 language tag ("fr", "pt-BR", "zh-Hans-CN") or "" for the workspace's.
export const SPEECH_LANG = /^$|^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;
const speechLangSchema = z.string().max(35).regex(SPEECH_LANG);
export const SPEAK_AUTO = ["off", "front", "back", "both"] as const;
const speakAutoSchema = z.enum(SPEAK_AUTO);

export const studySettingsSchema = z.object({
  version: z.literal(1),
  type: cardTypeSetting.default({ fixed: "basic" }),
  front: frontSource,
  back: backSource,
  // Shown on request before revealing / after the answer.
  hint: z.object({ field: fid }).strict().optional(),
  extra: z.object({ field: fid }).strict().optional(),
  // Multiple choice (§5.4): the wrong options from a property (a
  // multi-select, or text with one option per line); without one, from the
  // backs of other cards of the deck the person may see.
  choices: z.object({ field: fid }).strict().optional(),
  // A tags property: generated options prefer cards with the same tags.
  tags: z.object({ field: fid }).strict().optional(),
  // A select property whose values are sub-decks (the Anki import's
  // "Deck"): each may get FSRS weights of its own (#344, modules/study/study-params.ts).
  subdeck: z.object({ field: fid }).strict().optional(),
  // A second card per record, back → front.
  reverse: z.boolean().default(false),
  // The deck's defaults; each person may override limits and retention for
  // themselves (study_prefs).
  newPerDay: z.number().int().min(0).max(9999).default(20),
  reviewsPerDay: z.number().int().min(0).max(99999).default(200),
  retention: z.number().min(0.7).max(0.99).default(0.9),
  learningSteps: z.array(stepMinutes).max(10).default([1, 10]),
  relearningSteps: z.array(stepMinutes).max(10).default([10]),
  maxInterval: z.number().int().min(1).max(36500).default(36500),
  // Siblings (the reverse card of a record) wait for the next study day once
  // one card of the record was studied (§4.7).
  buryNew: z.boolean().default(true),
  buryReviews: z.boolean().default(true),
  // Leeches (#811): a card forgotten this often (lapses; 0 never) is marked
  // a leech for the person – and suspended with "suspend" – again every
  // half as many lapses after (Anki's rule, modules/study/study-actions.ts isLeech).
  leechThreshold: z.number().int().min(0).max(99).default(8),
  leechAction: z.enum(["tag", "suspend"]).default("tag"),
  typedCompare: typedCompareSchema.default({ ignoreCase: true, ignoreAccents: false, ignorePunctuation: true }),
  // Scheduling (#815, modules/study/fsrs/balance.ts): spread new due dates over a
  // small window toward days with fewer reviews; weekdays with a reduced
  // load (ISO 1 Monday … 7 Sunday).
  loadBalance: z.boolean().default(false),
  easyDays: easyDaysSchema.default([]),
  // Reading aloud (#815, modules/study/ui/speech.ts): the language of each
  // side ("" – the workspace's), what is read when a card is shown or
  // revealed, and whether sound on a card plays by itself.
  speakFront: speechLangSchema.default(""),
  speakBack: speechLangSchema.default(""),
  speakAuto: speakAutoSchema.default("off"),
  audioAutoplay: z.boolean().default(false),
});
export type StudySettings = z.infer<typeof studySettingsSchema>;
// The types a side may come from: text-like properties (stored values).
export const STUDY_FIELD_TYPES: ReadonlySet<string> = new Set(["text", "url", "email", "phone", "select", "multiselect", "number"]);
// Options of a card type property read by their name (German and English,
// any letter case) when the mapping does not name them.
const TYPE_NAMES: [RegExp, CardType][] = [
  [/^(cloze|l(ü|ue)cke(ntext)?|l(ü|ue)ckentext)$/, "cloze"],
  [/^(typed|type( in)?( the)? answer|eintippen|antwort eintippen|tippen)$/, "typed"],
  [/^(choice|multiple[ -]?choice|mc|auswahl)$/, "choice"],
  [/^(occlusion|image occlusion|bildverdeckung)$/, "occlusion"],
];
export function typeOfOption(value: string, map?: Record<string, CardType>): CardType {
  if (map && value in map) return map[value];
  const name = value.trim().toLowerCase();
  if (isOneOf(cardTypes, name)) return name;
  return TYPE_NAMES.find(([re]) => re.test(name))?.[1] ?? "basic";
}
export const STUDY_DEFAULTS = { newPerDay: 20, reviewsPerDay: 200, retention: 0.9 } as const;

// A view of type "study" (modules/databases/database-schema.ts view.study).
export const studyViewSchema = z.object({
  order: z.enum(["due", "random"]).default("due"),
  newOrder: z.enum(["added", "random"]).default("added"),
  // New cards between reviews (every n-th card), before or after them.
  mixNew: z.enum(["mixed", "after", "before"]).default("mixed"),
});
export type StudyViewConfig = z.infer<typeof studyViewSchema>;

// The deck options (#811) – the deck's in its settings, each of them a
// person may set for themselves (study_prefs.options, study.prefs).
export const DECK_OPTION_KEYS = [
  "learningSteps",
  "relearningSteps",
  "maxInterval",
  "buryNew",
  "buryReviews",
  "leechThreshold",
  "leechAction",
  "loadBalance",
  "easyDays",
  "speakFront",
  "speakBack",
  "speakAuto",
  "audioAutoplay",
] as const;
export type DeckOptionKey = (typeof DECK_OPTION_KEYS)[number];
export type DeckOptions = Pick<StudySettings, DeckOptionKey>;
const optionSchemas = {
  learningSteps: z.array(stepMinutes).max(10),
  relearningSteps: z.array(stepMinutes).max(10),
  maxInterval: z.number().int().min(1).max(36500),
  buryNew: z.boolean(),
  buryReviews: z.boolean(),
  leechThreshold: z.number().int().min(0).max(99),
  leechAction: z.enum(["tag", "suspend"]),
  loadBalance: z.boolean(),
  easyDays: easyDaysSchema,
  speakFront: speechLangSchema,
  speakBack: speechLangSchema,
  speakAuto: speakAutoSchema,
  audioAutoplay: z.boolean(),
};
// Stored own options: only valid keys are kept (an older or broken value
// falls back to the deck's).
const storedOptions = z.transform((raw): Partial<DeckOptions> => {
  let value = raw;
  const text = z.string().safeParse(raw);
  if (text.success) {
    try {
      value = JSON.parse(text.data);
    } catch {
      return {};
    }
  }
  if (!z.util.isObject(value)) return {};
  const out: Partial<DeckOptions> = {};
  for (const key of DECK_OPTION_KEYS) {
    const parsed = optionSchemas[key].safeParse(value[key]);
    if (parsed.success) Object.assign(out, { [key]: parsed.data });
  }
  return out;
});
export function ownOptions(raw: z.input<typeof storedOptions>): Partial<DeckOptions> {
  return storedOptions.parse(raw);
}
// The options that apply to a person: their own, else the deck's.
export const DEFAULT_DECK_OPTIONS: DeckOptions = {
  learningSteps: [1, 10],
  relearningSteps: [10],
  maxInterval: 36500,
  buryNew: true,
  buryReviews: true,
  leechThreshold: 8,
  leechAction: "tag",
  loadBalance: false,
  easyDays: [],
  speakFront: "",
  speakBack: "",
  speakAuto: "off",
  audioAutoplay: false,
};
export function deckOptions(settings: Partial<StudySettings>, own: Partial<DeckOptions> = {}): DeckOptions {
  const pick = <K extends DeckOptionKey>(key: K): DeckOptions[K] => (own[key] ?? settings[key] ?? DEFAULT_DECK_OPTIONS[key]);
  return {
    learningSteps: pick("learningSteps"),
    relearningSteps: pick("relearningSteps"),
    maxInterval: pick("maxInterval"),
    buryNew: pick("buryNew"),
    buryReviews: pick("buryReviews"),
    leechThreshold: pick("leechThreshold"),
    leechAction: pick("leechAction"),
    loadBalance: pick("loadBalance"),
    easyDays: pick("easyDays"),
    speakFront: pick("speakFront"),
    speakBack: pick("speakBack"),
    speakAuto: pick("speakAuto"),
    audioAutoplay: pick("audioAutoplay"),
  };
}

// A person's own settings for a deck (study.prefs): null keeps the deck's.
export const studyPrefsInput = z.object({
  newPerDay: z.number().int().min(0).max(9999).nullable().optional(),
  reviewsPerDay: z.number().int().min(0).max(99999).nullable().optional(),
  retention: z.number().min(0.7).max(0.99).nullable().optional(),
  // Own deck options (#811): a value overrides the deck's, null returns
  // to it, a missing key stays as it is.
  options: z
    .object({
      learningSteps: optionSchemas.learningSteps.nullable().optional(),
      relearningSteps: optionSchemas.relearningSteps.nullable().optional(),
      maxInterval: optionSchemas.maxInterval.nullable().optional(),
      buryNew: optionSchemas.buryNew.nullable().optional(),
      buryReviews: optionSchemas.buryReviews.nullable().optional(),
      leechThreshold: optionSchemas.leechThreshold.nullable().optional(),
      leechAction: optionSchemas.leechAction.nullable().optional(),
      loadBalance: optionSchemas.loadBalance.nullable().optional(),
      easyDays: optionSchemas.easyDays.nullable().optional(),
      speakFront: optionSchemas.speakFront.nullable().optional(),
      speakBack: optionSchemas.speakBack.nullable().optional(),
      speakAuto: optionSchemas.speakAuto.nullable().optional(),
      audioAutoplay: optionSchemas.audioAutoplay.nullable().optional(),
    })
    .strict()
    .optional(),
});

// Learning steps as written in the deck options: "1m 10m 1h 1d" (minutes
// without a unit). Null: not readable.
export function parseSteps(text: string): number[] | null {
  const parts = text.trim().split(/[\s,;]+/).filter(Boolean);
  if (parts.length > 10) return null;
  const out: number[] = [];
  for (const part of parts) {
    const m = /^(\d+(?:[.,]\d+)?)\s*(m|min|h|std|d|t)?$/i.exec(part);
    if (!m) return null;
    const n = Number(m[1].replace(",", "."));
    const unit = (m[2] || "m").toLowerCase();
    const minutes = Math.round(unit === "h" || unit === "std" ? n * 60 : unit === "d" || unit === "t" ? n * 1440 : n);
    if (!(minutes > 0) || minutes > 60 * 24 * 7) return null;
    out.push(minutes);
  }
  return out;
}
export const formatSteps = (minutes: readonly number[]) =>
  minutes.map((m) => (m % 1440 === 0 ? `${m / 1440}d` : m % 60 === 0 && m >= 60 ? `${m / 60}h` : `${m}m`)).join(" ");

// A mapping that came with a template, a package or a copy: kept only when
// it still fits the properties (each one there and of a type a side may
// use, front and back different) – else the deck starts without one.
export function fittingStudySettings(raw: Parameters<typeof studySettingsSchema.safeParse>[0], fields: { id: string; type: string }[]): StudySettings | undefined {
  const parsed = studySettingsSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const s = parsed.data;
  const ids = [s.front, s.back, s.hint, s.extra, s.choices, "field" in s.type ? s.type : undefined].flatMap((x) => (x && "field" in x ? [x.field] : []));
  if (ids.some((id) => !STUDY_FIELD_TYPES.has(fields.find((f) => f.id === id)?.type ?? ""))) return undefined;
  if (s.tags && !fields.some((f) => f.id === s.tags!.field)) return undefined;
  if (s.subdeck && fields.find((f) => f.id === s.subdeck!.field)?.type !== "select") return { ...s, subdeck: undefined };
  if (JSON.stringify(s.front) === JSON.stringify(s.back)) return undefined;
  return s;
}

// The first text property for a side, as the setup dialog suggests it.
export function suggestStudySettings(fields: { id: string; type: string }[]): StudySettings {
  const texts = fields.filter((f) => f.type === "text");
  const front = texts[0]?.id || fields[0]?.id || "title";
  const back = texts.find((f) => f.id !== front);
  return studySettingsSchema.parse({ version: 1, front: { field: front }, back: back ? { field: back.id } : { document: "all" } });
}
