import { isIP } from "node:net";

// Where the mail relay (modules/mail/mail-relay.ts, docs/specs/mail.md) may connect:
// only public unicast addresses on the mail ports, never anything inside the
// server's own networks. Stricter than modules/platform/safe-fetch.ts privateAddress():
// IPv6 is allowed only in global unicast (2000::/3) and every special-purpose
// block of the IANA registries is refused, for IPv4 as well. Pure functions,
// no I/O – tests/mail-relay-filter.test.ts.

// The ports a mail client needs: IMAP over TLS, SMTP over TLS ("submissions")
// and SMTP submission with STARTTLS. Port 25 (server to server) never.
export const MAIL_RELAY_PORTS = [993, 465, 587] as const;
export type MailRelayPort = (typeof MAIL_RELAY_PORTS)[number];
const mailRelayPorts: readonly number[] = MAIL_RELAY_PORTS;
export const isMailRelayPort = (port: number): port is MailRelayPort => mailRelayPorts.includes(port);

// IPv4 special-purpose blocks (RFC 6890 and the IANA registry): never a mail
// server on the internet.
const V4_BLOCKED: [number, number][] = [
  [v4("0.0.0.0"), 8], // "this network", 0.0.0.0
  [v4("10.0.0.0"), 8], // private
  [v4("100.64.0.0"), 10], // carrier-grade NAT
  [v4("127.0.0.0"), 8], // loopback
  [v4("169.254.0.0"), 16], // link local, cloud metadata 169.254.169.254
  [v4("172.16.0.0"), 12], // private
  [v4("192.0.0.0"), 24], // IETF protocol assignments
  [v4("192.0.2.0"), 24], // documentation
  [v4("192.31.196.0"), 24], // AS112
  [v4("192.52.193.0"), 24], // AMT
  [v4("192.88.99.0"), 24], // 6to4 relay anycast
  [v4("192.168.0.0"), 16], // private
  [v4("192.175.48.0"), 24], // AS112
  [v4("198.18.0.0"), 15], // benchmarking
  [v4("198.51.100.0"), 24], // documentation
  [v4("203.0.113.0"), 24], // documentation
  [v4("224.0.0.0"), 4], // multicast
  [v4("240.0.0.0"), 4], // reserved, 255.255.255.255
];
function v4(text: string): number {
  const parts = text.split(".").map(Number);
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}
function v4Blocked(value: number) {
  return V4_BLOCKED.some(([base, bits]) => (bits === 0 ? true : value >>> (32 - bits) === base >>> (32 - bits)));
}

// The 16 bytes of an IPv6 address, or null when it is not one. Zone ids
// ("fe80::1%eth0") are refused: a public address never has one.
export function ipv6Bytes(text: string): Uint8Array | null {
  if (!text || text.includes("%") || isIP(text) !== 6) return null;
  let s = text.toLowerCase();
  const tail: number[] = [];
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    if (isIP(dotted[1]) !== 4) return null;
    const n = v4(dotted[1]);
    tail.push((n >>> 16) & 0xffff, n & 0xffff);
    s = s.slice(0, -dotted[1].length);
    if (s.endsWith(":") && !s.endsWith("::")) s = s.slice(0, -1);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const groups = (part: string) => (part ? part.split(":").map((g) => parseInt(g, 16)) : []);
  const head = groups(halves[0]);
  const rest = halves.length === 2 ? groups(halves[1]) : [];
  const known = head.length + rest.length + tail.length;
  if (halves.length === 1 ? known !== 8 : known > 7) return null;
  const all = [...head, ...Array(halves.length === 2 ? 8 - known : 0).fill(0), ...rest, ...tail];
  if (all.length !== 8 || all.some((g) => !Number.isInteger(g) || g < 0 || g > 0xffff)) return null;
  const bytes = new Uint8Array(16);
  all.forEach((g, i) => {
    bytes[i * 2] = g >> 8;
    bytes[i * 2 + 1] = g & 0xff;
  });
  return bytes;
}
function prefix(bytes: Uint8Array, hex: string, bits: number) {
  const want = ipv6Bytes(hex)!;
  for (let i = 0; i < bits; i++) {
    const byte = i >> 3,
      mask = 0x80 >> (i & 7);
    if ((bytes[byte] & mask) !== (want[byte] & mask)) return false;
  }
  return true;
}
// IPv6 blocks refused inside global unicast (2000::/3).
const V6_BLOCKED: [string, number][] = [
  ["2001::", 23], // IETF protocol assignments: Teredo, ORCHID, benchmarking …
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4 (carries an IPv4 address; judged as refused)
  ["3fff::", 20], // documentation (RFC 9637)
];

