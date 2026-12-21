// The mails with a person or company on its record (CRM, #1439): the
// record's e-mail addresses are the values of its e-mail properties. The
// browser searches the person's unlocked mailboxes for them
// (components/mail/runtime.ts contactMails); nothing of that reaches the
// server. Only a mail attached on purpose is stored with the record, as
// what a mail card shows (lib/mail-card.ts, lib/record-entries.ts).
// Pure; shared by the record view and the server.
import type { Field } from "./types";

export const RECORD_ADDRESSES_MAX = 10;
const ADDRESS = /^[^\s@<>(),;:"[\]]{1,64}@[^\s@<>(),;:"[\]]{1,255}\.[^\s@<>(),;:"[\]]{1,63}$/;

// One cell's addresses: "a@x.de", "a@x.de, b@y.de", "Anna <a@x.de>".
export function addressesOf(value: unknown): string[] {
  const texts = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const text of texts) {
    if (typeof text !== "string") continue;
    for (const part of text.split(/[,;\n]+/)) {
      const angle = /<([^<>]+)>/.exec(part);
      const address = (angle ? angle[1] : part).trim().replace(/^mailto:/i, "").toLowerCase();
      if (ADDRESS.test(address)) out.push(address);
    }
  }
  return out;
}

// The record's addresses, in the order of its e-mail properties, each once.
export function recordAddresses(fields: readonly Pick<Field, "id" | "type">[], cells: Record<string, unknown>): string[] {
  const out = new Set<string>();
  for (const f of fields) {
    if (f.type !== "email") continue;
    for (const address of addressesOf(cells[f.id])) {
      out.add(address);
      if (out.size >= RECORD_ADDRESSES_MAX) return [...out];
    }
  }
  return [...out];
}

// Whether a mail is with one of the addresses (from, to or cc).
export function mailWith(envelope: { from?: { address: string }[]; to?: { address: string }[]; cc?: { address: string }[] }, addresses: readonly string[]): boolean {
  const wanted = new Set(addresses.map((a) => a.toLowerCase()));
  return [...(envelope.from ?? []), ...(envelope.to ?? []), ...(envelope.cc ?? [])].some((a) => wanted.has(a.address.toLowerCase()));
}

// Which way a mail went, seen from the record: from it (received) or to it (sent).
export function mailDirection(envelope: { from?: { address: string }[] }, addresses: readonly string[]): "in" | "out" {
  const wanted = new Set(addresses.map((a) => a.toLowerCase()));
  return (envelope.from ?? []).some((a) => wanted.has(a.address.toLowerCase())) ? "in" : "out";
}
