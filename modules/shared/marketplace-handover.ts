// The browser hand-overs with the Flowplan Marketplace (docs: Marketplace),
// as pure functions the components and the tests share. Client-safe.
//
//   Publishing (instance → marketplace): the instance opens
//   <marketplace>/submit?handover=1; that page posts
//   {type: "flowplan-marketplace-ready"} to its opener; the instance answers
//   {type: "flowplan-marketplace-package", name, bytes} – only to the
//   configured marketplace origin and only to the window it opened.
//
//   Importing (marketplace → instance): the marketplace opens
//   <instance>/#marketplace-import; this page posts
//   {type: "flowplan-instance-ready", version} to its opener with the
//   marketplace origin as target; the marketplace answers
//   {type: "flowplan-marketplace-template", id, version, bytes, sha256, …},
//   accepted only from that origin and from the opener, and only when the
//   bytes match the checksum.
import { z } from "zod";
import { PACKAGE_LIMITS } from "./marketplace-format";

export const MAX_PACKAGE_BYTES = PACKAGE_LIMITS.packageBytes;
export const PACKAGE_EXTENSION = ".flowplan-template";
export const IMPORT_HASH = "#marketplace-import";

export const SUBMIT_READY = "flowplan-marketplace-ready";
export const SUBMIT_PACKAGE = "flowplan-marketplace-package";
export const INSTANCE_READY = "flowplan-instance-ready";
export const TEMPLATE_MESSAGE = "flowplan-marketplace-template";

// Links that open the marketplace carry #from=<this instance's origin>: the
// marketplace keeps it as the visitor's instance for "In Flowplan öffnen" –
// in the browser only; a fragment never reaches its server.
export function withFrom(url: string, instanceOrigin?: string | null) {
  if (!instanceOrigin) return url;
  return `${url}${url.includes("#") ? "&" : "#"}from=${encodeURIComponent(instanceOrigin)}`;
}
export const submitAddress = (origin: string, instanceOrigin?: string | null) => withFrom(`${origin}/submit?handover=1`, instanceOrigin);
// The submit page without a hand-over, to upload the package as a file –
// where no opener can exist (older desktop apps, the mobile apps' web view)
// or the marketplace did not say "ready" in time.
export const uploadAddress = (origin: string, instanceOrigin?: string | null) => withFrom(`${origin}/submit`, instanceOrigin);
// How long the submit page has to say "ready" before the package is saved
// as a file instead (it says so as soon as it has loaded).
export const READY_MS = 8_000;
// The marketplace for browsing (a path on it, default the start page); null
// when the marketplace is off here (FLOWPLAN_MARKETPLACE_URL=off or the
// admin switch: no config).
export function browseAddress(config: { origin: string } | null | undefined, instanceOrigin?: string | null, path = "/") {
  if (!config) return null;
  return withFrom(`${config.origin}${path.startsWith("/") ? path : `/${path}`}`, instanceOrigin);
}
// A marketplace page the marketplace itself named (a template's url): the
// fragment only when it really is on the configured marketplace.
export function marketplacePageAddress(url: string, config: { origin: string } | null | undefined, instanceOrigin?: string | null) {
  try {
    if (config && new URL(url).origin === config.origin) return withFrom(url, instanceOrigin);
  } catch {}
  return url;
}
export const isImportHash = (hash: string) => hash === IMPORT_HASH || hash.startsWith(`${IMPORT_HASH}&`) || hash.startsWith(`${IMPORT_HASH}?`);

// Messages are answered only when they come from the configured origin and
// from the window we expect (the opener, or the window we opened).
export type MessageLike<Source> = { origin: string; source: Source | null; data: unknown };
export function trustedSource<Source>(event: MessageLike<Source>, origin: string | null, expected: Source | null) {
  return !!origin && !!expected && event.origin === origin && event.source === expected;
}

export const instanceReady = (version: string) => ({ type: INSTANCE_READY, version: version.slice(0, 40) });

