import { isOneOf } from "@/modules/shared/is-one-of";
import { z } from "zod";
import { isBlockId, isFixedBlock, withDependents, type BlockId } from "../feature-blocks";
import { FEATURE_MODULES, isFeatureModule, type FeatureModule } from "@/modules/instance/feature-modules";
import { resolveLevels } from "../feature-levels";
import { QUESTIONS, type QuestionId } from "./questions";

// The setup link (#839, epic #835): a proposal of the feature assistant –
// which building blocks an instance switches off or hides for new
// accounts, the protective settings and, optionally, the answers it came
// from – carried in the link itself. No server state, no secrets: whoever
// has the link sees the proposal, and nothing changes until a signed-in
// administrator of the instance confirms it in the browser ("Übernehmen"
// and the questions after it). Made by the feature assistant ("Als Link
// kopieren"), the MCP tool propose_instance_features and the website
// configurator (#840).
//
//   <instance address>/#setup?config=v1.<base64url of the JSON below>
//
// A static page can make one without a server: JSON.stringify, UTF-8,
// base64url without padding, "v1." in front. The format is in
// feature-catalog.json ("setupLink") as well, so #840 can vendor it.
//
// The JSON (version 1; only `level` is required):
//   level     "instance-off"    the blocks are switched off for everyone
//                               (instance setting modulesOff), or
//             "default-hidden"  hidden for new accounts only, everyone can
//                               show them again (modulesDefault);
//   off       the switchable block ids (modules/instance/feature-modules.ts) switched
//             off at that level; the blocks that need one of them go along
//             (modules/feature-modules/feature-blocks.ts withDependents) when it is applied;
//   settings  protective settings: allowSignup (boolean), publicMinAgeDays
//             (0–3650), publicDailyLimit (0–10000, 0 = none). The checklist
//             shows a line only where the value changes something (a limit
//             only when stricter, modules/feature-modules/feature-assistant/apply.ts), and
//             only ticked lines are saved;
//   answers   the assistant's answers ({ question: [answer, …] }) – the
//             cards show the reasons from them;
//   source    who made it: "website" (the flowplan.org configurator),
//             "mcp" (an AI assistant through MCP), "app" (a Flowplan
//             instance's assistant). Shown in the banner; anything else is
//             not shown.
//
// Reading is strict where it matters and lenient where a newer version may
// add something: an unknown field at the top, a value of the wrong type or
// range, a field that names a secret (key, token, password …) anywhere, a
// code longer than MAX_SETUP_CODE characters or not base64url/JSON make
// the whole link invalid with a clear reason; unknown block, question,
// answer or setting ids (a newer catalogue) are left out with a note.
// A version this one does not know ("v2.…") says so.
//
// Pure and without Node APIs (TextEncoder, btoa, atob): the browser, the
// server (MCP) and tests share it. Imported only where it is used (it
// brings zod): the app loads it on demand.

export const SETUP_LINK_FORMAT = "flowplan-setup-link";
export const SETUP_LINK_VERSION = 1;
export const SETUP_LINK_PREFIX = `v${SETUP_LINK_VERSION}.`;
// The fragment: "#setup?config=<code>".
export const SETUP_HASH = "setup";
export const SETUP_PARAM = "config";
// Characters of the code ("v1." included). A full proposal (every block,
// every answer, the three settings) is about 900.
export const MAX_SETUP_CODE = 2048;
export const SETUP_LEVELS = ["instance-off", "default-hidden"] as const;
export type SetupLevel = (typeof SETUP_LEVELS)[number];
export const SETUP_SOURCES = ["website", "mcp", "app"] as const;
export type SetupSource = (typeof SETUP_SOURCES)[number];
export const SETUP_SETTINGS = {
  allowSignup: { type: "boolean" },
  publicMinAgeDays: { type: "integer", min: 0, max: 3650 },
  publicDailyLimit: { type: "integer", min: 0, max: 10_000 },
} as const;
export type SetupSettingKey = keyof typeof SETUP_SETTINGS;
const isSettingKey = (key: string): key is SetupSettingKey => Object.hasOwn(SETUP_SETTINGS, key);
const SETTING_KEYS = Object.keys(SETUP_SETTINGS).filter(isSettingKey);
// Field names that name a secret: never in a link, whatever their value.
const SECRET_NAME = /(pass(word|phrase)?|secret|token|api[-_]?key|private[-_]?key|credential|^key$|cookie|session)/i;

export type SetupConfig = {
  level: SetupLevel;
  off: FeatureModule[];
  settings: Partial<Record<SetupSettingKey, number | boolean>>;
  answers: Partial<Record<QuestionId, string[]>>;
  source?: SetupSource;
};
// What was left out, for the banner's notes.
export type SetupNote =
  | { kind: "unknownBlock"; id: string }
  | { kind: "fixedBlock"; id: BlockId }
  | { kind: "unknownSetting"; key: string }
  | { kind: "unknownQuestion"; id: string }
  | { kind: "unknownAnswer"; question: QuestionId; id: string };