// The IPv4 address inside an IPv4-mapped IPv6 address (::ffff:a.b.c.d, in
// any spelling), else null.
export function mappedIPv4(ip: string): string | null {
  const b = ipv6Bytes(ip);
  if (!b) return null;
  for (let i = 0; i < 10; i++) if (b[i] !== 0) return null;
  if (b[10] !== 0xff || b[11] !== 0xff) return null;
  return `${b[12]}.${b[13]}.${b[14]}.${b[15]}`;
}

// The address to connect to (an IPv4-mapped one as plain IPv4) when it is a
// public unicast address, else null.
export function publicAddress(ip: string): string | null {
  const family = isIP(ip);
  if (family === 4) return v4Blocked(v4(ip)) ? null : ip;
  if (family !== 6) return null;
  const mapped = mappedIPv4(ip);
  if (mapped) return publicAddress(mapped);
  const bytes = ipv6Bytes(ip);
  if (!bytes) return null;
  // Global unicast only: ::, ::1, IPv4-compatible, NAT64 (64:ff9b::/96 and
  // 64:ff9b:1::/48), discard (100::/64), unique local (fc00::/7), link and
  // site local (fe80::/10, fec0::/10) and multicast (ff00::/8) all lie
  // outside 2000::/3.
  if (!prefix(bytes, "2000::", 3)) return null;
  if (V6_BLOCKED.some(([base, bits]) => prefix(bytes, base, bits))) return null;
  return ip.toLowerCase();
}
export const blockedAddress = (ip: string) => publicAddress(ip) === null;

// ---- Host names ----

