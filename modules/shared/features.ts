// The AI features an administrator allows or forbids one by one, and every
// person can turn off for themselves. Feature code names its id when it asks
// for a provider (resolveAi in modules/ai/resolve.ts, streamAi in
// modules/ai/client.ts). To add a feature: one entry here – the administration,
// the personal settings and the resolver pick it up from this list.
//
// Safe for the browser: no server imports.
import { z } from "zod";

// i18n-table: 1 – [German, English] pairs
export const AI_FEATURES = [
  {
    id: "write",
    label: ["Schreibassistent", "Writing assistant"],
    description: ["Texte im Editor fortsetzen, umformulieren, kürzen, übersetzen.", "Continue, rephrase, shorten and translate text in the editor."],
  },
  {
    id: "summarize",
    label: ["Zusammenfassungen", "Summaries"],
    description: ["Zusammenfassungen und Aufgaben aus Seiten, Datenbanken und Einträgen.", "Summaries and action items of pages, databases and records."],
  },
  {
    // "Titel mit KI vorschlagen" (#805, modules/ai/titles.ts): titles from a
    // page's content, applied only on a click. Unset, it follows "write"
    // (FEATURE_DEFAULTS below).
    id: "titles",
    label: ["Titel vorschlagen", "Suggest titles"],
    description: [
      "Kurze, sachliche, gut auffindbare Titel aus dem Inhalt einer Seite vorschlagen – übernommen wird erst nach deinem Klick.",
      "Suggest short, neutral, easy-to-find titles from a page's content – nothing changes until you click.",
    ],
  },
  {
    // Not a request of its own: the writing assistant and voice-note
    // summaries get relevant pages as context and link them (modules/ai/links.ts).
    id: "links",
    label: ["Seiten verlinken", "Link pages"],
    description: [
      "Der Schreibassistent findet passende bestehende Seiten und verlinkt sie in seinem Text.",
      "The writing assistant finds relevant existing pages and links them in its text.",
    ],
  },
  {
    id: "ask",
    label: ["Fragen an den Arbeitsbereich", "Ask the workspace"],
    description: ["Fragen zu den Inhalten stellen, Antworten mit Quellen.", "Ask about the content and get answers with sources."],
  },
  {
    id: "database",
    label: ["KI in Datenbanken", "AI in databases"],
    description: ["KI-Eigenschaften, Felder ausfüllen, Datenbanken aus einer Beschreibung erstellen.", "AI properties, filling in fields, creating databases from a description."],
  },
  {
    id: "actions",
    label: ["KI-Aktionen", "AI actions"],
    description: [
      "Seiten, Aufgaben und Einträge aus Antworten und Transkripten vorschlagen – erstellt wird erst nach Bestätigung.",
      "Propose pages, tasks and records from answers and transcripts – nothing is created before you confirm.",
    ],
  },
  {
    id: "whiteboard",
    label: ["KI auf Whiteboards", "AI on whiteboards"],
    description: [
      "Zettel nach Thema gruppieren, ein Board als Seite zusammenfassen, Mindmaps und Diagramme aus einer Beschreibung erzeugen.",
      "Group notes by theme, summarise a board into a page, create mind maps and diagrams from a description.",
    ],
  },
  {
    // "In Text umwandeln" of a lasso selection in notebooks and drawing
    // blocks (modules/ai/handwriting.ts): the strokes go as a picture.
    id: "handwriting",
    label: ["Handschrift in Text", "Handwriting to text"],
    description: [
      "Markierte Handschrift in Notizbüchern und Zeichnungen in Text umwandeln – der Ausschnitt geht als Bild an das Modell, das Bilder verstehen muss.",
      "Convert selected handwriting in notebooks and drawings to text – the snippet goes to the model as a picture, so it must understand images.",
    ],
  },
  {
    // "Mit KI auswerten" of a picture (#1536, modules/ai/picture.ts): images of
    // documents, lasso and whiteboard selections. Unset, it follows
    // "handwriting" (FEATURE_DEFAULTS below).
    id: "images",
    label: ["KI für Bilder", "AI for pictures"],
    description: [
      "Text in Bildern und Zeichnungen erkennen oder der KI sagen, was sie damit tun soll, z. B. als Diagramm nachzeichnen – das Bild geht an das Modell, das Bilder verstehen muss.",
      "Recognise text in images and drawings or tell the AI what to do with them, e.g. redraw as a diagram – the picture goes to the model, which must understand images.",
    ],
  },
  {
    // Flashcards from pages, selections, files and text (modules/ai/flashcards.ts).
    id: "flashcards",
    label: ["Lernkarten erstellen", "Create flashcards"],
    description: [
      "Karten aus Seiten, PDFs und Auswahl vorschlagen – erstellt wird erst nach deiner Prüfung.",
      "Propose cards from pages, PDFs and selections – nothing is added before you review it.",
    ],
  },
  {
    // The AI nodes of workflows (modules/workflows/nodes/ai.ts): data only, never actions.
    id: "workflows",
    label: ["KI in Workflows", "AI in workflows"],
    description: [
      "Workflows fassen zusammen, ordnen ein und lesen Felder aus – die KI liefert nur Daten, was passiert, bestimmt der Workflow.",
      "Workflows summarise, classify and extract fields – the AI only returns data, the workflow decides what happens.",
    ],
  },
  {
    // "Mit KI erstellen" on dashboards (#1277, modules/ai/dashboard-builder.ts):
    // tiles from a description, saved only when the person applies them.
    id: "dashboards",
    label: ["KI-Dashboards", "AI dashboards"],
    description: [
      "Dashboards aus einer Beschreibung vorschlagen – die KI sieht nur Namen von Datenbanken, Ansichten und Eigenschaften, gespeichert wird erst, wenn du übernimmst.",
      "Propose dashboards from a description – the AI only sees names of databases, views and properties, nothing is saved until you apply it.",
    ],
  },
  {
    // The AI in the Flowlet editor (#1318, modules/ai/flowlet-builder.ts): the
    // files of a person's draft, published only by them.
    id: "flowlets",
    label: ["KI für Flowlets", "AI for Flowlets"],
    description: [
      "Flowlets aus einer Beschreibung schreiben und ändern – als dein Entwurf, veröffentlicht wird erst, wenn du es tust.",
      "Write and change Flowlets from a description – as your draft, nothing is published until you do.",
    ],
  },
  {
    // The feature assistant's free text (#838, modules/ai/feature-suggest.ts):
    // a proposal of building blocks from a short description, applied only
    // with the switches.
    id: "assistant",
    label: ["Funktionsassistent", "Feature assistant"],
    description: [
      "Aus einer kurzen Beschreibung vorschlagen, welche Funktionen du brauchst – umgestellt wird erst, wenn du übernimmst.",
      "Propose from a short description which features you need – nothing changes until you apply it.",
    ],
  },
] as const;