export type SetupLinkError =
  | { code: "tooLarge"; max: number }
  | { code: "version"; version: string }
  | { code: "encoding" }
  | { code: "secret"; field: string }
  | { code: "invalid"; field: string };
export type SetupDecoded = { ok: true; config: SetupConfig; notes: SetupNote[] } | { ok: false; error: SetupLinkError };

// ---- base64url of UTF-8, without padding

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromBase64Url(code: string): string | null {
  if (!/^[A-Za-z0-9_-]*$/.test(code) || code.length % 4 === 1) return null;
  try {
    const binary = atob(code.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (code.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

// ---- Writing

// The wire form: only what is there, blocks in the catalogue's order.
function wire(config: SetupConfig) {
  const off = FEATURE_MODULES.filter((m) => config.off.includes(m));
  const settings = Object.fromEntries(SETTING_KEYS.filter((k) => config.settings[k] !== undefined).map((k) => [k, config.settings[k]]));
  const answers = Object.fromEntries(QUESTIONS.filter((q) => config.answers[q.id]?.length).map((q) => [q.id, config.answers[q.id]]));
  return {
    level: config.level,
    ...(!!off.length && { off }),
    ...(Object.keys(settings).length > 0 && { settings }),
    ...(Object.keys(answers).length > 0 && { answers }),
    ...(!!config.source && { source: config.source }),
  };
}
// The code ("v1.…"). Throws when the result would be refused on reading.
export function encodeSetupConfig(config: SetupConfig): string {
  const code = SETUP_LINK_PREFIX + toBase64Url(JSON.stringify(wire(config)));
  const back = decodeSetupConfig(code);
  if (!back.ok) throw new Error(`Setup link not valid: ${back.error.code}`);
  return code;
}
export const setupHash = (code: string) => `#${SETUP_HASH}?${SETUP_PARAM}=${code}`;
// The whole link for an instance's address ("https://flowplan.example.org").
export const setupLink = (base: string, config: SetupConfig) => `${base.replace(/\/+$/, "")}/${setupHash(encodeSetupConfig(config))}`;

// ---- Reading

// The code of an address's fragment ("#setup?config=v1.…"), or null when the
// fragment is no setup link. "" for "#setup" without a code (invalid).
export function setupCodeOf(hash: string): string | null {
  const fragment = hash.replace(/^#/, "");
  if (fragment !== SETUP_HASH && !fragment.startsWith(`${SETUP_HASH}?`)) return null;
  const params = new URLSearchParams(fragment.slice(SETUP_HASH.length + 1));
  return params.get(SETUP_PARAM) ?? "";
}

// A field naming a secret, at any depth: its path.
function secretField(value: Parameters<typeof wireSchema.safeParse>[0], path = ""): string | null {
  if (Array.isArray(value)) {
    for (const [i, v] of value.entries()) {
      const found = secretField(v, `${path}[${i}]`);
      if (found) return found;
    }
  } else if (z.util.isObject(value))
    for (const [k, v] of Object.entries(value)) {
      const here = path ? `${path}.${k}` : k;
      if (SECRET_NAME.test(k)) return here;
      const found = secretField(v, here);
      if (found) return found;
    }
  return null;
}

const id = z.string().max(64);
const wireSchema = z
  .object({
    level: z.enum(SETUP_LEVELS),
    off: z.array(id).max(64).optional(),
    settings: z.record(id, z.unknown()).optional(),
    answers: z.record(id, z.union([id, z.array(id).max(16)])).optional(),
    source: id.optional(),
  })
  .strict();

const setupCode = z.string();
export function decodeSetupConfig(code: string): SetupDecoded {
  if (!setupCode.safeParse(code).success || !code) return { ok: false, error: { code: "encoding" } };
  if (code.length > MAX_SETUP_CODE) return { ok: false, error: { code: "tooLarge", max: MAX_SETUP_CODE } };
  const version = /^v(\d{1,4})\./.exec(code)?.[1];
  if (!version) return { ok: false, error: { code: "encoding" } };
  if (version !== String(SETUP_LINK_VERSION)) return { ok: false, error: { code: "version", version } };
  const text = fromBase64Url(code.slice(SETUP_LINK_PREFIX.length));
  if (text === null) return { ok: false, error: { code: "encoding" } };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: { code: "encoding" } };
  }
  return checkSetupConfig(raw);
}

function validSetting(rule: (typeof SETUP_SETTINGS)[SetupSettingKey], value: Parameters<typeof wireSchema.safeParse>[0]): value is number | boolean {
  if (rule.type === "boolean") return value === true || value === false;
  return Number.isInteger(value) && Number(value) >= rule.min && Number(value) <= rule.max;
}

// The JSON of a link, checked (also what propose_instance_features builds
// from its arguments, modules/feature-modules/feature-assistant/mcp-tools.ts).
export function checkSetupConfig(raw: Parameters<typeof wireSchema.safeParse>[0]): SetupDecoded {
  if (!z.util.isObject(raw)) return { ok: false, error: { code: "invalid", field: "" } };
  const secret = secretField(raw);
  if (secret) return { ok: false, error: { code: "secret", field: secret } };
  const parsed = wireSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = [...issue.path, ...(issue.code === "unrecognized_keys" ? [issue.keys[0]] : [])];
    return { ok: false, error: { code: "invalid", field: path.map(String).join(".") } };
  }
  const input = parsed.data;
  const notes: SetupNote[] = [];

  const off = new Set<FeatureModule>();
  for (const block of input.off ?? []) {
    if (isFeatureModule(block)) off.add(block);
    else if (isBlockId(block) && isFixedBlock(block)) notes.push({ kind: "fixedBlock", id: block });
    else notes.push({ kind: "unknownBlock", id: block });
  }

  const settings: SetupConfig["settings"] = {};
  for (const [key, value] of Object.entries(input.settings ?? {})) {
    if (!isSettingKey(key)) {
      if (key in SETUP_SETTINGS) return { ok: false, error: { code: "invalid", field: `settings.${key}` } };
      notes.push({ kind: "unknownSetting", key });
      continue;
    }
    const rule = SETUP_SETTINGS[key];
    if (!validSetting(rule, value)) return { ok: false, error: { code: "invalid", field: `settings.${key}` } };
    settings[key] = value;
  }

  const answers: SetupConfig["answers"] = {};
  for (const [questionId, given] of Object.entries(input.answers ?? {})) {
    const question = QUESTIONS.find((q) => q.id === questionId);
    if (!question) {
      notes.push({ kind: "unknownQuestion", id: questionId });
      continue;
    }
    const list: string[] = [];
    for (const answer of Array.isArray(given) ? given : [given]) {
      if (!question.answers.some((a) => a.id === answer)) notes.push({ kind: "unknownAnswer", question: question.id, id: answer });
      else if (!list.includes(answer)) list.push(answer);
    }
    if (list.length) answers[question.id] = question.multiple ? list : list.slice(0, 1);
  }

  const source = isOneOf(SETUP_SOURCES, input.source) ? input.source : undefined;
  return { ok: true, config: { level: input.level, off: FEATURE_MODULES.filter((m) => off.has(m)), settings, answers, ...(!!source && { source }) }, notes };
}

// ---- What the link means for a person who is no administrator

// Only a "default-hidden" link has choices a person can make for
// themselves: hiding those blocks in their own account – never showing
// anything. `hidden`: the person's list (own or the instance's default);
// blocks a level above switched off are left as they are (they are off
// anyway). Returns the new list and what it hides newly ([] when there is
// nothing to do).
export function personPart(
  config: Pick<SetupConfig, "level" | "off">,
  current: { hidden: readonly FeatureModule[]; instanceOff?: readonly FeatureModule[]; workspaceOff?: readonly FeatureModule[] },
) {
  if (config.level !== "default-hidden") return { hidden: [...current.hidden], newlyHidden: [] };
  const wanted = resolveLevels({ instanceOff: current.instanceOff, workspaceOff: current.workspaceOff, hidden: config.off }).person;
  const hidden = FEATURE_MODULES.filter((m) => current.hidden.includes(m) || wanted.includes(m));
  return { hidden, newlyHidden: hidden.filter((m) => !current.hidden.includes(m)) };
}

// ---- The same proposal as an instance settings file (#447,
// modules/admin-console/settings-file.ts): only the keys the proposal sets – every other
// setting of the instance stays as it is on import ("Prüfen" first, as for
// every file).
export function setupSettingsFile(config: SetupConfig) {
  const list = withDependents(config.off);
  return {
    format: "flowplan-settings",
    version: 1,
    _comment: "Proposal of the K-Note feature assistant – check it under Administration → Instance → Export / import settings before applying.",
    instance: {
      ...(config.level === "instance-off" ? { modulesOff: list } : { modulesDefault: list }),
      ...Object.fromEntries(SETTING_KEYS.filter((k) => config.settings[k] !== undefined).map((k) => [k, config.settings[k]])),
    },
  };
}

// The format as data, for feature-catalog.json (modules/feature-modules/feature-assistant/catalog.ts).
export const setupLinkFormat = () => ({
  format: SETUP_LINK_FORMAT,
  version: SETUP_LINK_VERSION,
  hash: `#${SETUP_HASH}?${SETUP_PARAM}=<code>`,
  code: `"${SETUP_LINK_PREFIX}" + base64url(UTF-8 JSON), without padding`,
  maxLength: MAX_SETUP_CODE,
  levels: [...SETUP_LEVELS],
  sources: [...SETUP_SOURCES],
  fields: {
    level: "required: instance-off (switched off for everyone) or default-hidden (hidden for new accounts)",
    off: "switchable block ids (blocks[].fixed false) switched off at that level; dependants go along",
    settings: SETUP_SETTINGS,
    answers: "{ questionId: [answerId, …] } – questions[].id and questions[].answers[].id",
    source: "website | mcp | app",
  },
  rules:
    "Unknown fields at the top, wrong types or ranges, field names that look like secrets and codes over maxLength make the link invalid; unknown block, question, answer and setting ids are ignored with a note. Nothing applies until an administrator confirms it in the browser.",
});
