// What was changed in messages since mail was unlocked: flags set here or
// announced by the server, mails moved or deleted here. The folders' lists
// change in place (components/mail/runtime.ts). Envelopes kept beside them –
// the hits of a search, the open mail when no list has it – are as old as
// the moment they were asked for, and what came after it is laid over them;
// a change the server refused is taken back and shows no more. Pure, for
// tests/mail-envelope-changes.test.ts.
import type { ListedEnvelope } from "./inbox";

// `change`: the envelope after it, null when the message left its folder.
export type EnvelopeChange = { account: string; folder: string; uids: ReadonlySet<number>; change: (e: ListedEnvelope) => ListedEnvelope | null };
// `seq`: the number of the newest change, which a copy taken now is as old as.
export type EnvelopeLog = { seq: number; entries: readonly (EnvelopeChange & { seq: number })[] };

export const NO_CHANGES: EnvelopeLog = { seq: 0, entries: [] };

// A server can announce the flags of thousands of messages at once.
const KEPT = 1000;

export function logChange(log: EnvelopeLog, change: EnvelopeChange): EnvelopeLog {
  const seq = log.seq + 1;
  return { seq, entries: [...log.entries, { ...change, seq }].slice(-KEPT) };
}

export const takeBack = (log: EnvelopeLog, seq: number): EnvelopeLog => ({ ...log, entries: log.entries.filter((c) => c.seq !== seq) });

// Envelopes read when the log stood at `since`, as they are now (the same
// array when nothing concerns them).
export function withChanges(envelopes: ListedEnvelope[], log: EnvelopeLog, since: number): ListedEnvelope[] {
  let out = envelopes;
  for (const c of log.entries) {
    if (c.seq <= since || !out.some((e) => concerns(c, e))) continue;
    out = out.flatMap((e) => (concerns(c, e) ? (c.change(e) ?? []) : [e]));
  }
  return out;
}
const concerns = (c: EnvelopeChange, e: ListedEnvelope) => c.uids.has(e.uid) && c.folder === e.folder && c.account === e.account;