// A host as the client names it: a DNS name (letters, digits, hyphens,
// labels of at most 63 characters, at most 253 in all, at least one dot) or
// an IP address (IPv6 with or without brackets). Lower case, a trailing dot
// dropped. null: not a host.
export function normalHost(raw: string): string | null {
  let host = raw.trim().toLowerCase();
  if (!host || host.length > 255) return null;
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (isIP(host)) return host.includes("%") ? null : host;
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (host.length > 253 || !host.includes(".")) return null;
  const labels = host.split(".");
  if (!labels.every((l) => /^[a-z0-9_]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return null;
  // The top-level domain is never all digits ("1.2.3.999" is no name).
  if (/^\d+$/.test(labels[labels.length - 1])) return null;
  return host;
}
// Names that only ever lead inside a network, refused before any lookup.
const LOCAL_SUFFIXES = ["localhost", "local", "internal", "intranet", "lan", "home.arpa", "localdomain", "corp", "home"];
export function localName(host: string) {
  if (isIP(host)) return false;
  return LOCAL_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
}

// ---- The administrators' lists ----

// An entry of the deny or allow list: a host name (also matches every
// subdomain: "example.org" covers "imap.example.org"), "*.example.org"
// (only subdomains), an IP address or a CIDR range ("203.0.113.0/24",
// "2001:db8::/32"). Anything else is refused when saving
// (mailRelayHostEntry), and ignored when reading.
export type HostRule = { kind: "name"; name: string; subOnly: boolean } | { kind: "cidr"; family: 4 | 6; bytes: Uint8Array; bits: number };
export function hostRule(raw: string): HostRule | null {
  const text = raw.trim().toLowerCase();
  if (!text) return null;
  const slash = text.indexOf("/");
  if (slash > 0 || isIP(text)) {
    const ip = slash > 0 ? text.slice(0, slash) : text;
    const family = isIP(ip);
    if (!family) return null;
    const max = family === 4 ? 32 : 128;
    const bits = slash > 0 ? Number(text.slice(slash + 1)) : max;
    if (!Number.isInteger(bits) || bits < 0 || bits > max || (slash > 0 && !/^\d{1,3}$/.test(text.slice(slash + 1)))) return null;
    const bytes = family === 4 ? Uint8Array.from(ip.split(".").map(Number)) : ipv6Bytes(ip);
    return bytes ? { kind: "cidr", family: family === 4 ? 4 : 6, bytes, bits } : null;
  }
  const subOnly = text.startsWith("*.");
  const name = normalHost(subOnly ? text.slice(2) : text);
  return name && !isIP(name) ? { kind: "name", name, subOnly } : null;
}
export const mailRelayHostEntry = (raw: string) => hostRule(raw) !== null;

function addressBytes(ip: string): { family: 4 | 6; bytes: Uint8Array } | null {
  const mapped = isIP(ip) === 6 ? mappedIPv4(ip) : null;
  const plain = mapped ?? ip;
  if (isIP(plain) === 4) return { family: 4, bytes: Uint8Array.from(plain.split(".").map(Number)) };
  const bytes = ipv6Bytes(plain);
  return bytes ? { family: 6, bytes } : null;
}
function cidrMatch(rule: Extract<HostRule, { kind: "cidr" }>, ip: string) {
  const a = addressBytes(ip);
  if (!a || a.family !== rule.family) return false;
  for (let i = 0; i < rule.bits; i++) {
    const byte = i >> 3,
      mask = 0x80 >> (i & 7);
    if ((a.bytes[byte] & mask) !== (rule.bytes[byte] & mask)) return false;
  }
  return true;
}
// Whether a rule names the host (by its name) or one of its addresses.
export function ruleMatches(rule: HostRule, host: string, addresses: readonly string[]) {
  if (rule.kind === "name") return rule.subOnly ? host.endsWith(`.${rule.name}`) : host === rule.name || host.endsWith(`.${rule.name}`);
  return (isIP(host) ? [host, ...addresses] : addresses).some((ip) => cidrMatch(rule, ip));
}
export const rulesOf = (entries: readonly string[]) => entries.map(hostRule).filter((r): r is HostRule => r !== null);

// The decision for a host and its resolved addresses. Codes are the relay's
// error codes (docs/specs/mail.md): "host_denied" for the lists,
// "address_blocked" for an address inside a network. Every address must be
// public, not only the first: a name that also points inside is refused.
export type RelayVerdict = { ok: true; addresses: string[] } | { ok: false; code: "host_denied" | "address_blocked" };
export function judgeHost(
  host: string,
  addresses: readonly string[],
  lists: { deny: readonly HostRule[]; allow: readonly HostRule[] },
  options: { allowLoopback?: boolean } = {},
): RelayVerdict {
  if (lists.deny.some((r) => ruleMatches(r, host, addresses))) return { ok: false, code: "host_denied" };
  if (lists.allow.length && !lists.allow.some((r) => ruleMatches(r, host, addresses))) return { ok: false, code: "host_denied" };
  if (!addresses.length) return { ok: false, code: "address_blocked" };
  // Allowed by its addresses only: the relay connects to those an allowed range covers, not to the host's others.
  const byName = lists.allow.some((r) => r.kind === "name" && ruleMatches(r, host, addresses));
  const covered = (ip: string) => !lists.allow.length || byName || lists.allow.some((r) => ruleMatches(r, ip, []));
  const usable: string[] = [];
  for (const ip of addresses) {
    const pub = publicAddress(ip);
    const kept = pub ?? (options.allowLoopback && (ip === "127.0.0.1" || ip === "::1") ? ip : null);
    if (!kept) return { ok: false, code: "address_blocked" };
    if (covered(ip)) usable.push(kept);
  }
  if (!usable.length) return { ok: false, code: "host_denied" };
  return { ok: true, addresses: [...new Set(usable)] };
}
