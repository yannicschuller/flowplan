// Organising mail in the browser (docs/specs/mail.md "Organising"): filter
// rules on new mail and on demand, sending later, snoozing, reminders when
// no answer came, and search across all folders. Loaded with the mail
// screen (modules/mail/ui/mail-view.tsx), working while the vault is
// unlocked in an open tab: the rules, the due times and the mails stay in
// the encrypted vault and on the person's mail server – the Flowplan server
// never sees them and does nothing on its own. A mail planned for 8:00
// goes when a device with Flowplan open and Mail unlocked reaches 8:00;
// opened later, the overdue ones are asked about first.
import { z } from "zod";
import { buildMessage, formatDate } from "@/modules/mail/mime";
import { pageOf, toCachedEnvelope, uidSet, type ListedEnvelope } from "@/modules/mail/mail-app/inbox";
import { INBOX, UNIFIED } from "@/modules/shared/mail-app-route";
import { PAGE_LOCALE, tr } from "@/modules/i18n/locale-tag";
import {
  MAX_SCHEDULED,
  MAX_SNOOZED,
  answers,
  claimSend,
  combineHits,
  conditionSearch,
  dueFollowUps,
  dueSends,
  dueSnoozed,
  holdsClaim,
  messageIdOf,
  newEntryId,
  planRules,
  rulesFor,
  SNOOZE_FOLDER_NAMES,
  withDate,
  type FilterRule,
  type FollowUp,
  type OrganiseState,
  type ScheduledSend,
  type SnoozedMail,
} from "@/modules/mail/mail-app/organise";
import type { CachedEnvelope } from "@/modules/mail/cache";
import { warnFailure, type MailRuntime, type SendJob } from "./runtime";

// The vault keeps only so many entries (modules/mail/mail-app/organise.ts):
// one more would be dropped without a word, so it is refused.
export function requireRoom<T>(entries: readonly T[], max: number) {
  if (entries.length >= max) throw new Error(tr(`Es können höchstens ${max} Mails warten. Sende oder entferne zuerst andere.`, `At most ${max} mails can wait. Send or remove others first.`));
}

const TICK_MS = 30_000;
const DAY = 86_400_000;

