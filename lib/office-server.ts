// The office server of the instance (#1664): Collabora Online or OnlyOffice
// Docs, run by the administrators themselves, that edits Word, Excel,
// PowerPoint and OpenDocument files over WOPI. Its address is an instance
// setting (officeServerUrl, Settings → Instance → Extensions & domains) or
// OFFICE_SERVER_URL in the environment, which wins; without one nothing of
// it exists ("off" keeps it switched off).
//
//   OFFICE_SERVER_URL           the address browsers open the editor at
//   OFFICE_SERVER_INTERNAL_URL  where this server reads its discovery, when
//                               that is another one (a container's name)
//   OFFICE_WOPI_URL             where the office server reaches Flowplan,
//                               when that is not APP_URL
//   OFFICE_ALLOW_PRIVATE=true   the setting may name an internal address
//
// What the server can do and the keys it signs with are in its discovery
// (/hosting/discovery), read through lib/safe-fetch.ts without following
// redirects. Whatever addresses stand in there, the browser is only ever
// sent to the origin entered here.
import { isIP } from "node:net";
import { appUrl, HttpError } from "./auth";
import { instanceSettings } from "./instance-settings";
import { isOfficeExtension, OWN_OFFICE_OFFER, type OfficeExtension, type OfficeOffer } from "./office-edit";
import { proofKey, type ProofKeys } from "./office-proof";
import { privateAddress, safeFetch } from "./safe-fetch";
import { securityEvent } from "./security-events";

export const OFFICE_TEXTS = {
  address: "Bitte die Adresse des Office-Servers angeben, zum Beispiel https://office.example.org, ohne Zugangsdaten und ohne Parameter.",
  insecure: "Flowplan läuft über HTTPS, deshalb braucht auch der Office-Server eine HTTPS-Adresse: Browser zeigen ihn sonst nicht an.",
  internal: "Das ist eine interne Adresse. Interne Office-Server erlaubt OFFICE_ALLOW_PRIVATE=true.",
  unreachable: "Der Office-Server antwortet nicht. Prüfe die Adresse und ob dieser Server ihn erreicht.",
  notOffice: "Unter dieser Adresse antwortet kein Office-Server mit WOPI. Bei OnlyOffice muss WOPI eingeschaltet sein (WOPI_ENABLED=true).",
  off: "Office-Dateien lassen sich in dieser Instanz nicht bearbeiten.",
  fixed: "Die Adresse des Office-Servers steht in den Umgebungsvariablen (OFFICE_SERVER_URL).",
} as const;

type Env = Record<string, string | undefined>;
export const officeAllowPrivate = (env: Env = process.env) => env.OFFICE_ALLOW_PRIVATE === "true";
const isLocalName = (host: string) => host === "localhost" || /\.(localhost|local|internal)$/.test(host) || !host.includes(".");
const overHttps = () => new URL(appUrl()).protocol === "https:";

// An address without credentials, parameters or a slash at its end; null
// when it is none.
export function officeAddress(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) return null;
  const path = url.pathname.replace(/\/+$/, "");
  if (!/^(\/[A-Za-z0-9._~-]+)*$/.test(path)) return null;
  return url.origin + path;
}
// The setting as it is saved, or a 400 that says what is wrong with it. An
// internal address only with OFFICE_ALLOW_PRIVATE=true (a name that resolves
// to one is refused when it is asked).
export function checkedOfficeServer(input: unknown, allowPrivate = officeAllowPrivate()): string {
  if (typeof input !== "string" || input.length > 500) throw new HttpError(400, OFFICE_TEXTS.address);
  if (!input.trim()) return "";
  const address = officeAddress(input);
  if (!address) throw new HttpError(400, OFFICE_TEXTS.address);
  const url = new URL(address),
    host = url.hostname.replace(/^\[|\]$/g, "");
  if (!allowPrivate && ((isIP(host) && privateAddress(host)) || (!isIP(host) && isLocalName(host)))) {
    securityEvent("blocked.ssrf", { detail: host });
    throw new HttpError(400, OFFICE_TEXTS.internal);
  }
  if (url.protocol === "http:" && overHttps()) throw new HttpError(400, OFFICE_TEXTS.insecure);
  if (url.protocol === "http:" && !allowPrivate) throw new HttpError(400, OFFICE_TEXTS.address);
  return address;
}

