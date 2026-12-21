// Finding the IMAP and SMTP servers for an e-mail address: a built-in table
// of well-known providers, the domain's own autoconfig file
// (autoconfig.<domain>/mail/config-v1.1.xml) and Thunderbird's ISPDB. The
// caller passes the fetch function (the UI decides whether requests go
// straight from the browser or elsewhere); DNS SRV is not possible in a
// browser. Only what the relay can reach is kept: IMAP on 993 with TLS,
// SMTP on 465 with TLS or on 587 with STARTTLS.

import { normalizeHost } from "./transport";

export type SocketType = "SSL" | "STARTTLS";
export type AuthKind = "password" | "oauth2";

export interface ServerSettings {
  host: string;
  port: 993 | 465 | 587;
  socket: SocketType;
  /** The user name to sign in with (placeholders resolved). */
  username: string;
  auth: AuthKind[];
}

export interface MailSettings {
  source: "builtin" | "autoconfig" | "ispdb" | "guess";
  /** Display name of the provider, when known. */
  provider?: string;
  imap: ServerSettings[];
  smtp: ServerSettings[];
  /** The provider's OAuth, when it signs in that way. */
  oauth?: "google" | "microsoft";
  /** Hint for the UI (e.g. "needs an app password"). */
  note?: "app-password" | "enable-imap";
}

export type FetchText = (url: string) => Promise<string | null>;

/** The parts of an address, or null when it is not one. */
export function splitAddress(email: string): { local: string; domain: string } | null {
  const match = /^([^@\s]+)@([^@\s]+)$/.exec(email.trim());
  if (!match) return null;
  const domain = normalizeHost(match[2]);
  return domain ? { local: match[1], domain } : null;
}

// ── Built-in providers ─────────────────────────────────────────────────

interface Builtin {
  name: string;
  domains: string[];
  imap: string;
  smtp: string;
  smtpPort?: 465 | 587;
  oauth?: "google" | "microsoft";
  note?: MailSettings["note"];
  /** The user name is the local part only (e.g. web.de accepts both). */
  localUser?: boolean;
}

const BUILTIN: Builtin[] = [
  { name: "Gmail", domains: ["gmail.com", "googlemail.com"], imap: "imap.gmail.com", smtp: "smtp.gmail.com", oauth: "google", note: "app-password" },
  {
    name: "Microsoft",
    domains: ["outlook.com", "outlook.de", "hotmail.com", "hotmail.de", "live.com", "live.de", "msn.com"],
    imap: "outlook.office365.com",
    smtp: "smtp-mail.outlook.com",
    smtpPort: 587,
    oauth: "microsoft",
  },
  { name: "iCloud", domains: ["icloud.com", "me.com", "mac.com"], imap: "imap.mail.me.com", smtp: "smtp.mail.me.com", smtpPort: 587, note: "app-password" },
  { name: "Posteo", domains: ["posteo.de", "posteo.net", "posteo.org", "posteo.eu", "posteo.at", "posteo.ch"], imap: "posteo.de", smtp: "posteo.de" },
  { name: "mailbox.org", domains: ["mailbox.org"], imap: "imap.mailbox.org", smtp: "smtp.mailbox.org" },
  { name: "Fastmail", domains: ["fastmail.com", "fastmail.fm"], imap: "imap.fastmail.com", smtp: "smtp.fastmail.com", note: "app-password" },
  { name: "GMX", domains: ["gmx.de", "gmx.net", "gmx.at", "gmx.ch", "gmx.com"], imap: "imap.gmx.net", smtp: "mail.gmx.net", note: "enable-imap" },
  { name: "WEB.DE", domains: ["web.de"], imap: "imap.web.de", smtp: "smtp.web.de", note: "enable-imap" },
  { name: "Telekom", domains: ["t-online.de", "magenta.de"], imap: "secureimap.t-online.de", smtp: "securesmtp.t-online.de" },
  { name: "Yahoo", domains: ["yahoo.com", "yahoo.de", "ymail.com", "rocketmail.com"], imap: "imap.mail.yahoo.com", smtp: "smtp.mail.yahoo.com", note: "app-password" },
];

/** Microsoft 365 (work and school accounts): only for the UI to offer by hand. */
export const MICROSOFT_365: MailSettings = {
  source: "builtin",
  provider: "Microsoft 365",
  imap: [{ host: "outlook.office365.com", port: 993, socket: "SSL", username: "", auth: ["oauth2"] }],
  smtp: [{ host: "smtp.office365.com", port: 587, socket: "STARTTLS", username: "", auth: ["oauth2"] }],
  oauth: "microsoft",
};

