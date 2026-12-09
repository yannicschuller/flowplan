// "Eigene Domain einrichten" (components/domain-wizard.tsx): the pure parts
// of the wizard over a publication's custom domain (lib/custom-domains.ts) –
// the host name checked as the server will check it, the DNS records to set
// (the TXT record that proves control, a CNAME or A/AAAA record that points
// the name at this instance), the name as most registrars want it (without
// the zone), and what a failed check means. Nothing here looks anything up;
// the wizard adds, checks and removes the domain through the same commands
// as the share dialog.

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const RESERVED = ["localhost", "local", "internal", "test", "invalid", "example"];

// The host name as typed (with or without https:// and a path), lower case,
// or why not: the same rules as lib/custom-domains.ts normalizeHost.
export function domainInput(raw: string, appHost: string): { host: string } | { problem: "empty" | "invalid" | "own" } {
  let text = raw.trim().toLowerCase();
  if (!text) return { problem: "empty" };
  if (text.includes("://")) {
    try {
      text = new URL(text).hostname;
    } catch {
      return { problem: "invalid" };
    }
  } else text = text.replace(/[/?#].*$/, "");
  text = text.replace(/\.$/, "");
  const labels = text.split(".");
  if (
    text.length > 253 ||
    labels.length < 2 ||
    !labels.every((label) => LABEL.test(label)) ||
    /^\d+$/.test(labels[labels.length - 1]) ||
    RESERVED.includes(labels[labels.length - 1])
  )
    return { problem: "invalid" };
  if (text === appHost.toLowerCase()) return { problem: "own" };
  return { host: text };
}

// Public suffixes with two labels that registrars sell names under; enough
// to tell the zone of the common cases (docs.example.co.uk → example.co.uk).
const TWO_LABEL_SUFFIXES = new Set([
  "co.uk", "org.uk", "me.uk", "ac.uk", "gov.uk", "co.at", "or.at", "com.au", "net.au", "org.au", "co.nz", "org.nz",
  "com.br", "com.cn", "net.cn", "org.cn", "co.jp", "ne.jp", "or.jp", "com.pl", "net.pl", "org.pl", "com.pt", "co.za",
  "com.tr", "com.mx", "co.in", "com.sg", "com.hk",
]);
// The zone (the registered domain) and the host's part in front of it:
// "docs.example.org" → zone "example.org", relative "docs"; an apex has
// relative "".
export function zoneOf(host: string) {
  const labels = host.split(".");
  const suffix = labels.slice(-2).join(".");
  const size = TWO_LABEL_SUFFIXES.has(suffix) && labels.length > 2 ? 3 : 2;
  return { zone: labels.slice(-size).join("."), relative: labels.slice(0, -size).join(".") };
}

export type DnsRecord = {
  // What the record is for: the proof, or the address.
  purpose: "verify" | "point";
  type: "TXT" | "CNAME" | "A/AAAA";
  // The full name, and as most registrars want it (without the zone; "@"
  // for the apex).
  name: string;
  short: string;
  value: string;
};
// The records a domain needs: the TXT record (the only proof the server
// accepts), and a CNAME to the instance – for an apex, which cannot carry a
// CNAME, A/AAAA records with the instance's addresses (or ALIAS/ANAME where
// the registrar offers it).
export function dnsRecords(host: string, appHost: string, record: { name: string; value: string }): DnsRecord[] {
  const { relative } = zoneOf(host);
  const prefix = record.name.endsWith(`.${host}`) ? record.name.slice(0, -host.length - 1) : "";
  const verifyShort = prefix ? (relative ? `${prefix}.${relative}` : prefix) : record.name;
  return [
    { purpose: "verify", type: "TXT", name: record.name, short: verifyShort, value: record.value },
    relative
      ? { purpose: "point", type: "CNAME", name: host, short: relative, value: `${appHost}.` }
      : { purpose: "point", type: "A/AAAA", name: host, short: "@", value: appHost },
  ];
}

// The registrars the wizard has a line for (the text is in the component).
export const REGISTRARS = ["cloudflare", "hetzner", "ionos", "strato", "inwx", "namecheap", "godaddy"] as const;
export type Registrar = (typeof REGISTRARS)[number];

// What a failed check means (lib/custom-domains.ts verifyDomain's
// last_error: "Kein passender TXT-Eintrag gefunden." or "DNS: …").
export type DomainProblem = "missing" | "dns" | "none";
export function domainProblem(lastError: string | null | undefined): DomainProblem {
  if (!lastError) return "none";
  return /^DNS:/i.test(lastError) ? "dns" : "missing";
}

// Where the domain stands, for the status line of the check step.
export type DomainStage = "none" | "pending" | "failed" | "verified";
export function domainStage(domain: { verified: boolean; checkedAt: number | null; lastError: string | null } | null): DomainStage {
  if (!domain) return "none";
  if (domain.verified) return "verified";
  return domain.checkedAt && domain.lastError ? "failed" : "pending";
}