export type OfficeServer = {
  // Where the browser opens the editor.
  url: string;
  origin: string;
  // Where this server reads the discovery, and whether it may be internal.
  internal: string;
  allowPrivate: boolean;
  fromEnv: boolean;
};
const warned = new Set<string>();
function warnOnce(text: string) {
  if (!warned.has(text)) console.warn(text);
  warned.add(text);
}
const serverAt = (url: string, allowPrivate: boolean, fromEnv: boolean, env: Env): OfficeServer => {
  // The operator's own word, so it may be internal.
  const internal = officeAddress(env.OFFICE_SERVER_INTERNAL_URL || "");
  if (env.OFFICE_SERVER_INTERNAL_URL && !internal) warnOnce("OFFICE_SERVER_INTERNAL_URL is not an http(s) address; OFFICE_SERVER_URL is used instead.");
  return { url, origin: new URL(url).origin, internal: internal ?? url, allowPrivate: allowPrivate || !!internal, fromEnv };
};
// OFFICE_SERVER_URL: undefined – not set, null – switched off or unusable.
export function officeServerFromEnv(env: Env = process.env): OfficeServer | null | undefined {
  const raw = (env.OFFICE_SERVER_URL || "").trim();
  if (!raw) return undefined;
  if (raw.toLowerCase() === "off") return null;
  const address = officeAddress(raw);
  if (!address || (address.startsWith("http:") && overHttps())) {
    warnOnce(`OFFICE_SERVER_URL "${raw}" is not usable (https://…, or http:// while APP_URL is http too); office files are not edited.`);
    return null;
  }
  return serverAt(address, true, true, env);
}
export async function officeServer(): Promise<OfficeServer | null> {
  const fixed = officeServerFromEnv();
  if (fixed !== undefined) return fixed;
  const stored = officeAddress((await instanceSettings()).officeServerUrl);
  if (!stored || (stored.startsWith("http:") && overHttps())) return null;
  return serverAt(stored, officeAllowPrivate(), false, process.env);
}
// The origin the pages with the editor may frame and send a form to
// (proxy.ts); no other page does.
export async function officeFrameOrigins(path: string): Promise<string[]> {
  if (!/^\/office\/[^/]+$/.test(path)) return [];
  const server = await officeServer();
  return server ? [server.origin] : [];
}
// Where the office server reaches Flowplan: what it signs, too.
export function officeWopiBase(env: Env = process.env) {
  return officeAddress(env.OFFICE_WOPI_URL || "") ?? appUrl().replace(/\/+$/, "");
}
export const wopiSource = (fileId: string) => `${officeWopiBase()}/api/wopi/files/${fileId}`;

// ---- The discovery -------------------------------------------------------

