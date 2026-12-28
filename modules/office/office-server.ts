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
// (/hosting/discovery), read through modules/platform/safe-fetch.ts without following
// redirects. Whatever addresses stand in there, the browser is only ever
// sent to the origin entered here.
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { checkedOfficeServer, type Env, OFFICE_TEXTS, officeAddress, officeAllowPrivate, officeServerFromEnv, overHttps, serverAt, type OfficeServer } from "@/modules/instance/office-server-address";
import { OWN_OFFICE_OFFER } from "@/modules/files/office-edit";
import { isOfficeExtension, type OfficeExtension, type OfficeOffer } from "@/modules/shared/office-formats";
import { proofKey, type ProofKeys } from "./office-proof";
import { safeFetch } from "@/modules/platform/safe-fetch";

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
const ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);
const unescape = (text: string) =>
  text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (whole, hex, dec, name) => {
    if (name) return ENTITIES.get(name.toLowerCase()) ?? whole;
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
const holder: typeof globalThis & { flowplanOffice?: Map<string, Kept> } = globalThis;
const kept = (holder.flowplanOffice ??= new Map());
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
// For the app (modules/api/api.ts bootstrap): without an office server Flowplan's own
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
  const known = new Map([
    ["UI_LLCC", values.language],
    ["DC_LLCC", values.language],
    ["THEME_ID", values.dark ? "2" : "1"],
    ["WOPI_SOURCE", values.source],
  ]);
  const filled = urlsrc.replace(/<([A-Za-z_]+)=([A-Z_]+)&?>/g, (_, name: string, value: string) => {
    const placed = known.get(value);
    return placed === undefined ? "" : `${name}=${encodeURIComponent(placed)}&`;
  });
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