export type AiFeature = (typeof AI_FEATURES)[number]["id"];
export const AI_FEATURE_IDS = AI_FEATURES.map((f) => f.id);
// What a client may name at POST /api/ai/run: the features a person uses
// themselves. "workflows" belongs to runs started on the server
// (modules/workflows/runner.ts), whose AI is counted and chosen differently.
export const AI_RUN_FEATURE_IDS = AI_FEATURE_IDS.filter((f) => f !== "workflows");
// Features newer than a stored choice: while not set themselves, they take
// the switch of an older one – who turned the writing assistant off has
// title suggestions off too, who turned handwriting off sends no pictures.
export type FeatureDefaults = { readonly [Feature in AiFeature]?: AiFeature };
export const FEATURE_DEFAULTS: FeatureDefaults = { titles: "write", images: "handwriting" };
export function withFeatureDefaults<T extends Partial<Record<AiFeature, boolean>>>(features: T, stored: Partial<Record<AiFeature, boolean>> | null | undefined): T {
  const next = { ...features };
  for (const id of AI_FEATURE_IDS) {
    const from = FEATURE_DEFAULTS[id];
    if (from && (!stored || !(id in stored))) {
      if (features[from] === undefined) delete next[id];
      else Object.assign(next, { [id]: features[from] });
    }
  }
  return next;
}
// What is saved: such a feature stays unset until it is set itself (stored
// before or in this change), so it keeps following the older one.
export function withoutDerivedFeatures<T extends Partial<Record<AiFeature, boolean>>>(features: T, ...explicit: (object | null | undefined)[]): T {
  const next = { ...features };
  for (const id of AI_FEATURE_IDS) if (FEATURE_DEFAULTS[id] && !explicit.some((e) => !!e && id in e)) delete next[id];
  return next;
}
export const isAiFeature = (value: z.JSONType | undefined): value is AiFeature =>
  typeof value === "string" && AI_FEATURE_IDS.some((entry) => entry === value);

