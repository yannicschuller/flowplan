// Addresses in the mail editor (docs/specs/mail.md, part 3): the fields To,
// Cc and Bcc as typed ("Anna <anna@x.de>, bob@y.de"), the suggestions while
// typing – people of the workspace and addresses written to before (kept in
// the encrypted vault, modules/mail/mail-app/accounts.ts) – and remembering them
// after sending. Pure, for tests/mail-app.test.ts.
import type { RecentAddress } from "./accounts";
import { MAX_RECENTS } from "./accounts";

export type Address = { name: string; address: string };
export type Suggestion = Address & { source: "member" | "recent" | "contact" };

const EMAIL = /^[^\s@<>()",;]{1,64}@[^\s@<>()",;.]+(\.[^\s@<>()",;.]+)+$/;
export const isEmailAddress = (value: string) => EMAIL.test(value.trim());

// "Anna Beispiel <anna@x.de>", "anna@x.de", "\"Beispiel, Anna\" <anna@x.de>".
export function parseAddress(raw: string): Address | null {
  const text = raw.trim();
  if (!text) return null;
  const angle = /^(.*)<([^<>]+)>$/.exec(text);
  if (angle) {
    const address = angle[2].trim();
    if (!isEmailAddress(address)) return null;
    return { name: angle[1].trim().replace(/^"(.*)"$/, "$1").trim(), address };
  }
  return isEmailAddress(text) ? { name: "", address: text } : null;
}

// A field of several addresses: split at commas and semicolons outside
// quotes and angle brackets. What does not parse comes back in `invalid`.
export type AddressList = { addresses: Address[]; invalid: string[] };

export function parseAddressList(raw: string): AddressList {
  const parts: string[] = [];
  let current = "",
    quoted = false,
    angle = false;
  for (const char of raw) {
    if (char === '"') quoted = !quoted;
    else if (char === "<" && !quoted) angle = true;
    else if (char === ">" && !quoted) angle = false;
    if ((char === "," || char === ";" || char === "\n") && !quoted && !angle) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  const addresses: Address[] = [],
    invalid: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    if (!part.trim()) continue;
    const parsed = parseAddress(part);
    if (!parsed) invalid.push(part.trim());
    else if (!seen.has(parsed.address.toLowerCase())) {
      seen.add(parsed.address.toLowerCase());
      addresses.push(parsed);
    }
  }
  return { addresses, invalid };
}

export function formatAddressForField({ name, address }: Address): string {
  if (!name) return address;
  return /[,;"<>@]/.test(name) ? `"${name.replace(/"/g, "")}" <${address}>` : `${name} <${address}>`;
}

// The word being typed in an address field: after the last separator.
export function currentToken(field: string): string {
  const match = /[^,;]*$/.exec(field);
  return (match ? match[0] : "").trim();
}

// Replaces the word being typed with a chosen address and a separator.
export function completeToken(field: string, chosen: Address): string {
  const index = Math.max(field.lastIndexOf(","), field.lastIndexOf(";"));
  const before = index >= 0 ? `${field.slice(0, index + 1)} ` : "";
  return `${before}${formatAddressForField(chosen)}, `;
}

const fold = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Suggestions for `query`: names or addresses that start with it (a word
// of the name), recent ones first by how often and how lately, then the
// workspace's people and the contacts database's records (both after the
// recent ones). Addresses already in the field are left out.
export function suggestAddresses(
  query: string,
  options: { members: Address[]; recents: RecentAddress[]; contacts?: Address[]; exclude?: string[]; limit?: number; now?: number },
): Suggestion[] {
  const q = fold(query.trim());
  if (!q) return [];
  const exclude = new Set((options.exclude ?? []).map((a) => a.toLowerCase()));
  const matches = (a: Address) => {
    const address = fold(a.address);
    if (address.startsWith(q) || address.split("@")[0].split(/[._-]/).some((w) => w.startsWith(q))) return true;
    return fold(a.name)
      .split(/\s+/)
      .some((word) => word.startsWith(q)) || fold(a.name).startsWith(q);
  };
  const now = options.now ?? Date.now();
  const scored: (Suggestion & { score: number })[] = [];
  const seen = new Set<string>();
  for (const recent of options.recents) {
    const key = recent.address.toLowerCase();
    if (exclude.has(key) || seen.has(key) || !matches(recent)) continue;
    seen.add(key);
    const ageDays = Math.max(0, (now - recent.at) / 86_400_000);
    scored.push({ name: recent.name, address: recent.address, source: "recent", score: 1000 + recent.count * 10 - Math.min(ageDays, 365) });
  }
  for (const member of options.members) {
    const key = member.address.toLowerCase();
    if (!member.address || exclude.has(key) || seen.has(key) || !matches(member)) continue;
    seen.add(key);
    scored.push({ ...member, source: "member", score: 500 });
  }
  for (const contact of options.contacts ?? []) {
    const key = contact.address.toLowerCase();
    if (!contact.address || exclude.has(key) || seen.has(key) || !matches(contact)) continue;
    seen.add(key);
    scored.push({ name: contact.name, address: contact.address, source: "contact", score: 400 });
  }
  scored.sort((a, b) => b.score - a.score || a.address.localeCompare(b.address));
  return scored.slice(0, options.limit ?? 8).map(({ score: _score, ...rest }) => rest);
}

// After sending: the recipients counted, newest on top, the list capped.
export function rememberRecipients(recents: RecentAddress[], sent: Address[], now = Date.now()): RecentAddress[] {
  const byAddress = new Map(recents.map((r) => [r.address.toLowerCase(), { ...r }]));
  for (const a of sent) {
    const key = a.address.toLowerCase();
    const known = byAddress.get(key);
    if (known) {
      known.count += 1;
      known.at = now;
      if (a.name) known.name = a.name;
    } else byAddress.set(key, { address: key, name: a.name, at: now, count: 1 });
  }
  return [...byAddress.values()].sort((a, b) => b.at - a.at).slice(0, MAX_RECENTS);
}