export type OfficeProduct = "collabora" | "onlyoffice" | "other";
export type Discovery = {
  product: OfficeProduct;
  actions: Map<OfficeExtension, { edit?: string; view?: string }>;
  // null: the server signs nothing (Collabora without a key, OnlyOffice
  // without a key pair).
  proof: ProofKeys | null;
};
const MAX_DISCOVERY_BYTES = 4 * 1024 * 1024;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (text: string) =>
  text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (whole, hex, dec, name) => {
    if (name) return ENTITIES[name.toLowerCase()];
    const code = parseInt(hex || dec, hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
function attributes(tag: string) {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([A-Za-z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1].toLowerCase()] = unescape(m[2] ?? m[3]);
  return out;
}
export function parseDiscovery(xml: string): Discovery | null {
  if (!/<wopi-discovery[\s>]/.test(xml)) return null;
  const actions: Discovery["actions"] = new Map();
  for (const m of xml.matchAll(/<action\s(?:[^>"']|"[^"]*"|'[^']*')*>/g)) {
    const a = attributes(m[0]);
    const extension = (a.ext || "").toLowerCase();
    if ((a.name !== "edit" && a.name !== "view") || !a.urlsrc || a.urlsrc.length > 4000 || !/^https?:\/\/./i.test(a.urlsrc) || !URL.canParse(a.urlsrc) || !isOfficeExtension(extension)) continue;
    const known = actions.get(extension) ?? {};
    known[a.name] ??= a.urlsrc;
    actions.set(extension, known);
  }
  if (!actions.size) return null;
  const urls = [...actions.values()].flatMap((a) => [a.edit, a.view]).join(" ");
  const key = /<proof-key\s(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(xml);
  const k = key ? attributes(key[0]) : {};
  const current = proofKey(k.modulus, k.exponent);
  return {
    product: /\/hosting\/wopi\//.test(urls) ? "onlyoffice" : /\/(browser|loleaflet)\//.test(urls) ? "collabora" : "other",
    actions,
    proof: current && { current, old: proofKey(k.oldmodulus, k.oldexponent) },
  };
}
export async function readDiscovery(base: string, allowPrivate: boolean): Promise<Discovery> {
  let answer;
  try {
    // With headers of its own the request follows no redirect.
    answer = await safeFetch(`${base}/hosting/discovery`, { maxBytes: MAX_DISCOVERY_BYTES, timeout: 5000, accept: "text/xml, application/xml", allowPrivate, headers: { "user-agent": "Flowplan" } });
  } catch (error) {
    if (error instanceof HttpError && error.status === 400) throw new HttpError(400, OFFICE_TEXTS.internal);
    throw new HttpError(502, OFFICE_TEXTS.unreachable, { service: "office", host: base });
  }
  const found = answer.status === 200 ? parseDiscovery(answer.body) : null;
  if (!found) throw new HttpError(502, OFFICE_TEXTS.notOffice, { service: "office", host: base });
  return found;
}

// Kept for an hour per process and read again in the background after that;
// a server that does not answer is asked again after half a minute, with
// what was known of it until then.
const FRESH_MS = 60 * 60_000,
  RETRY_MS = 30_000,
  FORCED_MS = 60_000;
type Kept = { data: Discovery | null; at: number; failedAt: number; loading: Promise<Discovery | null> | null };
const kept = ((globalThis as { flowplanOffice?: Map<string, Kept> }).flowplanOffice ??= new Map());
export const forgetDiscovery = () => kept.clear();
function reload(server: OfficeServer, entry: Kept) {
  return (entry.loading ??= readDiscovery(server.internal, server.allowPrivate)
    .then((data) => {
      entry.data = data;
      entry.at = Date.now();
      return data;
    })
    .catch((error) => {
      entry.failedAt = Date.now();
      console.warn(`Office server: ${error instanceof Error ? error.message : error}`);
      return entry.data;
    })
    .finally(() => (entry.loading = null)));
}
const entryOf = (server: OfficeServer) => {
  let entry = kept.get(server.internal);
  if (!entry) {
    if (kept.size > 8) kept.clear();
    kept.set(server.internal, (entry = { data: null, at: 0, failedAt: 0, loading: null }));
  }
  return entry;
};
export async function discovery(server: OfficeServer): Promise<Discovery | null> {
  const entry = entryOf(server),
    now = Date.now();
  if (entry.data && now - entry.at < FRESH_MS) return entry.data;
  if (entry.loading) return entry.data ?? (await entry.loading);
  if (now - entry.failedAt < RETRY_MS) return entry.data;
  const loading = reload(server, entry);
  return entry.data ?? (await loading);
}
// The keys again after a signature did not fit: the office server may have
// new ones. At most once a minute.
export async function renewedDiscovery(server: OfficeServer): Promise<Discovery | null> {
  const entry = entryOf(server);
  if (Date.now() - Math.max(entry.at, entry.failedAt) < FORCED_MS) return entry.data;
  return await reload(server, entry);
}

// ---- What people are offered ---------------------------------------------

const offerOf = (found: Discovery): Pick<OfficeOffer, "edit" | "view"> => ({
  edit: [...found.actions].filter(([, a]) => a.edit).map(([extension]) => extension),
  view: [...found.actions].filter(([, a]) => !a.edit && a.view).map(([extension]) => extension),
});
// For the app (lib/api.ts bootstrap): without an office server Flowplan's own
// editors (null when they are switched off). A slow one holds nobody up:
// until its discovery is read, nothing is offered.
export async function officeOffer(patience = 1500): Promise<OfficeOffer | null> {
  const server = await officeServer();
  if (!server) return (await instanceSettings()).officeEditors ? OWN_OFFICE_OFFER : null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const found = await Promise.race([discovery(server), new Promise<null>((done) => (timer = setTimeout(() => done(null), patience)))]);
  clearTimeout(timer);
  return found && { ...offerOf(found), newFormat: (await instanceSettings()).officeNewFormat };
}

// The connection test of the settings: what the server under this address
// can do. Only that – never anything of its answer.
export type OfficeCheck = { product: OfficeProduct; edit: OfficeExtension[]; view: OfficeExtension[]; signed: boolean; host: string };
export async function checkOfficeServer(input?: string): Promise<OfficeCheck> {
  const fixed = officeServerFromEnv();
  const address = fixed ? null : checkedOfficeServer(input ?? (await instanceSettings()).officeServerUrl);
  if (fixed === null || address === "") throw new HttpError(400, OFFICE_TEXTS.address);
  const server = fixed ?? serverAt(address!, officeAllowPrivate(), false, process.env);
  const found = await readDiscovery(server.internal, server.allowPrivate);
  return { product: found.product, ...offerOf(found), signed: !!found.proof, host: new URL(officeWopiBase()).host };
}

// ---- The address of the editor -------------------------------------------

// Placeholders the discovery may hold in an address: "<ui=UI_LLCC&>".
export function editorUrl(server: Pick<OfficeServer, "url" | "origin">, urlsrc: string, values: { source: string; language: string; dark: boolean }): string {
  const known: Record<string, string> = { UI_LLCC: values.language, DC_LLCC: values.language, THEME_ID: values.dark ? "2" : "1", WOPI_SOURCE: values.source };
  const filled = urlsrc.replace(/<([A-Za-z_]+)=([A-Z_]+)&?>/g, (_, name: string, value: string) => (Object.hasOwn(known, value) ? `${name}=${encodeURIComponent(known[value])}&` : ""));
  const given = new URL(filled, `${server.url}/`);
  // Always the entered server, under the path it was entered with (an
  // address without a host has a path without a slash).
  const base = new URL(server.url).pathname.replace(/\/+$/, "");
  const wanted = given.pathname.startsWith("/") ? given.pathname : "/";
  const path = !base || wanted === base || wanted.startsWith(`${base}/`) ? wanted : base + wanted;
  const query = given.search.slice(1).split("&").filter(Boolean);
  if (!query.some((part) => /^wopisrc=/i.test(part))) query.push(`WOPISrc=${encodeURIComponent(values.source)}`);
  if (!query.some((part) => /^lang=/i.test(part))) query.push(`lang=${encodeURIComponent(values.language)}`);
  return `${server.origin}${path}?${query.join("&")}`;
}