// The provider kinds. "openai" covers every OpenAI-compatible server
// (OpenAI, Mistral, OpenRouter, LM Studio, vLLM, LocalAI …).
export const AI_PROVIDER_KINDS = ["ollama", "openai", "anthropic", "gemini"] as const;
export type AiProviderKind = (typeof AI_PROVIDER_KINDS)[number];
export const AI_PROVIDER_NAMES = {
  ollama: "Ollama",
  openai: "OpenAI-kompatibel",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
} satisfies Record<AiProviderKind, string>;
export const AI_PROVIDER_NAMES_EN = {
  ollama: "Ollama",
  openai: "OpenAI-compatible",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
} satisfies Record<AiProviderKind, string>;
// Suggestions only – any model id can be typed.
export const AI_DEFAULTS = {
  ollama: { baseUrl: "http://ollama:11434", model: "llama3.1", embeddingModel: "nomic-embed-text", keyRequired: false },
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini", embeddingModel: "text-embedding-3-small", keyRequired: false },
  anthropic: { baseUrl: "https://api.anthropic.com", model: "claude-sonnet-5-5", embeddingModel: "", keyRequired: true },
  gemini: { baseUrl: "https://generativelanguage.googleapis.com", model: "gemini-2.5-flash", embeddingModel: "text-embedding-004", keyRequired: true },
} satisfies Record<AiProviderKind, { baseUrl: string; model: string; embeddingModel: string; keyRequired: boolean }>;

// OpenAI-compatible providers: `reasoning_effort` of the chat requests
// (#1048). Sent only when set – which values a provider accepts differs by
// provider and model, so any short token is allowed; these are suggestions.
export const REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high"] as const;
export const REASONING_EFFORT_MAX = 32;
export const REASONING_EFFORT_PATTERN = /^[a-z_-]+$/;
// The value to send, or "" for none (not set or not a valid token).
export const reasoningEffortValue = (raw: z.JSONType | undefined) => {
  const value = z.string().safeParse(raw).data?.trim().toLowerCase() ?? "";
  return value.length <= REASONING_EFFORT_MAX && REASONING_EFFORT_PATTERN.test(value) ? value : "";
};

// Custom instructions (#1457, modules/ai/instructions.ts): the administration's
// and each person's, in characters.
export const AI_INSTRUCTIONS_MAX = 4000;

// Why AI is not available (resolveAi → { ok: false, reason }).
export type AiReason =
  | "unknown-feature"
  | "demo"
  | "api-token"
  | "off"
  | "feature-off"
  | "not-allowed"
  | "guest"
  | "user-off"
  | "user-feature-off"
  | "workspace-off"
  | "no-provider"
  | "key-unreadable";
