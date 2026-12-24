// The address of the office server (#1664): checked as the administrators save it
// (modules/instance/instance-settings.ts) and read from the environment. What the
// server can do is in modules/office/office-server.ts, which lists the variables.
import { isIP } from "node:net";
import { z } from "zod";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { privateAddress } from "@/modules/platform/ip-address";
import { securityEvent } from "@/modules/platform/security-recorder";

export const OFFICE_TEXTS = {
  address: "Bitte die Adresse des Office-Servers angeben, zum Beispiel https://office.example.org, ohne Zugangsdaten und ohne Parameter.",
  insecure: "K-Note läuft über HTTPS, deshalb braucht auch der Office-Server eine HTTPS-Adresse: Browser zeigen ihn sonst nicht an.",
  internal: "Das ist eine interne Adresse. Interne Office-Server erlaubt OFFICE_ALLOW_PRIVATE=true.",
  unreachable: "Der Office-Server antwortet nicht. Prüfe die Adresse und ob dieser Server ihn erreicht.",
  notOffice: "Unter dieser Adresse antwortet kein Office-Server mit WOPI. Bei OnlyOffice muss WOPI eingeschaltet sein (WOPI_ENABLED=true).",
  off: "Office-Dateien lassen sich in dieser Instanz nicht bearbeiten.",
  fixed: "Die Adresse des Office-Servers steht in den Umgebungsvariablen (OFFICE_SERVER_URL).",
} as const;

export type Env = Record<string, string | undefined>;
export const officeAllowPrivate = (env: Env = process.env) => env.OFFICE_ALLOW_PRIVATE === "true";
const isLocalName = (host: string) => host === "localhost" || /\.(localhost|local|internal)$/.test(host) || !host.includes(".");
export const overHttps = () => new URL(appUrl()).protocol === "https:";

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
const addressInput = z.string().max(500);
export function checkedOfficeServer(input: Parameters<typeof addressInput.safeParse>[0], allowPrivate = officeAllowPrivate()): string {
  const entered = addressInput.safeParse(input);
  if (!entered.success) throw new HttpError(400, OFFICE_TEXTS.address);
  if (!entered.data.trim()) return "";
  const address = officeAddress(entered.data);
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
export const serverAt = (url: string, allowPrivate: boolean, fromEnv: boolean, env: Env): OfficeServer => {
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