// {type: "flowplan-marketplace-ready"} from the submit page.
export const isSubmitReady = (data: unknown) => !!data && typeof data === "object" && (data as { type?: unknown }).type === SUBMIT_READY;

export const packageMessage = (name: string, bytes: ArrayBuffer) => ({ type: SUBMIT_PACKAGE, name: name.slice(0, 120), bytes });

export type TemplateMessage = {
  id: string;
  version: number;
  bytes: ArrayBuffer;
  sha256: string;
  slug?: string;
  title?: string;
  kind?: string;
  author?: string;
  license?: string;
  url?: string;
};
const trimmed = (max: number) => z.string().transform((v) => v.trim().slice(0, max));
const text = (max: number) => trimmed(max).transform((v) => v || undefined).catch(undefined);
const templateMessage = z.object({
  type: z.literal(TEMPLATE_MESSAGE),
  bytes: z
    .custom<ArrayBuffer>((v) => v instanceof ArrayBuffer || Object.prototype.toString.call(v) === "[object ArrayBuffer]")
    .refine((bytes) => bytes.byteLength > 0 && bytes.byteLength <= MAX_PACKAGE_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i).transform((v) => v.toLowerCase()),
  id: trimmed(100).pipe(z.string().min(1)),
  version: z.number().min(0).refine((v) => Number.isInteger(v)),
  slug: text(120),
  title: text(200),
  kind: text(30),
  author: text(120),
  license: text(30),
  url: text(500).transform((url) => (url && /^https?:\/\//i.test(url) ? url : undefined)),
}).transform((m): TemplateMessage => ({ id: m.id, version: m.version, bytes: m.bytes, sha256: m.sha256, slug: m.slug, title: m.title, kind: m.kind, author: m.author, license: m.license, url: m.url }));

// The template from the marketplace: required id, version, bytes and a
// hex sha256; the extras only for the preview (the package itself decides).
export function parseTemplateMessage(data: unknown): TemplateMessage | null {
  return templateMessage.safeParse(data).data ?? null;
}

export async function sha256Hex(bytes: ArrayBuffer | Uint8Array) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", view as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export async function checksumMatches(message: TemplateMessage) {
  return (await sha256Hex(message.bytes)) === message.sha256;
}

// template.json `title` of a package built here: the title in the
// template's own language – the German one for German content when there
// is one, else the English one (which every new package has, `titles.en`).
export const packageTitle = (language: string, titles: { de?: string; en?: string }) => ((language === "de" && titles.de?.trim()) || titles.en?.trim() || titles.de?.trim() || "").slice(0, PACKAGE_LIMITS.title);

// The publish dialog's title fields, prefilled from the page's title: into
// the field of the interface language – German for German, English for
// every other one (the English title is the required one).
export const publishTitles = (locale: string, name: string) => {
  const title = name.trim().slice(0, PACKAGE_LIMITS.title);
  return locale === "de" ? { de: title, en: "" } : { de: "", en: title };
};
// What the publish dialog sends to /api/marketplace/package as `meta`.
export type PublishFields = { titleDe: string; titleEn: string; summaryDe: string; summaryEn: string; category: string; tags: string; language: string };
export const publishMeta = (f: PublishFields) => ({
  titles: { de: f.titleDe.trim(), en: f.titleEn.trim() },
  summary: { de: f.summaryDe.trim(), en: f.summaryEn.trim() },
  category: f.category,
  tags: [...new Set(f.tags.split(",").map((x) => x.trim()).filter(Boolean))].slice(0, PACKAGE_LIMITS.tags).map((x) => x.slice(0, PACKAGE_LIMITS.tag)),
  language: f.language,
});

// A safe file name for "Als Datei herunterladen".
export const packageFileName = (title: string) => `${(title.replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g, "-").trim() || "vorlage").slice(0, 80)}${PACKAGE_EXTENSION}`;