export type OrganiseNotice = { kind: "followUp" | "sendFailed" | "sentLater" | "snoozeBack"; text: string; account?: string; messageId?: string };
const ruleMarker = z.object({ v: z.number(), u: z.number() });
type OrganiseView = { overdue: ScheduledSend[] };

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;
function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export class Organiser {
  // This tab, for claiming a send (never stored beyond the claim).
  readonly tab = newEntryId();
  private seenSince = 0;
  // The last tick: a long gap means the device slept (then due sends ask too).
  private lastTick = 0;
  private asked = new Set<string>();
  private busy = false;
  // Scheduled mails on their way from this tab: the claim in the vault tells
  // tabs apart, not the timer from "Jetzt senden".
  private sending = new Set<string>();
  private wasUnlocked = false;
  private view: OrganiseView = { overdue: [] };
  private listeners = new Set<() => void>();
  onNotice: ((notice: OrganiseNotice) => void) | null = null;

  constructor(readonly runtime: MailRuntime) {
    runtime.arrivals.add((accountId, envelopes) => {
      this.onArrival(accountId, envelopes).catch(warnFailure("Mail: rules not run on new mail"));
    });
    runtime.sentListeners.add((job, messageId) => {
      this.onSent(job, messageId).catch(warnFailure("Mail: reminder not saved"));
    });
    runtime.subscribe(() => this.phaseChanged());
    const tick = () => {
      this.tick().catch(warnFailure("Mail: due work failed"));
    };
    setInterval(tick, TICK_MS);
    this.phaseChanged();
  }

  // ---- The store (the overdue prompt) ----
  getView = () => this.view;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private setView(patch: Partial<OrganiseView>) {
    this.view = { ...this.view, ...patch };
    for (const listener of this.listeners) listener();
  }
  private get state(): OrganiseState {
    return this.runtime.vaultContents().organise;
  }
  private change(edit: (state: OrganiseState) => OrganiseState) {
    return this.runtime.update((c) => ({ ...c, organise: edit(c.organise) }));
  }
  private notice(notice: OrganiseNotice) {
    this.onNotice?.(notice);
  }

  private phaseChanged() {
    const unlocked = this.runtime.unlocked;
    if (unlocked && !this.wasUnlocked) {
      this.wasUnlocked = true;
      this.seenSince = Date.now();
      this.asked.clear();
      // Once the folders are listed: catch up on rules, then the due work.
      setTimeout(() => {
        this.catchUpRules().catch(warnFailure("Mail: rules not caught up"));
        this.tick().catch(warnFailure("Mail: due work failed"));
      }, 1500);
    } else if (!unlocked && this.wasUnlocked) {
      this.wasUnlocked = false;
      this.setView({ overdue: [] });
    }
  }

  // ---- Due work ----

  async tick() {
    if (!this.runtime.unlocked || this.busy) return;
    this.busy = true;
    try {
      const now = Date.now();
      if (this.lastTick && now - this.lastTick > 3 * TICK_MS) this.seenSince = now;
      this.lastTick = now;
      const { send, ask } = dueSends(this.state.scheduled, now, this.tab, this.seenSince);
      for (const entry of send) await this.sendScheduled(entry).catch(warnFailure("Mail: scheduled mail not sent"));
      const fresh = ask.filter((s) => !this.asked.has(s.id));
      if (fresh.length || this.view.overdue.some((s) => !this.state.scheduled.some((x) => x.id === s.id)))
        this.setView({ overdue: this.state.scheduled.filter((s) => ask.some((a) => a.id === s.id) && !this.asked.has(s.id)) });
      for (const entry of dueSnoozed(this.state.snoozed, now)) await this.wake(entry).catch(warnFailure("Mail: snoozed mail not brought back"));
      for (const entry of dueFollowUps(this.state.followUps, now)) await this.checkFollowUp(entry).catch(warnFailure("Mail: reminder not checked"));
    } finally {
      this.busy = false;
    }
  }

  // The overdue prompt: send them now, or leave them in "Geplant".
  async answerOverdue(send: boolean) {
    const overdue = this.view.overdue;
    for (const s of overdue) this.asked.add(s.id);
    this.setView({ overdue: [] });
    if (send) for (const s of overdue) await this.sendScheduled(s).catch(warnFailure("Mail: scheduled mail not sent"));
  }

  // ---- Sending later ----

  // The mail waits as a draft in the account's Drafts folder (so nothing of
  // it is in the vault but its place, recipients and time); the draft the
  // editor saved while writing goes.
  async schedule(job: SendJob, due: number) {
    const runtime = this.runtime;
    const account = runtime.account(job.accountId);
    if (!account) throw new Error("no-account");
    const drafts = runtime.folderOf(account.id, "drafts");
    if (!drafts) throw new Error(tr("Dieses Konto hat keinen Entwürfe-Ordner, in dem die Mail warten kann.", "This account has no Drafts folder for the mail to wait in."));
    requireRoom(this.state.scheduled, MAX_SCHEDULED);
    const built = buildMessage({ ...job.message, date: new Date(due) });
    if (!built.envelope.to.length) throw new Error(tr("Bitte mindestens einen Empfänger angeben.", "Please add at least one recipient."));
    const appended = await runtime.imapTask(account.id, null, (client) => client.append(drafts.path, built.raw, { flags: ["\\Draft", "\\Seen"] }));
    const people = [...(job.message.to ?? []), ...(job.message.cc ?? []), ...(job.message.bcc ?? [])].map((a) => a.name || a.address);
    const entry: ScheduledSend = {
      id: newEntryId(),
      accountId: account.id,
      due,
      folder: drafts.path,
      uid: appended?.uid ?? null,
      messageId: built.messageId,
      from: built.envelope.from,
      to: built.envelope.to,
      subject: job.message.subject.slice(0, 300),
      recipients: people.join(", ").slice(0, 500),
      answered: job.answered,
      remindDays: job.remindDays ?? 0,
      claim: null,
      error: "",
    };
    await this.change((s) => {
      requireRoom(s.scheduled, MAX_SCHEDULED);
      return { ...s, scheduled: [...s.scheduled, entry] };
    });
    if (job.draft) await runtime.discardDraft(account.id, job.draft).catch(warnFailure("Mail: draft not discarded"));
    runtime.reloadList(account.id, drafts.path);
    return entry;
  }

  // "Nicht senden": the plan goes, the mail stays in Drafts.
  async unschedule(id: string) {
    await this.change((s) => ({ ...s, scheduled: s.scheduled.filter((x) => x.id !== id) }));
  }

  async sendNow(id: string) {
    const entry = this.state.scheduled.find((s) => s.id === id);
    if (entry) await this.sendScheduled({ ...entry, error: "" }, true);
  }

  private async sendScheduled(entry: ScheduledSend, throwing = false) {
    if (this.sending.has(entry.id)) return;
    this.sending.add(entry.id);
    try {
      await this.sendClaimed(entry, throwing);
    } finally {
      this.sending.delete(entry.id);
    }
  }
  private async sendClaimed(entry: ScheduledSend, throwing: boolean) {
    const runtime = this.runtime;
    const now = Date.now();
    // Claimed in the vault first: two open tabs never both send it.
    await this.change((s) => claimSend(s, entry.id, this.tab, now));
    if (!holdsClaim(this.state, entry.id, this.tab)) return;
    try {
      const found = await runtime.imapTask(entry.accountId, entry.folder, async (client) => {
        let uid = entry.uid;
        let raw = uid ? await client.fetchBody(uid) : null;
        if (!raw || messageIdOf(raw) !== entry.messageId.toLowerCase()) {
          const uids = await client.search({ header: { name: "Message-ID", value: entry.messageId } });
          uid = uids.length ? uids[uids.length - 1] : null;
          raw = uid ? await client.fetchBody(uid) : null;
        }
        return raw && uid ? { raw, uid } : null;
      });
      if (!found) throw new Error(tr("Die Mail ist nicht mehr im Entwürfe-Ordner.", "The mail is no longer in the Drafts folder."));
      await runtime.deliverRaw(entry.accountId, withDate(found.raw, formatDate(new Date())), { from: entry.from, to: entry.to }, entry.answered);
      await this.change((s) => ({ ...s, scheduled: s.scheduled.filter((x) => x.id !== entry.id) }));
      await runtime
        .imapTask(entry.accountId, entry.folder, async (client) => {
          await client.store(String(found.uid), "+", ["\\Deleted"], { silent: true });
          await client.expunge(String(found.uid));
        })
        .catch(warnFailure("Mail: sent draft not removed"));
      runtime.reloadList(entry.accountId, entry.folder);
      if (entry.remindDays > 0) await this.addFollowUp(entry.accountId, entry.messageId, entry.subject, entry.recipients, entry.remindDays);
      this.notice({ kind: "sentLater", text: tr(`Gesendet: ${entry.subject || "(ohne Betreff)"}`, `Sent: ${entry.subject || "(no subject)"}`) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.change((s) => ({ ...s, scheduled: s.scheduled.map((x) => (x.id === entry.id ? { ...x, claim: null, error: message.slice(0, 300) || "error" } : x)) })).catch(warnFailure("Mail: scheduled mail not marked as failed"));
      this.notice({ kind: "sendFailed", text: tr(`Geplante Mail nicht gesendet: ${entry.subject || "(ohne Betreff)"}`, `Scheduled mail not sent: ${entry.subject || "(no subject)"}`) });
      if (throwing) throw error;
    }
  }

  // An account's folders, listed first when this unlock has not yet.
  private async folders(accountId: string) {
    return this.runtime.getSnapshot().folders[accountId] ?? (await this.runtime.refreshFolders(accountId));
  }

  // ---- Snoozing ----

  // The account's "Zurückgestellt" folder, made when there is none.
  private async snoozeFolder(accountId: string): Promise<string> {
    const find = () => (this.runtime.getSnapshot().folders[accountId] ?? []).find((f) => f.selectable && SNOOZE_FOLDER_NAMES.some((name) => name === f.name));
    const known = find() ?? (await this.runtime.refreshFolders(accountId).then(find));
    if (known) return known.path;
    // One of the two names it is found by again (not translated further).
    await this.runtime.createFolder(accountId, PAGE_LOCALE === "de" ? SNOOZE_FOLDER_NAMES[0] : SNOOZE_FOLDER_NAMES[1]);
    const made = find();
    if (!made) throw new Error(tr("Der Ordner „Zurückgestellt“ lässt sich nicht anlegen.", "The “Snoozed” folder can't be created."));
    return made.path;
  }

  // Moves the mails (one conversation's, in one folder) away until `due`.
  async snooze(messages: ListedEnvelope[], due: number) {
    const first = messages[0];
    if (!first) return;
    const runtime = this.runtime;
    const accountId = first.account,
      from = first.folder;
    const own = messages.filter((m) => m.account === accountId && m.folder === from);
    const ids = own.map((m) => m.messageId?.trim()).filter((x): x is string => !!x);
    if (ids.length !== own.length) throw new Error(tr("Eine Mail ohne Message-ID lässt sich nicht zurückstellen.", "A mail without a Message-ID can't be snoozed."));
    const folder = await this.snoozeFolder(accountId);
    if (folder === from) throw new Error(tr("Diese Mail ist schon zurückgestellt.", "This mail is snoozed already."));
    const entry: SnoozedMail = { id: newEntryId(), accountId, folder, back: from, messageIds: ids, due, subject: (first.subject || "").slice(0, 300) };
    await this.change((s) => {
      requireRoom(s.snoozed, MAX_SNOOZED);
      return { ...s, snoozed: [...s.snoozed, entry] };
    });
    try {
      await runtime.move(accountId, from, own.map((m) => m.uid), folder);
    } catch (error) {
      await this.change((s) => ({ ...s, snoozed: s.snoozed.filter((x) => x.id !== entry.id) })).catch(warnFailure("Mail: snoozed mail not taken back"));
      throw error;
    }
  }

  // Back where they came from, unread, when due (or "Jetzt zurückholen").
  async wake(entry: SnoozedMail) {
    const runtime = this.runtime;
    const exists = runtime.account(entry.accountId) ? (await this.folders(entry.accountId)).some((f) => f.path === entry.folder) : false;
    if (exists)
      await runtime.imapTask(entry.accountId, entry.folder, async (client) => {
        const uids: number[] = [];
        for (const id of entry.messageIds) uids.push(...(await client.search({ header: { name: "Message-ID", value: id } })));
        if (!uids.length) return;
        await client.store(uidSet(uids), "-", ["\\Seen"], { silent: true });
        await client.move(uidSet(uids), entry.back);
      });
    await this.change((s) => ({ ...s, snoozed: s.snoozed.filter((x) => x.id !== entry.id) }));
    runtime.reloadList(entry.accountId, entry.back);
    runtime.reloadList(entry.accountId, entry.folder);
    this.notice({ kind: "snoozeBack", text: tr(`Wieder da: ${entry.subject || "(ohne Betreff)"}`, `Back: ${entry.subject || "(no subject)"}`) });
  }

  // ---- Reminders when no answer came ----

  private async addFollowUp(accountId: string, messageId: string, subject: string, recipients: string, days: number) {
    const now = Date.now();
    const entry: FollowUp = { id: newEntryId(), accountId, messageId, subject: subject.slice(0, 300), recipients: recipients.slice(0, 500), sentAt: now, due: now + days * DAY, fired: false };
    await this.change((s) => ({ ...s, followUps: [...s.followUps, entry] }));
  }

  private async onSent(job: SendJob, messageId: string) {
    if (!job.remindDays) return;
    const people = [...(job.message.to ?? []), ...(job.message.cc ?? [])].map((a) => a.name || a.address).join(", ");
    await this.addFollowUp(job.accountId, messageId, job.message.subject, people, job.remindDays);
  }

  // Due: an answer anywhere in the inbox or the archive ends it quietly;
  // none, and it shows (in "Geplant", as a notice).
  private async checkFollowUp(entry: FollowUp) {
    const runtime = this.runtime;
    if (!runtime.account(entry.accountId)) return this.dismissFollowUp(entry.id);
    const folders = [INBOX, runtime.folderOf(entry.accountId, "archive")?.path, runtime.folderOf(entry.accountId, "all")?.path].filter((f): f is string => !!f);
    let answered = false;
    for (const folder of new Set(folders)) {
      if (answered) break;
      answered = await runtime.imapTask(entry.accountId, folder, async (client) => {
        for (const name of ["In-Reply-To", "References"]) if ((await client.search({ header: { name, value: entry.messageId } })).length) return true;
        return false;
      });
    }
    if (!answered) {
      // The cache may know a reply that the server search missed (headers folded oddly).
      const cache = await runtime.cacheOf(entry.accountId);
      answered = (await cache.getEnvelopes(INBOX)).some((e) => answers(entry.messageId, { inReplyTo: e.inReplyTo, references: e.references }));
    }
    if (answered) return this.dismissFollowUp(entry.id);
    await this.change((s) => ({ ...s, followUps: s.followUps.map((f) => (f.id === entry.id ? { ...f, fired: true } : f)) }));
    this.notice({ kind: "followUp", text: tr(`Keine Antwort auf „${entry.subject || "(ohne Betreff)"}“`, `No answer to “${entry.subject || "(no subject)"}”`), account: entry.accountId, messageId: entry.messageId });
  }

  async dismissFollowUp(id: string) {
    await this.change((s) => ({ ...s, followUps: s.followUps.filter((f) => f.id !== id) }));
  }

  // ---- Filter rules ----

  private markerKey(accountId: string) {
    return `flowplan-mail-rules:${this.runtime.userId}:${accountId}`;
  }
  // Up to which UID of the inbox the rules ran on this device (only
  // numbers; another device may run them again, which changes nothing).
  private marker(accountId: string): { v: number; u: number } | null {
    try {
      return ruleMarker.safeParse(JSON.parse(storage()?.getItem(this.markerKey(accountId)) ?? "null")).data ?? null;
    } catch {
      return null;
    }
  }
  private setMarker(accountId: string, v: number, u: number) {
    try {
      storage()?.setItem(this.markerKey(accountId), JSON.stringify({ v, u }));
    } catch {}
  }

  // After unlocking: the mail that came while no device had Mail open.
  private async catchUpRules() {
    for (const account of this.runtime.getSnapshot().accounts) {
      if (!rulesFor(this.state.rules, account.id).length) continue;
      const status = await this.runtime.imapTask(account.id, INBOX, async (client) => client.selected);
      if (!status?.uidValidity || !status.uidNext) continue;
      const known = this.marker(account.id);
      // The first time: from now on (older mail with "Auf vorhandene Mails anwenden").
      if (known && known.v === status.uidValidity && known.u < status.uidNext - 1) await this.runRules(account.id, `${known.u + 1}:*`);
      this.setMarker(account.id, status.uidValidity, status.uidNext - 1);
    }
  }

  private async onArrival(accountId: string, envelopes: CachedEnvelope[]) {
    if (!rulesFor(this.state.rules, accountId).length) return;
    const uids = envelopes.map((e) => e.uid);
    await this.runRules(accountId, uidSet(uids));
    const status = await this.runtime.imapTask(accountId, INBOX, async (client) => client.selected);
    if (status?.uidValidity) this.setMarker(accountId, status.uidValidity, Math.max(...uids));
  }

  // "Auf vorhandene Mails anwenden": one rule on the whole inbox.
  applyToExisting(rule: FilterRule, accountId: string) {
    return this.runRules(accountId, null, [{ ...rule, enabled: true }]);
  }

  // The rules (or `only`) on the inbox's messages in `range` (a UID set,
  // null: all). Returns how many messages a rule acted on.
  async runRules(accountId: string, range: string | null, only?: FilterRule[]): Promise<number> {
    const rules = only ?? rulesFor(this.state.rules, accountId);
    if (!rules.length) return 0;
    const runtime = this.runtime;
    const folders = await this.folders(accountId);
    const plan = await runtime.imapTask(accountId, INBOX, async (client) => {
      const matches: { rule: FilterRule; uids: number[] }[] = [];
      for (const rule of rules) {
        const hits: number[][] = [];
        for (const condition of rule.conditions) hits.push(await client.search({ ...(!!range && { uid: range }), ...conditionSearch(condition) }));
        const uids = combineHits(rule.match, hits);
        if (uids.length) matches.push({ rule: rule.actions.move && !folders.some((f) => f.path === rule.actions.move) ? { ...rule, actions: { ...rule.actions, move: null } } : rule, uids });
      }
      const plan = planRules(matches);
      if (plan.seen.length) await client.store(uidSet(plan.seen), "+", ["\\Seen"], { silent: true });
      if (plan.flagged.length) await client.store(uidSet(plan.flagged), "+", ["\\Flagged"], { silent: true });
      for (const [label, uids] of plan.labels) await client.store(uidSet(uids), "+", [label], { silent: true }).catch(warnFailure("Mail: label not set"));
      for (const [target, uids] of plan.moves) await client.move(uidSet(uids), target);
      return plan;
    });
    const touched = new Set([...plan.seen, ...plan.flagged, ...[...plan.labels.values()].flat(), ...[...plan.moves.values()].flat()]);
    if (touched.size) {
      runtime.reloadList(accountId, INBOX);
      for (const target of plan.moves.keys()) runtime.reloadList(accountId, target);
    }
    return touched.size;
  }

  // ---- Search in every folder ----

  // The cache's matches in every folder at once (onUpdate), then the server's
  // SEARCH in each folder (Gmail's "All Mail" left out: it repeats them),
  // the newest 50 per folder; envelopes the cache lacks are fetched.
  async searchAll(account: string, query: string, onUpdate: (hits: ListedEnvelope[], done: number, total: number) => void, signal?: AbortSignal): Promise<ListedEnvelope[]> {
    const runtime = this.runtime;
    const accounts = account === UNIFIED ? runtime.getSnapshot().accounts.map((a) => a.id) : [account];
    const found = new Map<string, ListedEnvelope>();
    const key = (e: { account: string; folder: string; uid: number }) => `${e.account}\u0000${e.folder}\u0000${e.uid}`;
    const sorted = () => [...found.values()].sort((a, b) => b.date - a.date);
    for (const id of accounts) {
      const cache = await runtime.cacheOf(id);
      for (const hit of await cache.search(query, { limit: 200 })) found.set(key({ account: id, folder: hit.folder, uid: hit.envelope.uid }), { ...hit.envelope, account: id, folder: hit.folder });
    }
    const jobs = accounts.flatMap((id) => (runtime.getSnapshot().folders[id] ?? []).filter((f) => f.selectable && f.use !== "all").map((f) => ({ account: id, folder: f.path })));
    let done = 0;
    onUpdate(sorted(), done, jobs.length);
    for (const job of jobs) {
      if (signal?.aborted) break;
      try {
        const cache = await runtime.cacheOf(job.account);
        const envelopes = await runtime.imapTask(job.account, job.folder, async (client) => {
          const uids = pageOf(await client.search({ text: query }), 50);
          if (!uids.length) return [];
          const cached = new Map((await cache.getEnvelopes(job.folder)).map((e) => [e.uid, e]));
          const missing = uids.filter((uid) => !cached.has(uid));
          const fetched: CachedEnvelope[] = [];
          if (missing.length)
            for (const message of await client.fetchEnvelopes(uidSet(missing), { bodyStructure: true })) {
              const envelope = toCachedEnvelope(message);
              if (envelope) fetched.push(envelope);
            }
          return [...uids.flatMap((uid) => (cached.get(uid) ? [cached.get(uid)!] : [])), ...fetched];
        });
        for (const e of envelopes) found.set(key({ account: job.account, folder: job.folder, uid: e.uid }), { ...e, account: job.account, folder: job.folder });
      } catch {
        // A folder that refuses SEARCH: the others still count.
      }
      done++;
      onUpdate(sorted(), done, jobs.length);
    }
    return sorted();
  }
}

const organisers = new WeakMap<MailRuntime, Organiser>();
export function organiser(runtime: MailRuntime): Organiser {
  let known = organisers.get(runtime);
  if (!known) organisers.set(runtime, (known = new Organiser(runtime)));
  return known;
}