// i18n-table: 1 – [German, English] pairs
export const AI_REASON_TEXT = {
  "unknown-feature": ["Unbekannte KI-Funktion.", "Unknown AI feature."],
  demo: ["KI ist in der Demo nicht verfügbar.", "AI is not available in the demo."],
  "api-token": ["KI ist mit einem API-Token nicht verfügbar.", "AI is not available with an API token."],
  off: ["KI ist auf dieser Instanz ausgeschaltet.", "AI is switched off on this instance."],
  "feature-off": ["Diese KI-Funktion ist auf dieser Instanz ausgeschaltet.", "This AI feature is switched off on this instance."],
  "not-allowed": ["KI ist für dein Konto nicht freigegeben.", "AI is not enabled for your account."],
  guest: ["Für Gäste ist KI ausgeschaltet.", "AI is switched off for guests."],
  "user-off": ["Du hast KI in deinen Einstellungen ausgeschaltet.", "You switched AI off in your settings."],
  "user-feature-off": ["Du hast diese KI-Funktion in deinen Einstellungen ausgeschaltet.", "You switched this AI feature off in your settings."],
  // The workspace's owners switched "KI" off for it (#836, modules/feature-modules/workspace-modules.ts).
  "workspace-off": ["KI ist in diesem Arbeitsbereich ausgeschaltet.", "AI is switched off in this workspace."],
  "no-provider": ["Es ist kein KI-Anbieter eingerichtet.", "No AI provider is set up."],
  "key-unreadable": ["Der gespeicherte API-Schlüssel lässt sich nicht entschlüsseln. Bitte neu eingeben.", "The stored API key cannot be decrypted. Please enter it again."],
} satisfies Record<AiReason, readonly [string, string]>;

// What the browser learns (bootstrap → ai, GET /api/ai/settings → status).
export type AiStatus = {
  // At least one feature is usable.
  enabled: boolean;
  features: Record<AiFeature, { ok: boolean; reason?: AiReason }>;
  // The provider in use, null without one.
  provider: {
    kind: AiProviderKind;
    model: string;
    host: string;
    source: "instance" | "user";
    // Text stays on this server (or in its own network).
    local: boolean;
    // The administration set this person's model (modules/ai/model-policy.ts).
    assigned?: boolean;
    // The person may pick among several models (#538): most capable first,
    // with their tier; `default` the most capable, `chosen` whether `model`
    // is the person's own pick; costQuota: their quota counts cost, so a
    // smaller model stretches it.
    choice?: {
      models: { model: string; tier: "fast" | "balanced" | "strong" }[];
      default: string;
      chosen: boolean;
      costQuota: boolean;
    };
  } | null;
  // Whether the person may store an own provider.
  userProviders: boolean;
  // "all": everything the person may read; "selected": only included parts.
  scope: "all" | "selected";
  // Pages of this workspace (visible to the person) the AI may not read.
  excludedPages: string[];
  // Apple's on-device model in the Flowplan apps (modules/ai/device.ts): the
  // features that may run there for this person, how they want it, and the
  // pages it may not read (end-to-end encrypted ones it may: nothing leaves
  // the device). null: not at all – switched off by the administration or
  // the person.
  device: {
    // "prefer": on the device whenever it can; "fallback": only when the
    // server's AI is not available.
    mode: "prefer" | "fallback";
    features: Partial<Record<AiFeature, boolean>>;
    excludedPages: string[];
  } | null;
};

// How a person wants the on-device model: "prefer" (the default), only as
// a "fallback" when the server has no AI, or "off" – then nothing ever asks
// the device.
export const DEVICE_AI_MODES = ["prefer", "fallback", "off"] as const;
export type DeviceAiMode = (typeof DEVICE_AI_MODES)[number];
// The features with a path on the device (light actions on an open page).
export const DEVICE_AI_FEATURES: readonly AiFeature[] = ["write", "summarize", "titles"];

// "Ollama · llama3.1 (lokal)" / "OpenAI-kompatibel · gpt-4.1 (api.openai.com)"
export function aiProviderLabel(
  provider: AiStatus["provider"],
  t: (de: string, en: string) => string,
) {
  if (!provider) return t("Kein Anbieter", "No provider");
  const name = t(AI_PROVIDER_NAMES[provider.kind], AI_PROVIDER_NAMES_EN[provider.kind]);
  const model = provider.model ? ` · ${provider.model}` : "";
  return provider.local ? `${name}${model} ${t("(lokal)", "(local)")}` : `${name}${model} (${provider.host})`;
}

// Separates the answer from a late error in the plain-text stream of the AI
// routes (modules/ai/run.ts writes it, modules/ai/client.ts reads it).
export const AI_STREAM_ERROR_MARK = "\u001e";
