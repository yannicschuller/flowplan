// Links to collect files in a folder (#1661, modules/collect/collect-links.ts): what a
// link can be set to, its defaults and which file belongs to which of the
// kinds it may be limited to – client-safe, for the owner's dialog, the
// upload page and the server.
import { z } from "zod";
import { jsonMembers } from "@/modules/shared/json-value";

// The header with the visit's key, from the upload page to app/api/collect.
export const COLLECT_VISIT_HEADER = "x-collect-visit";

export const COLLECT_TYPES = ["image", "pdf", "document", "table", "audio", "video", "archive"] as const;
export type CollectType = (typeof COLLECT_TYPES)[number];
// i18n-table: 2 – [kind, German, English]
export const COLLECT_TYPE_NAMES: [CollectType, string, string][] = [
  ["image", "Bilder", "Images"],
  ["pdf", "PDF", "PDF"],
  ["document", "Dokumente", "Documents"],
  ["table", "Tabellen", "Tables"],
  ["audio", "Audio", "Audio"],
  ["video", "Videos", "Videos"],
  ["archive", "Archive (ZIP …)", "Archives (ZIP …)"],
];

// The endings of each kind. The server also looks into the file
// (modules/collect/collect-types.ts): both have to say the same.
const EXTENSIONS = {
  image: ["jpg", "jpeg", "png", "gif", "webp", "avif", "heic", "heif", "bmp", "tif", "tiff"],
  pdf: ["pdf"],
  document: ["doc", "docx", "odt", "rtf", "txt", "md", "pages", "ppt", "pptx", "odp", "key", "epub"],
  table: ["xls", "xlsx", "ods", "csv", "tsv", "numbers"],
  audio: ["mp3", "m4a", "wav", "ogg", "oga", "opus", "flac", "aac", "aif", "aiff"],
  video: ["mp4", "m4v", "mov", "webm", "mkv", "avi", "mpg", "mpeg", "3gp"],
  archive: ["zip", "7z", "rar", "gz", "tgz", "tar", "bz2", "xz"],
} satisfies Record<CollectType, string[]>;
export const extensionOf = (name: string) => /\.([a-z0-9]{1,12})$/i.exec(name.trim())?.[1]?.toLowerCase() ?? "";
export function typeOfName(name: string): CollectType | null {
  const extension = extensionOf(name);
  return COLLECT_TYPES.find((type) => EXTENSIONS[type].includes(extension)) ?? null;
}
// For the file input: endings, and for pictures and films also the wide types
// that make a phone offer its camera and photo library.
export const acceptOf = (types: readonly CollectType[]) =>
  types.flatMap((type) => [...(type === "image" || type === "video" || type === "audio" ? [`${type}/*`] : []), ...EXTENSIONS[type].map((e) => `.${e}`)]).join(",");

export const ASK = ["off", "optional", "required"] as const;
export type Ask = (typeof ASK)[number];

export const COLLECT_LIMITS = { files: 10_000, mb: 1_000_000, visitFiles: 1000, title: 120, intro: 2000, linksPerFolder: 20 } as const;
export const COLLECT_DEFAULT_DAYS = 30;
// A visitor's e-mail address is kept this long after their last file.
export const COLLECT_EMAIL_DAYS = 90;

export const collectOptions = z.object({
  // All that may arrive through the link, and through one visit.
  files: z.number().int().min(1).max(COLLECT_LIMITS.files),
  mb: z.number().int().min(1).max(COLLECT_LIMITS.mb),
  visitFiles: z.number().int().min(1).max(COLLECT_LIMITS.visitFiles),
  visitMb: z.number().int().min(1).max(COLLECT_LIMITS.mb),
  // The largest file; null: what the link's owner may upload.
  fileMb: z.number().int().min(1).max(COLLECT_LIMITS.mb).nullable(),
  // Empty: everything Flowplan takes.
  types: z.array(z.enum(COLLECT_TYPES)).max(COLLECT_TYPES.length).transform((list) => COLLECT_TYPES.filter((type) => list.includes(type))),
  name: z.enum(ASK),
  email: z.enum(ASK),
  // A subfolder per visit.
  subfolders: z.boolean(),
  // The folder's followers hear of new files as well, not only the owner.
  followers: z.boolean(),
});
export type CollectOptions = z.output<typeof collectOptions>;
export const COLLECT_DEFAULTS: CollectOptions = {
  files: 500,
  mb: 5120,
  visitFiles: 50,
  visitMb: 1024,
  fileMb: null,
  types: [],
  name: "required",
  email: "off",
  subfolders: false,
  followers: false,
};
export function readCollectOptions(raw: string | null | undefined): CollectOptions {
  try {
    const parsed = collectOptions.safeParse({ ...COLLECT_DEFAULTS, ...jsonMembers(JSON.parse(raw || "{}")) });
    return parsed.success ? parsed.data : COLLECT_DEFAULTS;
  } catch {
    return COLLECT_DEFAULTS;
  }
}

// How a link stands, for its owner; everything but "open" is the same closed
// page to a visitor.
//   paused    switched off by hand
//   ended     its end date has passed
//   full      its most files or size have arrived
//   folder    the folder is archived, in the trash, locked or protected
//   off       public links or folders are switched off here
//   creator   whoever made it may no longer share the folder
export const COLLECT_STATES = ["open", "paused", "ended", "full", "folder", "off", "creator"] as const;
export type CollectState = (typeof COLLECT_STATES)[number];

export type CollectLink = {
  id: string;
  url: string;
  title: string;
  intro: string;
  state: CollectState;
  password: boolean;
  expiresAt: number | null;
  options: CollectOptions;
  // What has arrived, and through how many visits.
  files: number;
  bytes: number;
  visits: number;
  createdAt: number;
  createdBy: { id: string; name: string } | null;
};

// What the upload page knows about its link – nothing about the folder.
export type CollectPage = {
  title: string;
  intro: string;
  name: Ask;
  email: Ask;
  types: CollectType[];
  // Per visit; bytes of the largest file.
  files: number;
  bytes: number;
  fileBytes: number;
  expiresAt: number | null;
};
export type CollectSent = { id: string; name: string; size: number };

// The answers a visitor can get. None of them says anything about the
// folder, what is in it or whose storage is full.
export const COLLECT_TEXTS = {
  closed: "Dieser Link nimmt gerade keine Dateien an. Frag die Person, von der du ihn hast.",
  room: "Dafür ist hier gerade kein Platz. Frag die Person, von der du den Link hast.",
  visit: "Mehr passt mit diesem Besuch nicht.",
  large: "Diese Datei ist zu groß.",
  empty: "Diese Datei ist leer.",
  type: "Diese Art von Datei wird hier nicht angenommen.",
  many: "Zu viele Anfragen. Bitte versuche es in ein paar Minuten noch einmal.",
  again: "Das hat nicht geklappt. Bitte schicke die Datei noch einmal.",
  gone: "Dein Besuch ist abgelaufen. Lade die Seite neu und fang noch einmal an.",
  password: "Dieser Link ist mit einem Passwort geschützt.",
  name: "Bitte gib deinen Namen ein.",
  email: "Bitte gib eine gültige E-Mail-Adresse ein.",
} as const;