export function builtinSettings(email: string): MailSettings | null {
  const parts = splitAddress(email);
  if (!parts) return null;
  const entry = BUILTIN.find((provider) => provider.domains.includes(parts.domain));
  if (!entry) return null;
  const auth: AuthKind[] = entry.oauth ? ["oauth2", "password"] : ["password"];
  const username = entry.localUser ? parts.local : email.trim();
  const smtpPort = entry.smtpPort ?? 465;
  return {
    source: "builtin",
    provider: entry.name,
    imap: [{ host: entry.imap, port: 993, socket: "SSL", username, auth }],
    smtp: [{ host: entry.smtp, port: smtpPort, socket: smtpPort === 465 ? "SSL" : "STARTTLS", username, auth }],
    oauth: entry.oauth,
    note: entry.note,
  };
}

// ── Autoconfig XML (Thunderbird's format) ──────────────────────────────

interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const isEntityName = (name: string): name is keyof typeof ENTITIES => Object.hasOwn(ENTITIES, name);

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] === "#") {
      const code = entity[1] === "x" || entity[1] === "X" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    }
    const name = entity.toLowerCase();
    return isEntityName(name) ? ENTITIES[name] : whole;
  });
}

/** A small, tolerant XML reader for the autoconfig format (no DTDs, no namespaces needed). */
export function parseXml(xml: string): XmlNode | null {
  let stripped = xml;
  // Until nothing changes: a comment or processing instruction split by another one cannot survive.
  for (let i = 0; i < 100; i++) {
    const next = stripped.replace(/<\?[\s\S]*?\?>/g, "").replace(/<!--[\s\S]*?-->/g, "");
    if (next === stripped) break;
    stripped = next;
  }
  const source = stripped.replace(/<!DOCTYPE[^>]*>/gi, "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, data: string) => data.replace(/&/g, "&amp;").replace(/</g, "&lt;"));
  const root: XmlNode = { name: "#root", attrs: {}, children: [], text: "" };
  const stack: XmlNode[] = [root];
  const tag = /<(\/?)([A-Za-z_][\w.\-:]*)((?:\s+[\w.\-:]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let match: RegExpExecArray | null;
  while ((match = tag.exec(source))) {
    const [, closing, name, attrText, selfClosing, text] = match;
    const top = stack[stack.length - 1];
    if (text !== undefined) {
      top.text += decodeEntities(text);
      continue;
    }
    const local = name.includes(":") ? name.split(":").pop()! : name;
    if (closing) {
      // Close up to the matching element; tolerate stray closers.
      const index = stack.map((n) => n.name).lastIndexOf(local);
      if (index > 0) stack.length = index;
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const attr of attrText.matchAll(/([\w.\-:]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[attr[1]] = decodeEntities(attr[2] ?? attr[3] ?? "");
    const node: XmlNode = { name: local, attrs, children: [], text: "" };
    top.children.push(node);
    if (!selfClosing) stack.push(node);
    if (stack.length > 64) return null;
  }
  return root;
}

const child = (node: XmlNode, name: string) => node.children.find((c) => c.name === name);
const children = (node: XmlNode, name: string) => node.children.filter((c) => c.name === name);
const textOf = (node: XmlNode | undefined) => node?.text.trim() ?? "";

function resolvePlaceholders(value: string, email: string): string {
  const parts = splitAddress(email);
  return value
    .replace(/%EMAILADDRESS%/g, email.trim())
    .replace(/%EMAILLOCALPART%/g, parts?.local ?? "")
    .replace(/%EMAILDOMAIN%/g, parts?.domain ?? "");
}

const isMailPort = (port: number): port is ServerSettings["port"] => port === 993 || port === 465 || port === 587;

function serverFrom(node: XmlNode, email: string): ServerSettings | null {
  const type = node.attrs.type;
  const host = normalizeHost(resolvePlaceholders(textOf(child(node, "hostname")), email));
  const port = Number(textOf(child(node, "port")));
  const socketType = textOf(child(node, "socketType")).toUpperCase();
  if (!host) return null;
  const socket: SocketType | null = socketType === "SSL" || socketType === "TLS" ? "SSL" : socketType === "STARTTLS" ? "STARTTLS" : null;
  if (!socket) return null; // never plain text
  // What the relay reaches: IMAP 993/TLS; SMTP 465/TLS or 587/STARTTLS.
  if (type === "imap" && !(port === 993 && socket === "SSL")) return null;
  if (type === "smtp" && !((port === 465 && socket === "SSL") || (port === 587 && socket === "STARTTLS"))) return null;
  const auth = new Set<AuthKind>();
  for (const method of children(node, "authentication").map(textOf)) {
    if (method === "OAuth2") auth.add("oauth2");
    if (method === "password-cleartext" || method === "plain") auth.add("password");
  }
  if (!auth.size) return null; // only methods we speak
  if (!isMailPort(port)) return null;
  return { host, port, socket, username: resolvePlaceholders(textOf(child(node, "username")), email) || email.trim(), auth: [...auth] };
}

/** Reads an autoconfig file (clientConfig v1.1) for `email`; null when it names nothing usable. */
export function parseAutoconfig(xml: string, email: string, source: MailSettings["source"] = "autoconfig"): MailSettings | null {
  const parts = splitAddress(email);
  if (!parts) return null;
  const root = parseXml(xml);
  const config = root && child(root, "clientConfig");
  if (!config) return null;
  const providers = children(config, "emailProvider");
  const provider = providers.find((p) => children(p, "domain").some((d) => textOf(d).toLowerCase() === parts.domain)) ?? providers[0];
  if (!provider) return null;
  const imap = children(provider, "incomingServer")
    .filter((s) => s.attrs.type === "imap")
    .map((s) => serverFrom(s, email))
    .filter((s): s is ServerSettings => !!s);
  const smtp = children(provider, "outgoingServer")
    .filter((s) => s.attrs.type === "smtp")
    .map((s) => serverFrom(s, email))
    .filter((s): s is ServerSettings => !!s);
  if (!imap.length || !smtp.length) return null;
  const oauthHost = [...imap, ...smtp].find((s) => s.auth.includes("oauth2"))?.host ?? "";
  const oauth = /(^|\.)gmail\.com$|googlemail/.test(oauthHost) ? "google" : /office365\.com$|outlook\.com$/.test(oauthHost) ? "microsoft" : undefined;
  return { source, provider: textOf(child(provider, "displayName")) || undefined, imap, smtp, oauth };
}

/** The conventional names, to try when nothing else knows the domain. */
export function guessSettings(email: string): MailSettings | null {
  const parts = splitAddress(email);
  if (!parts) return null;
  const user = email.trim();
  return {
    source: "guess",
    imap: [
      { host: `imap.${parts.domain}`, port: 993, socket: "SSL", username: user, auth: ["password"] },
      { host: `mail.${parts.domain}`, port: 993, socket: "SSL", username: user, auth: ["password"] },
    ],
    smtp: [
      { host: `smtp.${parts.domain}`, port: 465, socket: "SSL", username: user, auth: ["password"] },
      { host: `smtp.${parts.domain}`, port: 587, socket: "STARTTLS", username: user, auth: ["password"] },
      { host: `mail.${parts.domain}`, port: 465, socket: "SSL", username: user, auth: ["password"] },
    ],
  };
}

/** Thunderbird's provider database (ISPDB), asked from the browser. */
export const ISPDB_ORIGIN = "https://autoconfig.thunderbird.net";

/** The URLs to ask, in order: the domain's own file first, then Thunderbird's ISPDB. */
export function autoconfigUrls(email: string): { url: string; source: "autoconfig" | "ispdb" }[] {
  const parts = splitAddress(email);
  if (!parts) return [];
  const address = encodeURIComponent(email.trim());
  return [
    { url: `https://autoconfig.${parts.domain}/mail/config-v1.1.xml?emailaddress=${address}`, source: "autoconfig" },
    { url: `${ISPDB_ORIGIN}/v1.1/${parts.domain}`, source: "ispdb" },
  ];
}

/**
 * Every candidate configuration for `email`, best first: the built-in table,
 * then autoconfig and ISPDB (through `fetchText`), then guesses. The UI tries
 * them in order until signing in works.
 */
export async function discoverSettings(email: string, fetchText?: FetchText): Promise<MailSettings[]> {
  if (!splitAddress(email)) return [];
  const out: MailSettings[] = [];
  const builtin = builtinSettings(email);
  if (builtin) out.push(builtin);
  if (fetchText && !builtin) {
    for (const { url, source } of autoconfigUrls(email)) {
      let xml: string | null = null;
      try {
        xml = await fetchText(url);
      } catch {
        xml = null;
      }
      const settings = xml ? parseAutoconfig(xml, email, source) : null;
      if (settings) {
        out.push(settings);
        break;
      }
    }
  }
  const guess = guessSettings(email);
  if (guess && !builtin) out.push(guess);
  return out;
}
