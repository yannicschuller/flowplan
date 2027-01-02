// The mail client's working state in the browser (docs/specs/mail.md,
// part 3): the vault (locked or unlocked), the accounts' IMAP connections
// through the relay (TLS in the browser, lib/mail), the encrypted device
// cache, folder lists, unread counts, IDLE while unlocked, sending with an
// undo window, drafts and search. One instance per signed-in person; the
// React side reads its snapshot (useMail in ./use-mail.ts).
//
// Privacy: mail content, addresses, passwords and tokens stay in this
// module's memory and the encrypted cache; the server only gets the
// encrypted vault and TLS bytes through the relay. Nothing here logs mail
// content – errors are shown, never written to the console with content.
import type { MailClientBoot } from "@/lib/mail-client-config";
import { appBiometric, biometricCode, biometricSecretBytes, newBiometricSecret } from "@/lib/app-biometric";
import { desktopOnMac } from "@/lib/native-app";
import {
  addPrf,
  addDevice,
  removeDevice,
  unlockWithDevice,
  changePassphrase,
  createVault,
  decryptShare,
  decryptShareInbox,
  decryptVault,
  DecryptError,
  encryptShare,
  encryptShareInbox,
  ensureIdentity,
  newMailboxKey,
  openMailboxKey,
  sealMailboxKey,
  type MailboxKey,
  newPrfInput,
  prfInput,
  renewRecovery,
  sealContents,
  unlockWithPassphrase,
  unlockWithPrf,
  unlockWithRecovery,
  type StoredVault,
  type VaultBody,
  type VaultKey,
} from "@/lib/mail-vault";
import { connectImap, connectSmtp, defaultRelayUrl } from "@/lib/mail/connect";
import { ImapClient, ImapError, type ImapUpdate } from "@/lib/mail/imap";
import { SmtpError } from "@/lib/mail/smtp";
import { buildMessage, htmlToText, parseMessage, type OmittedAttachment, type OutgoingMessage, type ParsedMail } from "@/lib/mail/mime";
import { fetchAttachment, fetchForReading } from "@/lib/mail/partial";
import { deriveCacheKeys, IndexedDbBackend, MailCache, MemoryBackend, type CacheBackend, type CacheKeys, type CachedEnvelope } from "@/lib/mail/cache";
import { refreshAccessToken, needsRefresh, type TokenSet } from "@/lib/mail/oauth";
import { desktopMailWatch, forgetDesktopMailWatch } from "@/lib/mail-desktop-watch";
import { appMailWatch } from "@/lib/mail-app/app-watch";
import { RelayError } from "@/lib/mail/transport";
import { forgetAllServerFetch, forgetServerFetch } from "./server-fetch";
import { rememberMailUnread, setMailUnread } from "@/lib/mail-unread";
import {
  emptyContents,
  normalizeAccount,
  normalizeContents,
  ownAddresses,
  type MailAccount,
  type MailSettings,
  type MailVaultContents,
} from "@/lib/mail-app/accounts";
import { rememberRecipients, type Address } from "@/lib/mail-app/addresses";
import {
  envelopeKey,
  folderWithUse,
  isUnread,
  mergeUnified,
  orderFolders,
  pageOf,
  snippetOf,
  toCachedEnvelope,
  uidSet,
  withFlag,
  type FolderEntry,
  type ListedEnvelope,
  type SpecialUse,
} from "@/lib/mail-app/inbox";
import { serverThreadIds } from "@/lib/mail-app/threads";
import { copiedTo, type MovedMail } from "@/lib/mail-app/moved";
import { FlagEdits } from "@/lib/mail-app/flag-edits";
import { logChange, NO_CHANGES, takeBack, type EnvelopeChange, type EnvelopeLog } from "@/lib/mail-app/envelope-changes";
import { INBOX, UNIFIED } from "@/lib/mail-app/route";
import { withChosenFolders } from "@/lib/mail-app/sidebar-folders";
import { SiteIcons } from "@/lib/mail-app/site-icons";
import { UndoSendQueue, type QueuedSend } from "@/lib/mail-app/send-queue";
import { CommandQueue } from "@/lib/mail-app/command-queue";
import { mailCardHash } from "@/lib/mail-card";
import { emptyOrganise, type OrganiseState } from "@/lib/mail-app/organise";
import { setMailKnown, type MailCardOpen } from "@/lib/mail-known";
import type { MailSharePerson, SharedMailboxInfo } from "@/lib/mail-shares";
import type { ShareInbox } from "@/lib/mail-share-inbox";
import type { ComposeDraft } from "./mail-compose";
import { applyTeamOp, emptyTeamInbox, normalizeTeamInbox, pruneTeamInbox, type TeamInbox, type TeamOp, type TeamView } from "@/lib/mail-app/team-inbox";

export type Phase = "loading" | "error" | "none" | "locked" | "unlocked";
export type ConnectionState = { state: "connecting" | "ready" | "error"; error?: unknown };
export type ListState = { envelopes: ListedEnvelope[]; loading: boolean; error: unknown; more: boolean };

export type MailAppDevice = { id: string; label: string; createdAt: number };
const devicesOf = (body: Pick<VaultBody, "devices"> | null | undefined): MailAppDevice[] => (body?.devices ?? []).map(({ id, label, createdAt }) => ({ id, label, createdAt }));
// Which entry of the vault this app's secret opens (shown as "this
// device"); per person, a convenience only – the secret finds its entry.
const deviceSlotKey = (userId: string) => `flowplan-mail-app-device:${userId}`;
function thisAppDevice(userId: string) {
  try {
    return localStorage.getItem(deviceSlotKey(userId));
  } catch {
    return null;
  }
}
function rememberAppDevice(userId: string, id: string | null) {
  try {
    if (id) localStorage.setItem(deviceSlotKey(userId), id);
    else localStorage.removeItem(deviceSlotKey(userId));
  } catch {}
}

export type MailSnapshot = {
  phase: Phase;
  loadError: unknown;
  // Passkeys that can unlock (their credential ids).
  passkeys: string[];
  // Apps that unlock with Face ID, Touch ID or the fingerprint (iPhone,
  // iPad, Android; lib/mail-vault.ts addDevice).
  devices: MailAppDevice[];
  accounts: MailAccount[];
  settings: MailSettings;
  recents: MailVaultContents["recents"];
  snippets: MailVaultContents["snippets"];
  // Rules, sends for later, snoozed mail, reminders (lib/mail-app/organise.ts).
  organise: OrganiseState;
  folders: Record<string, FolderEntry[]>;
  // `${account}\0${path}` → unread messages.
  unread: Record<string, number>;
  connections: Record<string, ConnectionState>;
  lists: Record<string, ListState>;
  // What changed in messages, for envelopes kept beside the lists.
  changes: EnvelopeLog;
  // Moves taken back ("Rückgängig"): those mails have new UIDs.
  movedBack: number;
  sending: QueuedSend<SendJob>[];
  // Asked for from elsewhere (the sidebar, a shortcut), done by the mail
  // screen once it shows.
  // "passkey": the settings, at the passkey (the lock screen's hint).
  // "compose" with a draft: that one is opened again.
  intent: { kind: "compose" | "settings" | "passkey"; at: number; draft?: ComposeDraft } | null;
  // Unlocked with the passphrase or the recovery key: offer a passkey for
  // next time (components/mail/passkey-offer.tsx), until answered.
  passkeyOffer: boolean;
  // Shared mailboxes (docs/specs/mail.md "Shared mailboxes") by account id:
  // who shared it, with whom, and my role.
  shares: Record<string, ShareMeta>;
  // Shared with me but not sealed for my vault yet (someone who has it
  // seals it when they open mail).
  sharesWaiting: { shareId: string; owner: string }[];
  // The team inbox of each shared mailbox (lib/mail-app/team-inbox.ts) by
  // account id, and the view its list shows (this device, until locked).
  teams: Record<string, TeamState>;
  teamViews: Record<string, TeamView>;
};
export type TeamState = { inbox: TeamInbox; version: number; error: unknown };

export type ShareMeta = {
  shareId: string;
  role: "owner" | "member";
  owner: MailSharePerson;
  workspace: { id: string; name: string } | null;
  people: MailSharePerson[];
  // People with access who have no mail vault yet.
  waiting: MailSharePerson[];
  // Everyone with access (the team inbox assigns to them), by name.
  members: MailSharePerson[];
};
type SharedEntry = { info: SharedMailboxInfo; key: MailboxKey; account: MailAccount };

export type SendJob = {
  accountId: string;
  message: OutgoingMessage;
  // The draft this mail was written in, removed after sending.
  draft: { folder: string; uid: number } | null;
  // Where that draft is once the save still under way is through.
  storing?: Promise<SendJob["draft"]>;
  // Answered mail: gets \Answered. `account`: where it is, when this one may
  // go out from another.
  answered: { account?: string; folder: string; uid: number } | null;
  // "Erinnern, wenn keine Antwort" after this many days (components/mail/organise.ts).
  remindDays?: number;
};

export const listKey = (account: string, folder: string) => (account === UNIFIED ? UNIFIED : `${account}\u0000${folder}`);
export const unreadKey = (account: string, folder: string) => `${account}\u0000${folder}`;

const PAGE = 50;
const FETCH_CHUNK = 100;
// Mails asked for by number in one go (the command stays short).
const OLDER_CHUNK = 500;
const SNIPPET_BYTES = 600;
// The device cache's salt: one cache per vault key (lib/mail/cache.ts).
const CACHE_SALT = new TextEncoder().encode("flowplan:mail:device-cache:v1");
const CACHE_DB = "flowplan-mail";
// Between two rounds of syncs when the news do not stop (watch).
const NEWS_PAUSE = 2000;

class VaultConflict extends Error {}

// Errors a connection does not survive: the next use connects anew.
const connectionLost = (error: unknown) =>
  error instanceof RelayError ||
  (error instanceof ImapError && (error.status === "CLOSED" || error.status === "BYE" || error.status === "TIMEOUT" || error.status === "PROTOCOL")) ||
  (error instanceof Error && error.name === "TlsError");

type VaultAnswer = { vault: StoredVault | null };

async function sharesRequest(body?: unknown, query = ""): Promise<Response> {
  return fetch(`/api/mail/shares${query}`, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}
async function sharesPost<T = Record<string, unknown>>(body: unknown): Promise<T> {
  const response = await sharesRequest(body);
  if (!response.ok) throw await vaultError(response);
  return (await response.json()) as T;
}
export type ShareCandidates = { people: { userId: string; name: string; email: string; publicKey: string | null }[]; workspaces: { id: string; name: string }[] };

async function vaultRequest(method: "GET" | "PUT" | "DELETE", body?: unknown): Promise<Response> {
  return fetch("/api/mail/vault", {
    method,
    cache: "no-store",
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}
async function askIcons(domains: string[]) {
  const response = await fetch("/api/mail/icons", { method: "POST", cache: "no-store", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ domains }) });
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as { icons: Record<string, string | null>; pending: string[] };
}
async function vaultError(response: Response): Promise<Error> {
  let message = "";
  try {
    message = ((await response.json()) as { error?: string }).error ?? "";
  } catch {}
  const error = new Error(message || `HTTP ${response.status}`) as Error & { status?: number };
  error.status = response.status;
  return error;
}

export class MailRuntime {
  private snapshot: MailSnapshot;
  private listeners = new Set<() => void>();
  private body: StoredVault | null = null;
  private key: VaultKey | null = null;
  private contents: MailVaultContents = emptyContents();
  private cacheKeys: CacheKeys | null = null;
  private caches = new Map<string, MailCache>();
  private backend: CacheBackend | null = null;
  private clients = new Map<string, Promise<ImapClient>>();
  private selected = new Map<string, string | null>();
  private queues = new Map<string, CommandQueue>();
  private tokens = new Map<string, TokenSet>();
  // How many mails a folder holds.
  private exists = new Map<string, number>();
  // Syncs waiting for their turn, and what follows the last one.
  private syncsWaiting = new Map<string, Promise<{ rest: Promise<void> }>>();
  private syncRests = new Map<string, Promise<void>>();
  // Mails in a list whose preview is still to come, by UID.
  private previewsComing = new Map<string, Set<number>>();
  private limits = new Map<string, number>();
  // The server's conversations of a list's page (UID THREAD), by UID.
  private serverThreads = new Map<string, Map<number, number>>();
  // Bumped on every lock: loops and late answers of an older unlock stop.
  private generation = 0;
  private watchAbort: AbortController | null = null;
  // Folders (listKey) that may have changed since they were read.
  private dirty = new Set<string>();
  // Which folder each account shows (the watch loop idles there).
  private viewing = new Map<string, string>();
  private saving: Promise<unknown> = Promise.resolve();
  private parsed = new Map<string, ParsedMail>();
  private lastSeenInbox = new Map<string, number>();
  // The mails with a person's addresses (contactMails), for a short while.
  private contactHits = new Map<string, { at: number; result: { envelopes: ListedEnvelope[]; failed: string[] } }>();
  private contactRunning = new Map<string, Promise<{ envelopes: ListedEnvelope[]; failed: string[] }>>();
  // The vault's private key (shared mailboxes), only while unlocked.
  private privateKey: CryptoKey | null = null;
  // Shared mailboxes opened with it, by account id.
  private shared = new Map<string, SharedEntry>();
  readonly sendQueue: UndoSendQueue<SendJob>;
  // Website icons beside messages (#1903), in memory until mail is locked.
  readonly siteIcons = new SiteIcons(askIcons);
  onNewMail: ((account: MailAccount, envelopes: CachedEnvelope[]) => void) | null = null;
  // Read/unread/flagged changes a folder sync running meanwhile must not undo.
  private flagEdits = new FlagEdits();
  onSendFailed: ((job: SendJob, error: unknown) => void) | null = null;
  onSent: ((job: SendJob) => void) | null = null;

  constructor(
    readonly boot: MailClientBoot,
    readonly userId: string,
  ) {
    this.snapshot = {
      phase: "loading",
      loadError: null,
      passkeys: [],
      devices: [],
      accounts: [],
      settings: emptyContents().settings,
      recents: [],
      snippets: [],
      organise: emptyOrganise(),
      folders: {},
      unread: {},
      connections: {},
      lists: {},
      changes: NO_CHANGES,
      movedBack: 0,
      sending: [],
      intent: null,
      passkeyOffer: false,
      shares: {},
      sharesWaiting: [],
      teams: {},
      teamViews: {},
    };
    this.sendQueue = new UndoSendQueue<SendJob>((job, progress) => this.sendNow(job, { progress }), { onFailed: (job, error) => this.onSendFailed?.(job, error) });
    this.sendQueue.subscribe(() => this.set({ sending: this.sendQueue.pending() }));
  }

  // ---- The store ----

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(patch: Partial<MailSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    if ("unread" in patch || "accounts" in patch || "folders" in patch) setMailUnread(this.inboxUnread());
    if ("phase" in patch || "accounts" in patch) {
      const phase = this.snapshot.phase;
      setMailKnown({
        state: phase === "unlocked" || phase === "none" ? "unlocked" : phase === "loading" ? "loading" : "locked",
        accounts: new Set(phase === "unlocked" ? this.snapshot.accounts.map((a) => a.id) : []),
      });
    }
    for (const listener of this.listeners) listener();
  }
  private setList(key: string, patch: Partial<ListState>) {
    const before = this.snapshot.lists[key] ?? { envelopes: [], loading: false, error: null, more: false };
    this.set({ lists: { ...this.snapshot.lists, [key]: { ...before, ...patch } } });
  }
  private setConnection(account: string, state: ConnectionState) {
    this.set({ connections: { ...this.snapshot.connections, [account]: state } });
  }
  private setUnread(account: string, folder: string, count: number) {
    const key = unreadKey(account, folder);
    if (this.snapshot.unread[key] === count) return;
    this.set({ unread: { ...this.snapshot.unread, [key]: count } });
  }
  // The badge: unread in every account's inbox; null while locked or before
  // the first inbox is counted (the server's count shows, lib/mail-unread.ts).
  inboxUnread(): number | null {
    if (this.snapshot.phase !== "unlocked") return null;
    const counts = this.snapshot.accounts.map((account) => this.snapshot.unread[unreadKey(account.id, INBOX)]).filter((n) => n !== undefined);
    return counts.length ? counts.reduce((sum, n) => sum + n, 0) : null;
  }
  account(id: string) {
    return this.snapshot.accounts.find((a) => a.id === id) ?? null;
  }
  get unlocked() {
    return this.snapshot.phase === "unlocked" && !!this.key;
  }

  request(kind: "compose" | "settings" | "passkey", draft?: ComposeDraft) {
    this.set({ intent: { kind, at: Date.now(), draft } });
  }
  takeIntent() {
    const intent = this.snapshot.intent;
    if (intent) this.set({ intent: null });
    return intent;
  }

  // ---- The vault ----

  async load() {
    this.set({ phase: "loading", loadError: null });
    try {
      const response = await vaultRequest("GET");
      if (!response.ok) throw await vaultError(response);
      const { vault } = (await response.json()) as VaultAnswer;
      this.body = vault;
      if (this.key && vault) return this.adopt(vault);
      this.set({ phase: vault ? "locked" : "none", passkeys: vault?.prf.map((p) => p.credentialId) ?? [], devices: devicesOf(vault) });
    } catch (error) {
      this.set({ phase: "error", loadError: error });
    }
  }

  // A new vault: the recovery key to show once, then `commit` stores it.
  async prepareVault(passphrase: string) {
    const created = await createVault(passphrase, emptyContents());
    return {
      recoveryKey: created.recoveryKey,
      commit: async () => {
        const response = await vaultRequest("PUT", { baseVersion: null, ...created.body });
        if (!response.ok) throw await vaultError(response);
        const stored = (await response.json()) as { version: number; updatedAt: number };
        this.body = { ...created.body, ...stored };
        await this.opened(created.key);
      },
    };
  }

  async unlock(passphrase: string) {
    if (!this.body) throw new DecryptError();
    await this.opened(await unlockWithPassphrase(this.body, passphrase));
    this.offerPasskey();
  }
  // The recovery key opens it; a new passphrase replaces the forgotten one.
  async recover(recoveryKey: string, newPassphrase: string) {
    if (!this.body) throw new DecryptError();
    const key = await unlockWithRecovery(this.body, recoveryKey);
    await this.opened(key);
    await this.storeBody(await changePassphrase(this.body, key, newPassphrase));
    this.offerPasskey();
  }
  // Not when the lock screen's hint already asked for the settings.
  private offerPasskey() {
    this.set({ passkeyOffer: !this.body?.prf.length && this.snapshot.intent?.kind !== "passkey" });
  }
  dismissPasskeyOffer() {
    if (this.snapshot.passkeyOffer) this.set({ passkeyOffer: false });
  }
  async unlockWithPasskey() {
    if (!this.body?.prf.length) throw new DecryptError();
    const allow = this.body.prf.map((p) => ({ type: "public-key" as const, id: base64UrlBytes(p.credentialId) }));
    const inputs: Record<string, { first: BufferSource }> = {};
    for (const entry of this.body.prf) inputs[entry.credentialId] = { first: prfInput(this.body, entry.credentialId)! as BufferSource };
    const credential = (await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: allow,
        userVerification: "required",
        extensions: { prf: { evalByCredential: inputs } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    if (!credential) throw new DecryptError();
    const output = prfResult(credential);
    if (!output) throw new Error("prf-unsupported");
    await this.opened(await unlockWithPrf(this.body, bytesBase64Url(new Uint8Array(credential.rawId)), output));
  }
  // "Mit Passkey entsperren" for this device: a new passkey whose PRF
  // output wraps the vault key (WebAuthn needs no server for that: the
  // credential only ever unlocks this vault).
  async addPasskey(label: string) {
    if (!this.key || !this.body) throw new DecryptError();
    const input = newPrfInput();
    const created = (await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: "Flowplan Mail", id: location.hostname },
        user: { id: new TextEncoder().encode(`mail:${this.userId}`), name: label, displayName: label },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
        extensions: { prf: { eval: { first: input as BufferSource } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    if (!created) throw new Error("cancelled");
    const credentialId = bytesBase64Url(new Uint8Array(created.rawId));
    let output = prfResult(created);
    if (!output) {
      // Some authenticators give the PRF output only on a sign-in.
      const asserted = (await navigator.credentials.get({
        publicKey: {
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          allowCredentials: [{ type: "public-key", id: new Uint8Array(created.rawId) }],
          userVerification: "required",
          extensions: { prf: { eval: { first: input as BufferSource } } } as AuthenticationExtensionsClientInputs,
        },
      })) as PublicKeyCredential | null;
      output = asserted ? prfResult(asserted) : null;
    }
    if (!output) throw new Error("prf-unsupported");
    await this.storeBody(await addPrf(this.body, this.key, credentialId, input, output));
  }
  // Face ID, Touch ID or the fingerprint in the iPhone, iPad and Android
  // app (lib/app-biometric.ts, slot "mail"): the app keeps a random secret
  // behind its biometrics, the vault an entry wrapped with it. The server
  // never sees the secret.
  async unlockWithApp() {
    if (!this.body?.devices?.length) throw new DecryptError();
    const bridge = appBiometric("mail");
    if (!bridge) throw new Error("app-unavailable");
    let secret: string;
    try {
      secret = await bridge.read("mail");
    } catch (error) {
      const code = biometricCode(error);
      throw new Error(code === "cancelled" ? "cancelled" : code === "missing" ? "app-key-missing" : "app-key-failed");
    }
    let opened: { key: VaultKey; id: string };
    try {
      opened = await unlockWithDevice(this.body, biometricSecretBytes(secret));
    } catch {
      // Its entry was removed from the vault (another device, the settings).
      await bridge.remove("mail").catch(() => undefined);
      rememberAppDevice(this.userId, null);
      throw new Error("app-key-revoked");
    }
    rememberAppDevice(this.userId, opened.id);
    await this.opened(opened.key);
  }
  // This app unlocks from now on (replacing its earlier entry).
  async addAppDevice(label: string) {
    if (!this.key || !this.body) throw new DecryptError();
    const bridge = appBiometric("mail");
    if (!bridge) throw new Error("app-unavailable");
    const previous = thisAppDevice(this.userId);
    const base = previous ? removeDevice(this.body, previous) : this.body;
    const secret = newBiometricSecret();
    const added = await addDevice(base, this.key, biometricSecretBytes(secret), label);
    try {
      await bridge.save("mail", secret);
    } catch (error) {
      throw new Error(biometricCode(error) === "cancelled" ? "cancelled" : "app-key-failed");
    }
    await this.storeBody(added.body);
    rememberAppDevice(this.userId, added.id);
  }
  // Removing an entry revokes that app: its secret opens nothing any more.
  async removeAppDevice(id: string) {
    if (!this.body) return;
    await this.storeBody(removeDevice(this.body, id));
    if (id === thisAppDevice(this.userId)) {
      rememberAppDevice(this.userId, null);
      await appBiometric("mail")?.remove("mail").catch(() => undefined);
    }
  }
  get appDeviceId() {
    return thisAppDevice(this.userId);
  }
  async removePasskeys() {
    if (!this.body) return;
    await this.storeBody({ ...this.body, prf: [] });
  }
  async changePassphrase(passphrase: string) {
    if (!this.key || !this.body) throw new DecryptError();
    await this.storeBody(await changePassphrase(this.body, this.key, passphrase));
  }
  async renewRecovery() {
    if (!this.key || !this.body) throw new DecryptError();
    const renewed = await renewRecovery(this.body, this.key);
    await this.storeBody(renewed.body);
    return renewed.recoveryKey;
  }
  // Passphrase and recovery key lost: the vault is deleted (accounts must
  // be added again), the device cache with it.
  async reset() {
    const response = await vaultRequest("DELETE");
    if (!response.ok) throw await vaultError(response);
    // The desktop app forgets the sign-ins it watched (docs/specs/mail.md "Desktop watch").
    await forgetDesktopMailWatch();
    void appMailWatch()?.unwatchAll().catch(() => undefined);
    // The server deleted the sign-ins it had with the vault (#1981).
    forgetAllServerFetch();
    await this.clearDeviceCache();
    this.lock();
    this.body = null;
    this.set({ phase: "none", passkeys: [], devices: [] });
  }

  private async opened(key: VaultKey) {
    if (!this.body) throw new DecryptError();
    const contents = normalizeContents(await decryptVault(key, this.body.data));
    this.key = key;
    this.contents = contents;
    const material = await crypto.subtle.importKey("raw", key.raw as BufferSource, "HKDF", false, ["deriveKey"]);
    this.cacheKeys = await deriveCacheKeys(material, CACHE_SALT);
    this.generation++;
    this.set({
      phase: "unlocked",
      passkeys: this.body.prf.map((p) => p.credentialId),
      devices: devicesOf(this.body),
      accounts: this.withShared(contents.accounts),
      settings: contents.settings,
      recents: contents.recents,
      snippets: contents.snippets,
      organise: contents.organise,
    });
    this.startWatching();
    for (const account of contents.accounts) void this.refreshFolders(account.id).catch(() => undefined);
    // The vault's key pair for shared mailboxes: vaults from before get one
    // now. Without it stored, nothing can be shared with this vault.
    void this.openShares(key);
  }

  private async openShares(key: VaultKey) {
    const generation = this.generation;
    try {
      let privateKey: CryptoKey | null = null;
      for (let attempt = 0; attempt < 3 && !privateKey; attempt++) {
        if (!this.body || generation !== this.generation) return;
        const ensured = await ensureIdentity(this.body, key);
        try {
          if (ensured.added) await this.storeBody(ensured.body);
          privateKey = ensured.privateKey;
        } catch (error) {
          // Another device or tab saved first (maybe with its own new key
          // pair): read the vault again and use what is stored.
          if (!(error instanceof VaultConflict)) throw error;
          const response = await vaultRequest("GET");
          if (!response.ok) throw await vaultError(response);
          const { vault } = (await response.json()) as VaultAnswer;
          if (!vault) return;
          await this.adopt(vault);
        }
      }
      if (generation !== this.generation || !privateKey) return;
      this.privateKey = privateKey;
      await this.loadShares();
    } catch {
      // Shared mailboxes stay away until the next unlock; one's own work.
    }
  }

  // Own accounts and the shared mailboxes (a shared one wins over an own
  // copy of the same account, left by an interrupted share).
  private withShared(own: MailAccount[]): MailAccount[] {
    return [...own.filter((a) => !this.shared.has(a.id)), ...[...this.shared.values()].map((e) => e.account)];
  }
  private publishShares(waiting: { shareId: string; owner: string }[] = this.snapshot.sharesWaiting) {
    const shares: Record<string, ShareMeta> = {};
    for (const [id, e] of this.shared)
      shares[id] = { shareId: e.info.id, role: e.info.role, owner: e.info.owner, workspace: e.info.workspace, people: e.info.people, waiting: e.info.waiting, members: membersOf(e.info) };
    this.set({ accounts: this.withShared(this.contents.accounts), shares, sharesWaiting: waiting });
  }
  shareOf(accountId: string): ShareMeta | null {
    return this.snapshot.shares[accountId] ?? null;
  }
  get canShare() {
    return !!this.privateKey && this.boot.share !== false;
  }

  // ---- Shared mailboxes ----

  // The shared mailboxes from the server, opened with the vault's private
  // key; then the housekeeping only a browser can do: sealing the mailbox
  // key for people who got access (a newcomer to a shared workspace) and a
  // new key after someone lost access.
  async loadShares(housekeeping = true): Promise<void> {
    if (!this.privateKey) return;
    const generation = this.generation;
    const response = await sharesRequest();
    if (!response.ok) throw await vaultError(response);
    const { shares } = (await response.json()) as { shares: SharedMailboxInfo[] };
    if (generation !== this.generation || !this.privateKey) return;
    const next = new Map<string, SharedEntry>();
    const waiting: { shareId: string; owner: string }[] = [];
    for (const info of shares) {
      if (!info.myKey) {
        waiting.push({ shareId: info.id, owner: info.owner.name });
        continue;
      }
      try {
        const key = await openMailboxKey(info.myKey, this.privateKey, info.id, info.keyVersion);
        const account = normalizeAccount(await decryptShare(key, info.id, info.data));
        if (account) next.set(account.id, { info, key, account });
      } catch {
        // A key or data that does not open: left out.
      }
    }
    if (generation !== this.generation) return;
    const before = this.shared;
    this.shared = next;
    this.publishShares(waiting);
    for (const [id, entry] of next) {
      const old = before.get(id);
      if (!old) void this.refreshFolders(id).catch(() => undefined);
      else if (JSON.stringify(old.account) !== JSON.stringify(entry.account)) this.dropClient(id);
    }
    for (const id of before.keys()) if (!next.has(id) && !this.contents.accounts.some((a) => a.id === id)) this.dropClient(id);
    // Watching anew only when the set of mailboxes changed.
    const sameSet = before.size === next.size && [...next.keys()].every((id) => before.has(id));
    if (!sameSet) this.restartWatching();
    // The team inboxes: "dir zugewiesen" as soon as mail is unlocked.
    for (const id of next.keys()) void this.loadTeam(id).catch(() => undefined);
    const teams = Object.fromEntries(Object.entries(this.snapshot.teams).filter(([id]) => next.has(id)));
    if (Object.keys(teams).length !== Object.keys(this.snapshot.teams).length) this.set({ teams });
    if (!housekeeping) return;
    let changed = false;
    for (const entry of next.values()) {
      try {
        if (entry.info.rotatePending) changed = (await this.rotateShare(entry)) || changed;
        else if (entry.info.pending.length) changed = (await this.sealPending(entry)) || changed;
      } catch {
        // Someone else's browser may have done it first; the next load sees.
      }
    }
    if (changed) await this.loadShares(false);
  }

  private entryOf(shareId: string) {
    for (const entry of this.shared.values()) if (entry.info.id === shareId) return entry;
    throw new Error("no-share");
  }

  private async sealPending(entry: SharedEntry) {
    const keys = await Promise.all(entry.info.pending.map(async (p) => ({ userId: p.userId, sealed: await sealMailboxKey(entry.key, p.publicKey, entry.info.id) })));
    if (!keys.length) return false;
    await sharesPost({ action: "keys.seal", shareId: entry.info.id, keyVersion: entry.key.version, keys });
    return true;
  }

  // A new mailbox key for everyone who still has access; the account is
  // encrypted again with it. Who was removed keeps at most the old key –
  // and whatever they already read (the password: change it at the provider).
  private async rotateShare(entry: SharedEntry) {
    const fresh = await newMailboxKey(entry.key.version + 1);
    const data = await encryptShare(fresh, entry.info.id, entry.account);
    const keys = await Promise.all(entry.info.holders.map(async (h) => ({ userId: h.userId, sealed: await sealMailboxKey(fresh, h.publicKey, entry.info.id) })));
    // The team inbox goes along, encrypted again with the new key.
    const stored = await this.fetchTeam(entry);
    const inbox = stored ? { baseVersion: stored.version, data: await encryptShareInbox(fresh, entry.info.id, stored.inbox) } : undefined;
    await sharesPost({ action: "rotate", shareId: entry.info.id, keyVersion: fresh.version, baseVersion: entry.info.version, data, keys, inbox });
    return true;
  }

  // ---- The team inbox of shared mailboxes (#1442) ----

  // The stored document, opened with the mailbox key (null: none yet).
  private async fetchTeam(entry: SharedEntry): Promise<{ inbox: TeamInbox; version: number } | null> {
    const response = await sharesRequest(undefined, `?inbox=${encodeURIComponent(entry.info.id)}`);
    if (!response.ok) throw await vaultError(response);
    const { inbox } = (await response.json()) as { inbox: ShareInbox | null };
    if (!inbox) return null;
    if (inbox.keyVersion !== entry.key.version) throw new DecryptError();
    return { inbox: normalizeTeamInbox(await decryptShareInbox(entry.key, entry.info.id, inbox.data)), version: inbox.version };
  }
  // Read again: when mail is unlocked, a shared mailbox's list is opened or
  // refreshed (no push from the server, by design).
  async loadTeam(accountId: string): Promise<void> {
    const entry = this.shared.get(accountId);
    if (!entry) return;
    const generation = this.generation;
    try {
      const stored = await this.fetchTeam(entry);
      if (generation !== this.generation || !this.shared.has(accountId)) return;
      this.setTeam(accountId, { inbox: stored?.inbox ?? emptyTeamInbox(), version: stored?.version ?? 0, error: null });
    } catch (error) {
      if (generation !== this.generation) return;
      const before = this.snapshot.teams[accountId];
      this.setTeam(accountId, { inbox: before?.inbox ?? emptyTeamInbox(), version: before?.version ?? 0, error });
      throw error;
    }
  }
  private setTeam(accountId: string, state: TeamState) {
    this.set({ teams: { ...this.snapshot.teams, [accountId]: state } });
  }
  // A change (assign, status, note): applied to the newest document,
  // encrypted with the mailbox key and saved with the version read; on a
  // conflict (someone else saved meanwhile) read again and applied anew.
  async changeTeam(accountId: string, op: TeamOp): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      const entry = this.shared.get(accountId);
      if (!entry) throw new Error("no-share");
      const state = this.snapshot.teams[accountId];
      if (!state) {
        if (attempt >= 2) throw new Error("no-team");
        await this.loadTeam(accountId);
        continue;
      }
      const next = pruneTeamInbox(applyTeamOp(state.inbox, op));
      if (!next) throw Object.assign(new Error("team-full"), { status: 413 });
      try {
        const data = await encryptShareInbox(entry.key, entry.info.id, next);
        const saved = await sharesPost<{ version: number }>({ action: "inbox.save", shareId: entry.info.id, keyVersion: entry.key.version, baseVersion: state.version, data });
        this.setTeam(accountId, { inbox: next, version: saved.version, error: null });
        return;
      } catch (error) {
        if ((error as { status?: number }).status !== 409 || attempt >= 2) throw error;
        // A new mailbox key meanwhile: the shares first, then the document.
        if (attempt === 1) await this.loadShares(false);
        await this.loadTeam(accountId);
      }
    }
  }
  setTeamView(accountId: string, view: TeamView) {
    this.set({ teamViews: { ...this.snapshot.teamViews, [accountId]: view } });
  }

  // Shares one of my own accounts: the account moves out of my vault into
  // a shared mailbox (encrypted with a new mailbox key, sealed for me).
  async shareAccount(accountId: string): Promise<string> {
    const account = this.contents.accounts.find((a) => a.id === accountId);
    const identity = this.body?.identity;
    if (!account || !identity || !this.privateKey) throw new DecryptError();
    const id = crypto.randomUUID();
    const key = await newMailboxKey(1);
    await sharesPost({ action: "create", id, data: await encryptShare(key, id, account), key: await sealMailboxKey(key, identity.publicKey, id) });
    await this.loadShares(false);
    await this.update((c) => ({ ...c, accounts: c.accounts.filter((a) => a.id !== accountId) }));
    // The server checks only accounts of one person (#1981).
    await this.endServerFetch(accountId);
    return id;
  }
  async shareCandidates(): Promise<ShareCandidates> {
    const response = await sharesRequest(undefined, "?candidates=1");
    if (!response.ok) throw await vaultError(response);
    const answer = (await response.json()) as { people: (ShareCandidates["people"][number] & { publicKey?: string | null })[]; workspaces: ShareCandidates["workspaces"] };
    return { people: answer.people.map((p) => ({ ...p, publicKey: p.publicKey ?? null })), workspaces: answer.workspaces };
  }
  // People get access; those with a mail vault get the key at once, the
  // others when they have set up mail and someone with it opens mail.
  async addSharePeople(shareId: string, people: { userId: string; publicKey: string | null }[]) {
    const entry = this.entryOf(shareId);
    const list = await Promise.all(people.map(async (p) => ({ userId: p.userId, sealed: p.publicKey ? await sealMailboxKey(entry.key, p.publicKey, shareId) : null })));
    await sharesPost({ action: "people.add", shareId, keyVersion: entry.key.version, people: list });
    await this.loadShares();
  }
  async setShareWorkspace(shareId: string, workspaceId: string | null) {
    await sharesPost({ action: "workspace.set", shareId, workspaceId });
    await this.loadShares();
  }
  // Removes someone: their sealed key goes, and the mailbox gets a new one
  // right away (loadShares rotates).
  async removeSharePerson(shareId: string, userId: string) {
    await sharesPost({ action: "people.remove", shareId, userId });
    await this.loadShares();
  }
  // Ends the sharing: the account goes back into my own vault, the shared
  // mailbox is deleted for everyone.
  async stopSharing(shareId: string) {
    const entry = this.entryOf(shareId);
    const account = entry.account;
    await this.update((c) => ({ ...c, accounts: [...c.accounts.filter((a) => a.id !== account.id), account] }));
    await sharesPost({ action: "delete", shareId });
    await this.loadShares(false);
  }
  async leaveShare(shareId: string) {
    const entry = this.entryOf(shareId);
    await sharesPost({ action: "people.remove", shareId, userId: this.userId });
    await this.forgetAccount(entry.account.id);
    await this.loadShares(false);
  }
  // A changed account of a shared mailbox (edited by the owner, a new OAuth
  // refresh token by anyone): encrypted with the mailbox key, saved with
  // the version read; on a conflict read again and retried once.
  private async saveShared(account: MailAccount) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const entry = this.shared.get(account.id);
      if (!entry) throw new Error("no-share");
      try {
        const data = await encryptShare(entry.key, entry.info.id, account);
        const saved = await sharesPost<{ version: number }>({ action: "update", shareId: entry.info.id, keyVersion: entry.key.version, baseVersion: entry.info.version, data });
        this.shared.set(account.id, { ...entry, account, info: { ...entry.info, version: saved.version, data } });
        this.publishShares();
        return;
      } catch (error) {
        if ((error as { status?: number }).status !== 409 || attempt) throw error;
        await this.loadShares(false);
      }
    }
  }

  // ---- Mail cards in pages ----

  // Finds the mail a card refers to (lib/mail-card.ts) in my mailboxes:
  // the folder by its hash, the message by its UID and the hash of its
  // Message-ID, else by searching that day in the folder.
  async findCard(card: MailCardOpen): Promise<{ account: string; folder: string; uid: number } | null> {
    const account = this.account(card.account);
    if (!account) return null;
    const folders = this.snapshot.folders[account.id] ?? (await this.refreshFolders(account.id));
    let folder: string | null = null;
    for (const f of folders) if ((await mailCardHash(account.id, "folder", f.path)) === card.folder) folder = f.path;
    if (!folder) return null;
    const matches = async (messageId: string | null | undefined) => !card.message || (!!messageId && (await mailCardHash(account.id, "message", messageId.trim())) === card.message);
    const atUid = await this.envelope(account.id, folder, card.uid).catch(() => null);
    if (atUid && (await matches(atUid.messageId))) return { account: account.id, folder, uid: card.uid };
    if (!card.message || !card.date) return null;
    const day = new Date(card.date);
    const target = folder;
    const found = await this.exclusive(account.id, async (client) => {
      await this.ensureSelected(client, account.id, target);
      const uids = await client.search({ since: new Date(day.getTime() - 86_400_000), before: new Date(day.getTime() + 2 * 86_400_000) });
      if (!uids.length) return [];
      return client.fetchEnvelopes(uidSet(uids.slice(-200)));
    });
    for (const message of found) if (message.uid && (await matches(message.envelope?.messageId))) return { account: account.id, folder, uid: message.uid };
    return null;
  }
  // A newer vault from the server while unlocked (another device saved).
  private async adopt(vault: StoredVault) {
    if (!this.key) return;
    this.body = vault;
    const contents = normalizeContents(await decryptVault(this.key, vault.data));
    this.contents = contents;
    this.set({ accounts: this.withShared(contents.accounts), settings: contents.settings, recents: contents.recents, snippets: contents.snippets, organise: contents.organise, passkeys: vault.prf.map((p) => p.credentialId), devices: devicesOf(vault) });
  }

  // Locks: keys and contents leave memory, connections close. Mails still
  // waiting to be sent go out first (they were confirmed already).
  lock() {
    this.sendQueue.flush();
    if (this.snapshot.phase === "unlocked")
      for (const { id } of this.snapshot.accounts) {
        const unread = this.snapshot.unread[unreadKey(id, INBOX)];
        if (unread !== undefined) rememberMailUnread(id, unread);
      }
    this.generation++;
    this.watchAbort?.abort();
    this.watchAbort = null;
    for (const client of this.clients.values()) void client.then((c) => c.logout()).catch(() => undefined);
    this.clients.clear();
    this.selected.clear();
    this.queues.clear();
    this.tokens.clear();
    this.caches.clear();
    this.exists.clear();
    this.syncsWaiting.clear();
    this.syncRests.clear();
    this.previewsComing.clear();
    this.limits.clear();
    this.serverThreads.clear();
    this.parsed.clear();
    this.dirty.clear();
    this.lastSeenInbox.clear();
    this.contactHits.clear();
    this.siteIcons.clear();
    this.privateKey = null;
    this.shared.clear();
    if (this.key) this.key.raw.fill(0);
    this.key = null;
    this.cacheKeys = null;
    this.contents = emptyContents();
    this.flagEdits.clear();
    if (this.snapshot.phase === "unlocked")
      this.set({ phase: this.body ? "locked" : "none", passkeyOffer: false, accounts: [], settings: emptyContents().settings, recents: [], snippets: [], organise: emptyOrganise(), folders: {}, unread: {}, connections: {}, lists: {}, changes: { ...this.snapshot.changes, entries: [] }, shares: {}, sharesWaiting: [], teams: {}, teamViews: {} });
  }

  // `icons`: website icons are on for an account (the server fetches none
  // otherwise); left out, the server keeps what it knows.
  private async storeBody(body: VaultBody, icons?: boolean) {
    if (!this.body) throw new DecryptError();
    // Exactly the fields the server takes (it refuses any other, strictly).
    const { format, passphrase, recovery, prf, data, identity } = body;
    const devices = body.devices ?? [];
    const response = await vaultRequest("PUT", { baseVersion: this.body.version, format, passphrase, recovery, prf, devices, data, ...(identity ? { identity } : {}), ...(icons === undefined ? {} : { icons }) });
    if (response.status === 409) throw new VaultConflict();
    if (!response.ok) throw await vaultError(response);
    const stored = (await response.json()) as { version: number; updatedAt: number };
    this.body = { format, passphrase, recovery, prf, devices, data, ...(identity ? { identity } : {}), ...stored };
    this.set({ passkeys: this.body.prf.map((p) => p.credentialId), devices: devicesOf(this.body) });
  }

  // Changes the vault's contents: sealed in the browser and saved with the
  // version read; a newer version (another device) is read, the change
  // applied to it again and saved once more.
  update(change: (contents: MailVaultContents) => MailVaultContents): Promise<void> {
    const run = async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!this.key || !this.body) throw new DecryptError();
        const next = normalizeContents(change(this.contents));
        try {
          await this.storeBody(await sealContents(this.body, this.key, next), next.settings.iconAccounts.length > 0);
        } catch (error) {
          if (!(error instanceof VaultConflict)) throw error;
          const response = await vaultRequest("GET");
          if (!response.ok) throw await vaultError(response);
          const { vault } = (await response.json()) as VaultAnswer;
          if (!vault) throw new DecryptError();
          await this.adopt(vault);
          continue;
        }
        this.contents = next;
        this.set({ accounts: this.withShared(next.accounts), settings: next.settings, recents: next.recents, snippets: next.snippets, organise: next.organise });
        return;
      }
      throw new Error("conflict");
    };
    const task = this.saving.then(run, run);
    this.saving = task.catch(() => undefined);
    return task;
  }

  updateSettings(patch: Partial<MailSettings>) {
    return this.update((c) => ({ ...c, settings: { ...c.settings, ...patch } }));
  }

  // ---- Accounts ----

  // Signs in to IMAP and SMTP with these settings without saving them: the
  // step "Verbindung testen".
  async testAccount(account: MailAccount): Promise<void> {
    const imap = await this.connectAccount(account);
    await imap.logout();
    const smtp = await connectSmtp({ relayUrl: defaultRelayUrl(), host: account.smtp.host, port: account.smtp.port });
    try {
      await this.smtpLogin(smtp, account);
    } finally {
      await smtp.quit().catch(() => undefined);
    }
  }

  async saveAccount(account: MailAccount) {
    if (this.shared.has(account.id)) await this.saveShared(account);
    else
      await this.update((c) => {
      const index = c.accounts.findIndex((a) => a.id === account.id);
      const accounts = [...c.accounts];
      if (index >= 0) accounts[index] = account;
      else accounts.push(account);
      return { ...c, accounts };
    });
    // New sign-in data: the old connection goes.
    this.dropClient(account.id);
    void this.refreshFolders(account.id).catch(() => undefined);
    this.restartWatching();
  }

  // Removes an account from Flowplan. A shared mailbox: its owner deletes
  // it for everyone, a member leaves it.
  async removeAccount(id: string) {
    const share = this.shared.get(id);
    if (share) {
      if (share.info.role === "owner") await sharesPost({ action: "delete", shareId: share.info.id });
      else await sharesPost({ action: "people.remove", shareId: share.info.id, userId: this.userId });
      this.shared.delete(id);
      this.publishShares();
    } else await this.update((c) => ({ ...c, accounts: c.accounts.filter((a) => a.id !== id) }));
    // Its settings go along.
    const { iconAccounts, collapsedFolders } = this.contents.settings;
    if (iconAccounts.includes(id) || Object.hasOwn(collapsedFolders, id))
      await this.update((c) => ({
        ...c,
        settings: { ...c.settings, iconAccounts: c.settings.iconAccounts.filter((a) => a !== id), collapsedFolders: withChosenFolders(c.settings.collapsedFolders, id, null) },
      }));
    await desktopMailWatch()?.disable(id).catch(() => undefined);
    // Not awaited: an app that does not answer must not hold this up.
    void appMailWatch()?.unwatch(id).catch(() => undefined);
    await this.endServerFetch(id);
    await this.forgetAccount(id);
  }
  // Fails without a connection: the next unlock switches it off.
  private async endServerFetch(id: string) {
    if (this.boot.fetch) await forgetServerFetch(id).catch(() => undefined);
  }
  // The account's connection, device cache and folders go.
  private async forgetAccount(id: string) {
    this.shared.delete(id);
    this.dropClient(id);
    const cache = await this.cacheFor(id).catch(() => null);
    await cache?.clear().catch(() => undefined);
    this.caches.delete(id);
    const folders = { ...this.snapshot.folders };
    delete folders[id];
    this.set({ folders });
    this.restartWatching();
  }

  // The OAuth tokens from "Mit Microsoft anmelden" (lib/mail/oauth.ts):
  // the access token stays in memory, the refresh token goes into the vault
  // with the account.
  rememberToken(accountId: string, tokens: TokenSet) {
    this.tokens.set(accountId, tokens);
  }

  private async accessToken(account: MailAccount): Promise<string> {
    if (account.auth.kind !== "oauth") throw new Error("not-oauth");
    const known = this.tokens.get(account.id);
    if (known && !needsRefresh(known)) return known.accessToken;
    const clientId = this.boot.oauth[account.auth.provider];
    if (!clientId) throw new Error("oauth-off");
    const fresh = await refreshAccessToken(account.auth.provider, { clientId, refreshToken: account.auth.refreshToken });
    this.tokens.set(account.id, fresh);
    if (fresh.refreshToken && fresh.refreshToken !== account.auth.refreshToken) {
      const refreshToken = fresh.refreshToken;
      if (this.shared.has(account.id) && account.auth.kind === "oauth") void this.saveShared({ ...account, auth: { ...account.auth, refreshToken } }).catch(() => undefined);
      else
        void this.update((c) => ({
        ...c,
        accounts: c.accounts.map((a) => (a.id === account.id && a.auth.kind === "oauth" ? { ...a, auth: { ...a.auth, refreshToken } } : a)),
      })).catch(() => undefined);
    }
    return fresh.accessToken;
  }

  private async connectAccount(account: MailAccount): Promise<ImapClient> {
    const client = await connectImap(
      { relayUrl: defaultRelayUrl(), host: account.imap.host },
      { onUpdate: (update) => this.onUpdate(account.id, update) },
    );
    try {
      if (!client.preauth) {
        if (account.auth.kind === "password") await client.login(account.imap.user || account.email, account.auth.password);
        else await client.authenticateXOAuth2(account.imap.user || account.email, await this.accessToken(account));
      }
      if (client.has("ENABLE") && client.has("UTF8=ACCEPT")) await client.enable(["UTF8=ACCEPT"]).catch(() => []);
      return client;
    } catch (error) {
      client.close();
      throw error;
    }
  }

  private async smtpLogin(smtp: Awaited<ReturnType<typeof connectSmtp>>, account: MailAccount) {
    const user = account.smtp.user || account.email;
    if (account.auth.kind === "password") await smtp.login(user, account.auth.password);
    else await smtp.authXOAuth2(user, await this.accessToken(account));
  }

  private imap(accountId: string): Promise<ImapClient> {
    const existing = this.clients.get(accountId);
    if (existing) return existing;
    const account = this.account(accountId);
    if (!account) return Promise.reject(new Error("no-account"));
    const generation = this.generation;
    this.setConnection(accountId, { state: "connecting" });
    const promise = this.connectAccount(account).then(
      (client) => {
        if (generation !== this.generation) {
          void client.logout();
          throw new Error("locked");
        }
        this.setConnection(accountId, { state: "ready" });
        return client;
      },
      (error) => {
        if (this.clients.get(accountId) === promise) this.clients.delete(accountId);
        this.setConnection(accountId, { state: "error", error });
        throw error;
      },
    );
    this.clients.set(accountId, promise);
    this.selected.set(accountId, null);
    return promise;
  }

  private dropClient(accountId: string) {
    const client = this.clients.get(accountId);
    this.clients.delete(accountId);
    this.selected.delete(accountId);
    void client?.then((c) => c.close()).catch(() => undefined);
  }

  // One command sequence of an account at a time (a SELECT of one must not
  // fall between another's SELECT and FETCH); `priority` (opening a message)
  // goes before the background work still waiting. A lost connection is
  // made again once.
  private exclusive<T>(accountId: string, work: (client: ImapClient) => Promise<T>, options: { priority?: boolean } = {}): Promise<T> {
    let queue = this.queues.get(accountId);
    if (!queue) this.queues.set(accountId, (queue = new CommandQueue()));
    const generation = this.generation;
    return queue.run(async () => {
      if (generation !== this.generation) throw new Error("locked");
      for (let attempt = 0; ; attempt++) {
        const client = await this.imap(accountId);
        try {
          return await work(client);
        } catch (error) {
          if (attempt === 0 && connectionLost(error) && generation === this.generation) {
            this.dropClient(accountId);
            continue;
          }
          if (connectionLost(error)) {
            this.dropClient(accountId);
            this.setConnection(accountId, { state: "error", error });
          }
          throw error;
        }
      }
    }, options);
  }

  private async ensureSelected(client: ImapClient, accountId: string, folder: string) {
    if (this.selected.get(accountId) === folder && client.selected?.path === folder) return client.selected;
    const status = await client.select(folder);
    this.selected.set(accountId, folder);
    // What changed while another folder (or none) was selected, nobody reported.
    this.dirty.add(listKey(accountId, folder));
    return status;
  }

  private async cacheFor(accountId: string): Promise<MailCache> {
    const known = this.caches.get(accountId);
    if (known) return known;
    if (!this.cacheKeys) throw new DecryptError();
    // IndexedDB, else (a private window that refuses it) memory only.
    this.backend ??= typeof indexedDB === "undefined" ? new MemoryBackend() : new IndexedDbBackend(CACHE_DB);
    const cache = await MailCache.open({ keys: this.cacheKeys, accountId, backend: this.backend });
    this.caches.set(accountId, cache);
    return cache;
  }

  private async clearDeviceCache() {
    for (const cache of this.caches.values()) await cache.clear().catch(() => undefined);
    this.caches.clear();
    try {
      await new Promise<void>((resolve) => {
        this.backend = null;
        // Every record is encrypted under a key that is gone now (and the
        // records of another person on this browser are only a cache).
        const request = indexedDB.deleteDatabase(CACHE_DB);
        request.onsuccess = request.onerror = request.onblocked = () => resolve();
      });
    } catch {}
  }

  // ---- Folders ----

  private listFolders(accountId: string) {
    return this.exclusive(accountId, async (client) => {
      const boxes = await client.list();
      const ordered = orderFolders(boxes);
      this.set({ folders: { ...this.snapshot.folders, [accountId]: ordered } });
      return ordered;
    });
  }
  async refreshFolders(accountId: string) {
    const ordered = await this.listFolders(accountId);
    // Unread counts: the special folders and up to 30 others, each STATUS
    // its own task, so opening a message need not wait for all of them.
    for (const folder of ordered.filter((f) => f.selectable).slice(0, 40)) {
      if (folder.use === "trash" || folder.use === "junk" || folder.use === "sent" || folder.use === "drafts" || folder.use === "all") continue;
      try {
        const status = await this.exclusive(accountId, (client) => client.status(folder.path));
        if (status.unseen !== null) this.setUnread(accountId, folder.path, status.unseen);
        if (folder.path === INBOX && status.uidNext && !this.lastSeenInbox.has(accountId)) this.lastSeenInbox.set(accountId, status.uidNext - 1);
      } catch (error) {
        // A folder that refuses STATUS keeps no number; a lost connection or
        // a lock ends the round.
        if (!(error instanceof ImapError && (error.status === "NO" || error.status === "BAD"))) break;
      }
    }
    return ordered;
  }

  folderOf(accountId: string, use: SpecialUse) {
    return folderWithUse(this.snapshot.folders[accountId] ?? [], use);
  }

  async createFolder(accountId: string, name: string) {
    await this.exclusive(accountId, (client) => client.create(client.encodeMailbox(name)));
    await this.refreshFolders(accountId);
  }

  // ---- Lists ----

  // Shows a folder (or the unified inbox): what the cache has at once, then
  // what the server has now.
  async openList(account: string, folder: string) {
    if (account === UNIFIED) return this.openUnified();
    this.viewing.set(account, folder);
    if (this.shared.has(account)) void this.loadTeam(account).catch(() => undefined);
    const key = listKey(account, folder);
    const current = this.snapshot.lists[key];
    if (!current) {
      const cache = await this.cacheFor(account);
      const cached = await cache.getEnvelopes(folder);
      this.setList(key, { envelopes: cached.slice(0, PAGE).map((e) => ({ ...e, account, folder })), loading: true, error: null, more: cached.length > PAGE });
    } else this.setList(key, { loading: true, error: null });
    try {
      await this.syncFolder(account, folder);
    } catch (error) {
      this.setList(key, { loading: false, error });
    }
  }

  private async openUnified() {
    for (const account of this.snapshot.accounts) this.viewing.set(account.id, INBOX);
    const lists = await Promise.all(
      this.snapshot.accounts.map(async (a) => ({ account: a.id, folder: INBOX, envelopes: await (await this.cacheFor(a.id)).getEnvelopes(INBOX) })),
    );
    this.setList(UNIFIED, { envelopes: this.withServerParts(mergeUnified(lists, this.limit(UNIFIED))), loading: true, error: null });
    const errors: unknown[] = [];
    await Promise.all(
      this.snapshot.accounts.map((a) =>
        this.syncFolder(a.id, INBOX).catch((error) => {
          errors.push(error);
        }),
      ),
    );
    await this.rebuildUnified();
    this.setList(UNIFIED, { loading: false, error: errors.length === this.snapshot.accounts.length && errors.length ? errors[0] : null });
  }

  // "All inboxes" shows the newest of every inbox: as many of each.
  private limit(key: string, folder?: string): number {
    return Math.max(this.limits.get(key) ?? PAGE, folder === INBOX && key !== UNIFIED ? this.limit(UNIFIED) : 0);
  }

  async loadMore(account: string, folder: string) {
    const key = listKey(account, folder);
    this.limits.set(key, this.limit(key, folder) + PAGE);
    if (account === UNIFIED) return this.openUnified();
    this.setList(key, { loading: true });
    try {
      await this.syncFolder(account, folder);
    } catch (error) {
      this.setList(key, { loading: false, error });
    }
  }

  private async rebuildUnified() {
    const lists = await Promise.all(
      this.snapshot.accounts.map(async (a) => ({ account: a.id, folder: INBOX, envelopes: await (await this.cacheFor(a.id)).getEnvelopes(INBOX) })),
    );
    const total = lists.reduce((n, l) => n + (this.exists.get(listKey(l.account, INBOX)) ?? l.envelopes.length), 0);
    const limit = this.limit(UNIFIED);
    this.setList(UNIFIED, { envelopes: this.withServerParts(mergeUnified(lists, limit)), more: total > limit });
  }

  // The server's conversation of each mail, where it answered UID THREAD,
  // and whether its preview is still to come.
  private withServerParts(envelopes: ListedEnvelope[]): ListedEnvelope[] {
    return envelopes.map((e) => {
      const key = listKey(e.account, e.folder);
      const thread = this.serverThreads.get(key)?.get(e.uid) ?? e.thread;
      const coming = (e.snippet === undefined && this.previewsComing.get(key)?.has(e.uid)) || undefined;
      return thread === e.thread && coming === e.coming ? e : { ...e, thread, coming };
    });
  }

  // The folder as the server has it: its newest mails (as many as the list
  // shows), those the cache lacks fetched, flags of the rest refreshed,
  // removed ones dropped. New unread mail in the inbox is announced. Done
  // once the list is right; conversations, the unread count and the
  // previews follow (`rest`, which never fails), each on its own, so that a
  // mail opened meanwhile need not wait for them.
  private syncFolder(account: string, folder: string): Promise<{ rest: Promise<void> }> {
    const key = listKey(account, folder);
    // One that has not begun yet sees all that this one would.
    const waiting = this.syncsWaiting.get(key);
    if (waiting) return waiting;
    const begun = () => {
      if (this.syncsWaiting.get(key) === sync) this.syncsWaiting.delete(key);
    };
    const sync: Promise<{ rest: Promise<void> }> = this.syncList(account, folder, begun).finally(begun);
    this.syncsWaiting.set(key, sync);
    return sync;
  }

  private async syncList(account: string, folder: string, begun: () => void) {
    const key = listKey(account, folder);
    const cache = await this.cacheFor(account);
    const generation = this.generation;
    const result = await this.exclusive(account, async (client) => {
      begun();
      const limit = this.limit(key, folder);
      const since = this.flagEdits.mark();
      const status = await this.ensureSelected(client, account, folder);
      // What is reported from here on may be missing in the answers below.
      this.dirty.delete(key);
      await cache.putSyncState(folder, { uidValidity: status.uidValidity ?? 0, uidNext: status.uidNext, syncedAt: Date.now() });
      const page = await client.newest(limit);
      const exists = client.selected?.exists ?? page.length;
      const cached = await cache.getEnvelopes(folder);
      // Cached ones from before these, seen with "Load older": still there?
      const there = new Set(page.map((m) => m.uid));
      const older = exists > page.length ? cached.map((e) => e.uid).filter((uid) => uid < (page[0]?.uid ?? Infinity)) : [];
      for (let i = 0; i < older.length; i += OLDER_CHUNK) for (const uid of await client.search({ uid: uidSet(older.slice(i, i + OLDER_CHUNK)) })) there.add(uid);
      const gone = cached.filter((e) => !there.has(e.uid)).map((e) => e.uid);
      if (gone.length) await cache.removeMessages(folder, gone);
      const known = new Map(cached.map((e) => [e.uid, e]));
      const missing = pageOf(page.filter((m) => !known.has(m.uid)).map((m) => m.uid), limit);
      const fresh: CachedEnvelope[] = [];
      const parts = new Map<number, TextPartInfo>();
      for (let i = 0; i < missing.length; i += FETCH_CHUNK) {
        for (const message of await client.fetchEnvelopes(uidSet(missing.slice(i, i + FETCH_CHUNK)), { bodyStructure: true, references: true })) {
          const part = message.bodyStructure && firstTextPart(message.bodyStructure);
          const envelope = toCachedEnvelope(message, part ? undefined : "");
          if (!envelope) continue;
          fresh.push(envelope);
          if (part) parts.set(envelope.uid, part);
        }
      }
      return { limit, since, exists, page, known, fresh, parts };
    });
    const { limit, since, exists, page, known, fresh, parts } = result;
    // A change made here meanwhile (marked read in the list, say) is newer
    // than what the server answered: it stays, in the cache and the list.
    const own = (uid: number, flags: string[]) => this.flagEdits.apply(key, since, uid, flags);
    if (fresh.length) await cache.putEnvelopes(folder, fresh.map((e) => ({ ...e, flags: own(e.uid, e.flags) })));
    const flagChanges = page
      .map(({ uid, flags }) => ({ uid, flags: own(uid, flags) }))
      .filter(({ uid, flags }) => known.has(uid) && [...flags].sort().join(" ") !== [...known.get(uid)!.flags].sort().join(" "));
    if (flagChanges.length) await cache.updateFlags(folder, flagChanges);
    this.exists.set(key, exists);
    const coming = this.previewsComing.get(key) ?? new Set();
    for (const uid of parts.keys()) coming.add(uid);
    this.previewsComing.set(key, coming);
    const envelopes = await cache.getEnvelopes(folder);
    const shown = new Set(page.map((m) => m.uid));
    const listed = this.withServerParts(envelopes.filter((e) => shown.has(e.uid)).map((e) => ({ ...e, account, folder, flags: own(e.uid, e.flags) })));
    this.setList(key, { envelopes: listed, loading: false, error: null, more: exists > limit });
    if (folder === INBOX) {
      this.announce(account, fresh);
      if (this.snapshot.lists[UNIFIED]) await this.rebuildUnified();
    }
    // One after the other, should the next sync be done before it.
    const rest = (this.syncRests.get(key) ?? Promise.resolve())
      .then(() => (generation === this.generation ? this.syncRest(account, folder, [...shown], parts) : undefined))
      .catch(() => undefined);
    this.syncRests.set(key, rest);
    return { rest };
  }

  private async syncRest(account: string, folder: string, uids: number[], parts: Map<number, TextPartInfo>) {
    const key = listKey(account, folder);
    const generation = this.generation;
    const step = async <T>(work: (client: ImapClient) => Promise<T>) => {
      const result = await this.exclusive(account, async (client) => {
        // Another folder was opened: this one is finished the next time.
        if (client.selected?.path !== folder && this.viewing.get(account) !== folder) throw new Error("left");
        await this.ensureSelected(client, account, folder);
        return work(client);
      });
      if (generation !== this.generation) throw new Error("locked");
      return result;
    };
    // Conversations as the server sees them (THREAD=REFERENCES only).
    const threads = uids.length ? await step((client) => client.thread(uidSet(uids)).catch((error) => (connectionLost(error) ? Promise.reject(error) : null))) : null;
    if (threads) {
      this.serverThreads.set(key, serverThreadIds(threads));
      this.complete(account, folder);
    }
    const counted = await step(async (client) => {
      const since = this.flagEdits.mark();
      return { since, unseen: client.selected?.exists ? await client.unseen() : 0 };
    });
    // With a change made here meanwhile, the count that went with it stays.
    if (!this.flagEdits.touched(key, counted.since)) this.setUnread(account, folder, counted.unseen);
    // The first characters of each text, also where they never came.
    const cache = await this.cacheFor(account);
    const shown = new Set(uids);
    const without = (await cache.getEnvelopes(folder)).filter((e) => shown.has(e.uid) && e.snippet === undefined).map((e) => e.uid);
    const unknown = without.filter((uid) => !parts.has(uid));
    for (let i = 0; i < unknown.length; i += FETCH_CHUNK)
      for (const { uid, bodyStructure } of await step((client) => client.fetch(uidSet(unknown.slice(i, i + FETCH_CHUNK)), ["BODYSTRUCTURE"]))) {
        const part = bodyStructure && firstTextPart(bodyStructure);
        if (uid && part) parts.set(uid, part);
      }
    const bySection = new Map<string, number[]>();
    for (const uid of without) {
      const section = parts.get(uid)?.section ?? "";
      bySection.set(section, [...(bySection.get(section) ?? []), uid]);
    }
    for (const [section, group] of bySection) {
      // Without a text (or refused by the server): no preview.
      const previews = new Map(group.map((uid) => [uid, ""]));
      if (section)
        for (const message of await step((client) => client.fetch(uidSet(group), [`BODY.PEEK[${section}]<0.${SNIPPET_BYTES}>`]).catch((error) => (connectionLost(error) ? Promise.reject(error) : [])))) {
          const bytes = Object.values(message.bodies)[0];
          if (message.uid && previews.has(message.uid) && bytes) previews.set(message.uid, snippetOf(decodePartial(bytes, parts.get(message.uid)!)));
        }
      await cache.updateSnippets(folder, previews);
      this.complete(account, folder, previews);
    }
  }

  // What came after the list: into the mails it shows by now.
  private complete(account: string, folder: string, previews = new Map<number, string>()) {
    const key = listKey(account, folder);
    for (const uid of previews.keys()) this.previewsComing.get(key)?.delete(uid);
    for (const at of folder === INBOX ? [key, UNIFIED] : [key]) {
      const shown = this.snapshot.lists[at]?.envelopes ?? [];
      const envelopes = this.withServerParts(shown.map((e) => (e.account === account && e.folder === folder && previews.has(e.uid) ? { ...e, snippet: previews.get(e.uid) } : e)));
      if (envelopes.some((e, i) => e !== shown[i])) this.setList(at, { envelopes });
    }
  }

  // New unread mail since the last look (not on the first sync after unlock).
  private announce(accountId: string, fresh: CachedEnvelope[]) {
    const top = Math.max(0, ...fresh.map((e) => e.uid));
    const before = this.lastSeenInbox.get(accountId);
    this.lastSeenInbox.set(accountId, Math.max(before ?? 0, top));
    if (before === undefined) return;
    const arrived = fresh.filter((e) => e.uid > before);
    if (arrived.length) for (const listener of this.arrivals) listener(accountId, arrived);
    const fresher = fresh.filter((e) => e.uid > before && isUnread(e));
    const account = this.account(accountId);
    if (fresher.length && account) this.onNewMail?.(account, fresher);
  }

  // ---- Messages ----

  // A message's parsed content: from memory or the device cache, else
  // fetched (with BODY.PEEK, so it stays unread until markRead) before the
  // background work waiting. A large message with attachments comes without
  // them (lib/mail/partial.ts, `omitted`); `full` asks for the whole one
  // (forwarding). Only whole messages go into the device cache, and they are
  // written there after the content is shown.
  async message(account: string, folder: string, uid: number, options: { full?: boolean } = {}): Promise<ParsedMail> {
    const id = `${account}\u0000${folder}\u0000${uid}`;
    const known = this.parsed.get(id);
    if (known && !(options.full && known.omitted?.length)) return known;
    const cache = await this.cacheFor(account);
    let raw = await cache.getBody(folder, uid);
    let omitted: OmittedAttachment[] = [];
    if (!raw) {
      const listed = this.listed(account, folder, uid);
      const read = await this.exclusive(
        account,
        async (client) => {
          await this.ensureSelected(client, account, folder);
          return fetchForReading(client, uid, { size: listed?.size, hasAttachments: listed?.hasAttachments, full: options.full });
        },
        { priority: true },
      );
      if (!read) throw new Error("gone");
      raw = read.raw;
      omitted = read.omitted;
      if (read.complete) void cache.putBody(folder, uid, read.raw).catch(() => undefined);
    }
    const parsed = await parseMessage(raw);
    if (omitted.length) parsed.omitted = omitted;
    this.parsed.delete(id);
    this.parsed.set(id, parsed);
    if (this.parsed.size > 20) this.parsed.delete(this.parsed.keys().next().value!);
    return parsed;
  }

  // What the lists in memory know of a message (size, attachments).
  private listed(account: string, folder: string, uid: number): ListedEnvelope | undefined {
    for (const list of Object.values(this.snapshot.lists)) {
      const found = list.envelopes.find((e) => e.account === account && e.folder === folder && e.uid === uid);
      if (found) return found;
    }
    return undefined;
  }

  // One attachment left out when a large message was opened, decoded. Each
  // piece of it is a task of its own: another mail opens in between.
  async attachment(account: string, folder: string, uid: number, attachment: OmittedAttachment, options: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}): Promise<Uint8Array> {
    const piece = (partial: [number, number]) =>
      this.exclusive(
        account,
        async (client) => {
          await this.ensureSelected(client, account, folder);
          return client.fetchBody(uid, { section: attachment.section, partial });
        },
        { priority: true },
      );
    const bytes = await fetchAttachment(piece, attachment, options);
    if (!bytes) throw new Error("gone");
    return bytes;
  }

  // One message's list entry, when the list does not show it (a link, an
  // older message): from the cache, else from the server.
  async envelope(account: string, folder: string, uid: number): Promise<ListedEnvelope | null> {
    const cache = await this.cacheFor(account);
    const cached = (await cache.getEnvelopes(folder)).find((e) => e.uid === uid);
    if (cached) return { ...cached, account, folder };
    const fetched = await this.exclusive(
      account,
      async (client) => {
        await this.ensureSelected(client, account, folder);
        return client.fetchEnvelopes(String(uid), { bodyStructure: true, references: true });
      },
      { priority: true },
    );
    const envelope = fetched[0] ? toCachedEnvelope(fetched[0]) : null;
    if (!envelope) return null;
    await cache.putEnvelopes(folder, [envelope]);
    return { ...envelope, account, folder };
  }

  // The raw message (for "Herunterladen" as .eml): from the device cache,
  // else the whole message from the server (a large one was opened without
  // its attachments).
  async raw(account: string, folder: string, uid: number) {
    const cache = await this.cacheFor(account);
    const cached = await cache.getBody(folder, uid);
    if (cached) return cached;
    const raw = await this.exclusive(
      account,
      async (client) => {
        await this.ensureSelected(client, account, folder);
        return client.fetchBody(uid);
      },
      { priority: true },
    );
    if (raw) void cache.putBody(folder, uid, raw).catch(() => undefined);
    return raw ?? null;
  }

  // Changes messages in the lists and logs it for the envelopes kept beside
  // them (lib/mail-app/envelope-changes.ts), so `change` may run again and
  // later. Returns how the log forgets it, when the server refused.
  private patchEnvelopes(account: string, folder: string, uids: number[], change: EnvelopeChange["change"]) {
    const set = new Set(uids);
    const lists: Record<string, ListState> = {};
    for (const [key, list] of Object.entries(this.snapshot.lists)) {
      if (key !== listKey(account, folder) && key !== UNIFIED) continue;
      lists[key] = {
        ...list,
        envelopes: list.envelopes.flatMap((e) => (e.account === account && e.folder === folder && set.has(e.uid) ? (change(e) ?? []) : [e])),
      };
    }
    const changes = logChange(this.snapshot.changes, { account, folder, uids: set, change });
    this.set({ lists: { ...this.snapshot.lists, ...lists }, changes });
    return () => this.set({ changes: takeBack(this.snapshot.changes, changes.seq) });
  }

  async setFlag(account: string, folder: string, uids: number[], flag: "\\Seen" | "\\Flagged" | "\\Answered", on: boolean) {
    if (!uids.length) return;
    const before = new Map<number, string[]>();
    for (const list of Object.values(this.snapshot.lists)) for (const e of list.envelopes) if (e.account === account && e.folder === folder && uids.includes(e.uid)) before.set(e.uid, e.flags);
    const edit = this.flagEdits.begin(listKey(account, folder), uids, flag, on);
    const undo = this.patchEnvelopes(account, folder, uids, (e) => ({ ...e, flags: withFlag(e.flags, flag, on) }));
    // The unread count follows the mails this changes, and back when refused.
    const turned = flag === "\\Seen" ? [...before.values()].filter((flags) => isUnread({ flags }) === on).length : 0;
    const count = (more: boolean) => {
      const unread = this.snapshot.unread[unreadKey(account, folder)];
      if (turned && unread !== undefined) this.setUnread(account, folder, Math.max(0, unread + (more ? turned : -turned)));
    };
    count(!on);
    try {
      await this.exclusive(account, async (client) => {
        await this.ensureSelected(client, account, folder);
        await client.store(uidSet(uids), on ? "+" : "-", [flag], { silent: true });
      });
      const cache = await this.cacheFor(account);
      // A message in no list (a search hit, an answered mail) keeps the flags the cache knows.
      const cached = new Map(uids.every((uid) => before.has(uid)) ? [] : (await cache.getEnvelopes(folder)).map((e) => [e.uid, e.flags]));
      await cache.updateFlags(folder, uids.map((uid) => ({ uid, flags: withFlag(before.get(uid) ?? cached.get(uid) ?? [], flag, on) })));
      edit.done();
    } catch (error) {
      edit.drop();
      undo();
      this.patchEnvelopes(account, folder, uids, (e) => ({ ...e, flags: before.get(e.uid) ?? e.flags }));
      count(on);
      throw error;
    }
  }

  // Moves messages to another folder (archive, trash, junk, a folder of
  // one's own). Returns where they are now, for moveBack.
  async move(account: string, folder: string, uids: number[], target: string): Promise<MovedMail | null> {
    if (!uids.length || target === folder) return null;
    let moved: MovedMail | null = null;
    const removed = uids.flatMap((uid) => this.listed(account, folder, uid) ?? []);
    const undo = this.patchEnvelopes(account, folder, uids, () => null);
    try {
      await this.exclusive(account, async (client) => {
        await this.ensureSelected(client, account, folder);
        const code = await client.move(uidSet(uids), target);
        moved = { account, from: folder, folder: target, ...copiedTo(code), messageIds: [...new Set(removed.map((e) => e.messageId?.trim()).filter((x): x is string => !!x))] };
      });
      const cache = await this.cacheFor(account);
      await cache.removeMessages(folder, uids);
      const held = this.exists.get(listKey(account, folder));
      if (held !== undefined) this.exists.set(listKey(account, folder), Math.max(0, held - uids.length));
      const unread = removed.filter(isUnread).length;
      if (unread) this.setUnread(account, folder, Math.max(0, (this.snapshot.unread[unreadKey(account, folder)] ?? 0) - unread));
      // The target's list is read again when it is opened.
      const targetKey = listKey(account, target);
      if (this.snapshot.lists[targetKey]) {
        const lists = { ...this.snapshot.lists };
        delete lists[targetKey];
        this.set({ lists });
      }
      return moved;
    } catch (error) {
      undo();
      await this.openList(account, folder).catch(() => undefined);
      throw error;
    }
  }

  // "Rückgängig" after a move: back into the folder they came from. By the
  // UIDs the server named, else found by their Message-ID. False when they
  // are not there any more.
  async moveBack({ account, from, folder, uids, uidValidity, messageIds }: MovedMail): Promise<boolean> {
    const found = await this.exclusive(
      account,
      async (client) => {
        await this.ensureSelected(client, account, folder);
        let at = uids.length && client.selected?.uidValidity === uidValidity ? await client.search({ uid: uidSet(uids) }) : [];
        if (!at.length) {
          const hits: number[] = [];
          for (const id of messageIds) hits.push(...(await client.search({ header: { name: "Message-ID", value: id } })).slice(-1));
          at = hits;
        }
        if (at.length) await client.move(uidSet(at), from);
        return at;
      },
      { priority: true },
    );
    if (!found.length) return false;
    await (await this.cacheFor(account)).removeMessages(folder, found);
    this.reloadList(account, folder);
    this.reloadList(account, from);
    this.set({ movedBack: this.snapshot.movedBack + 1 });
    return true;
  }

  // Whether deleting there is for good: in the trash, or without one. The
  // folders are read first when they are not known yet – a trash not heard
  // of must not make a deletion final.
  async removesForGood(account: string, folder: string): Promise<boolean> {
    if (!this.snapshot.folders[account]?.length) await this.listFolders(account);
    const trash = this.folderOf(account, "trash");
    return !trash || trash.path === folder;
  }

  // Delete: into the trash; in the trash (or without one) for good.
  async remove(account: string, folder: string, uids: number[]): Promise<MovedMail | null> {
    if (!uids.length) return null;
    if (!(await this.removesForGood(account, folder))) return this.move(account, folder, uids, this.folderOf(account, "trash")!.path);
    const undo = this.patchEnvelopes(account, folder, uids, () => null);
    try {
      await this.exclusive(account, async (client) => {
        await this.ensureSelected(client, account, folder);
        await client.store(uidSet(uids), "+", ["\\Deleted"], { silent: true });
        await client.expunge(uidSet(uids));
      });
    } catch (error) {
      undo();
      await this.openList(account, folder).catch(() => undefined);
      throw error;
    }
    await (await this.cacheFor(account)).removeMessages(folder, uids);
    return null;
  }

  // ---- Search ----

  // The cache's matches at once (onLocal), then the server's SEARCH in the
  // folder; envelopes the cache lacks are fetched.
  async search(account: string, folder: string, query: string, onLocal: (hits: ListedEnvelope[]) => void): Promise<ListedEnvelope[]> {
    const accounts = account === UNIFIED ? this.snapshot.accounts.map((a) => a.id) : [account];
    const local: ListedEnvelope[] = [];
    for (const id of accounts) {
      const cache = await this.cacheFor(id);
      for (const hit of await cache.search(query, { folder, limit: 100 })) local.push({ ...hit.envelope, account: id, folder: hit.folder });
    }
    local.sort((a, b) => b.date - a.date);
    onLocal(local);
    const found = new Map(local.map((e) => [envelopeKey(e), e]));
    for (const id of accounts) {
      const cache = await this.cacheFor(id);
      const fresh = await this.exclusive(id, async (client) => {
        await this.ensureSelected(client, id, folder);
        const uids = pageOf(await client.search({ text: query }), 100);
        const cached = new Map((await cache.getEnvelopes(folder)).map((e) => [e.uid, e]));
        const missing = uids.filter((uid) => !cached.has(uid));
        const fetched: CachedEnvelope[] = [];
        if (missing.length)
          for (const message of await client.fetchEnvelopes(uidSet(missing), { bodyStructure: true, references: true })) {
            const envelope = toCachedEnvelope(message);
            if (envelope) fetched.push(envelope);
          }
        return [...uids.flatMap((uid) => (cached.get(uid) ? [cached.get(uid)!] : [])), ...fetched];
      });
      for (const e of fresh) found.set(envelopeKey({ account: id, folder, uid: e.uid }), { ...e, account: id, folder });
    }
    return [...found.values()].sort((a, b) => b.date - a.date);
  }

  // ---- The mails with a person (a record's addresses, #1439) ----

  // Every unlocked mailbox (own and shared), live from the servers: the
  // mails from, to or cc one of these addresses in the inbox, Sent and the
  // archive (or, where there is one, the folder with all mail), newest
  // first, at most `limit`. Nothing of it leaves the browser; the answer is
  // kept in memory for a short while, so opening the record again does not
  // ask the servers again. `failed`: accounts that could not be searched.
  // `fresh`: ask the servers again ("Neu suchen").
  async contactMails(addresses: string[], limit = 30, fresh = false): Promise<{ envelopes: ListedEnvelope[]; failed: string[] }> {
    const wanted = [...new Set(addresses.map((a) => a.trim().toLowerCase()).filter((a) => a.includes("@")))].slice(0, 10).sort();
    if (!wanted.length || !this.unlocked) return { envelopes: [], failed: [] };
    const key = `${limit}\u0000${wanted.join("\u0000")}`;
    const known = this.contactHits.get(key);
    if (known && !fresh && Date.now() - known.at < 120_000) return known.result;
    // The Mail section and the History ask at once: one search.
    const running = this.contactRunning.get(key);
    if (running) return running;
    const search = this.searchContact(key, wanted, limit).finally(() => this.contactRunning.delete(key));
    this.contactRunning.set(key, search);
    return search;
  }
  private async searchContact(key: string, wanted: string[], limit: number): Promise<{ envelopes: ListedEnvelope[]; failed: string[] }> {
    const generation = this.generation;
    const anyOf = wanted.flatMap((a) => [{ from: a }, { to: a }, { cc: a }]);
    const found = new Map<string, ListedEnvelope>();
    const failed: string[] = [];
    for (const account of this.snapshot.accounts) {
      try {
        const folders = this.snapshot.folders[account.id] ?? (await this.refreshFolders(account.id));
        const all = folderWithUse(folders, "all");
        const paths = all ? [all.path] : [INBOX, folderWithUse(folders, "sent")?.path, folderWithUse(folders, "archive")?.path].filter((p): p is string => !!p);
        const cache = await this.cacheFor(account.id);
        for (const folder of [...new Set(paths)]) {
          const envelopes = await this.exclusive(account.id, async (client) => {
            await this.ensureSelected(client, account.id, folder);
            const uids = pageOf(await client.search({ anyOf }), limit);
            if (!uids.length) return [];
            const cached = new Map((await cache.getEnvelopes(folder)).map((e) => [e.uid, e]));
            const missing = uids.filter((uid) => !cached.has(uid));
            const fetched: CachedEnvelope[] = [];
            if (missing.length)
              for (const message of await client.fetchEnvelopes(uidSet(missing))) {
                const envelope = toCachedEnvelope(message);
                if (envelope) fetched.push(envelope);
              }
            return [...uids.flatMap((uid) => (cached.get(uid) ? [cached.get(uid)!] : [])), ...fetched];
          });
          for (const e of envelopes) {
            // The same mail in two folders (or a copy in Sent): once.
            const id = e.messageId ? `${account.id}\u0000${e.messageId}` : envelopeKey({ account: account.id, folder, uid: e.uid });
            if (!found.has(id)) found.set(id, { ...e, account: account.id, folder });
          }
        }
      } catch {
        failed.push(account.id);
      }
      if (generation !== this.generation) return { envelopes: [], failed: [] };
    }
    const result = { envelopes: [...found.values()].sort((a, b) => b.date - a.date).slice(0, limit), failed };
    if (this.contactHits.size > 50) this.contactHits.clear();
    this.contactHits.set(key, { at: Date.now(), result });
    return result;
  }

  // ---- Sending and drafts ----

  // Queues a mail: it goes after the undo time (Settings → Mail).
  send(job: SendJob) {
    const seconds = this.snapshot.settings.undoSeconds;
    return this.sendQueue.enqueue(job, seconds * 1000);
  }

  // Serial mail (#1441, components/mail/serial-mail-dialog.tsx): one mail
  // at once, without the undo window; a failure is thrown to the caller.
  // The copy goes to "Gesendet" as usual; the recipients are not added to
  // the recent addresses (one vault write per mail of a run would be too
  // many) and no list is reloaded.
  sendSerial(job: SendJob) {
    return this.sendNow(job, { serial: true });
  }
  // While a serial mail run goes on, the auto-lock waits (./background.ts):
  // nobody types while it sends. The returned function ends the hold.
  private holds = 0;
  get held() {
    return this.holds > 0;
  }
  hold() {
    this.holds++;
    let done = false;
    return () => {
      if (!done) this.holds--;
      done = true;
    };
  }

  private async sendNow(job: SendJob, options: { serial?: boolean; progress?: (done: number, total: number) => void } = {}) {
    const account = this.account(job.accountId);
    if (!account) throw new Error("no-account");
    const built = buildMessage({ ...job.message, date: new Date() });
    if (!built.envelope.to.length) throw new SmtpError("recipient", "No recipients");
    const smtp = await connectSmtp({ relayUrl: defaultRelayUrl(), host: account.smtp.host, port: account.smtp.port });
    try {
      await this.smtpLogin(smtp, account);
      const result = await smtp.send(built.envelope.from, built.envelope.to, built.raw, options.progress);
      if (!result.accepted.length) throw new SmtpError("recipient", result.rejected.map((r) => r.message).join("; ") || "Rejected");
    } finally {
      await smtp.quit().catch(() => undefined);
    }
    // After the mail went out: a copy in "Gesendet", the draft gone, the
    // original marked answered, the recipients remembered. Failures here
    // do not make the sent mail unsent.
    const sent = this.folderOf(account.id, "sent");
    if (sent && !account.sentSavedByServer)
      await this.exclusive(account.id, (client) => client.append(sent.path, built.raw, { flags: ["\\Seen"] })).catch(() => undefined);
    const draft = job.storing ? await job.storing : job.draft;
    if (draft) await this.discardDraft(account.id, draft).catch(() => undefined);
    if (job.answered) await this.setFlag(job.answered.account ?? account.id, job.answered.folder, [job.answered.uid], "\\Answered", true).catch(() => undefined);
    if (options.serial) return;
    const recipients: Address[] = [...(job.message.to ?? []), ...(job.message.cc ?? []), ...(job.message.bcc ?? [])].map((a) => ({ name: a.name ?? "", address: a.address }));
    void this.update((c) => ({ ...c, recents: rememberRecipients(c.recents, recipients) })).catch(() => undefined);
    if (sent && this.snapshot.lists[listKey(account.id, sent.path)]) void this.openList(account.id, sent.path).catch(() => undefined);
    this.contactHits.clear();
    for (const listener of this.sentListeners) listener(job, built.messageId);
    this.onSent?.(job);
  }

  // A draft in the account's Drafts folder (APPEND), with its Bcc kept for
  // opening it again; the previous version of the same draft is removed
  // once the new one is stored. Returns where it is now (null: stored, but
  // the server does not say where); throws when it is not stored.
  async saveDraft(accountId: string, message: OutgoingMessage, previous: { folder: string; uid: number } | null) {
    // Right after unlocking the folders may not be known yet; without this
    // the text would count as saved.
    if (!this.snapshot.folders[accountId]?.length) await this.listFolders(accountId);
    const drafts = this.folderOf(accountId, "drafts");
    if (!drafts) throw new Error(this.snapshot.folders[accountId]?.length ? "no-drafts" : "no-folders");
    const built = buildMessage({ ...message, date: new Date() }, { keepBcc: true });
    const appended = await this.exclusive(accountId, (client) => client.append(drafts.path, built.raw, { flags: ["\\Draft", "\\Seen"] }));
    if (previous) await this.discardDraft(accountId, previous).catch(() => undefined);
    const listed = this.snapshot.lists[listKey(accountId, drafts.path)];
    if (listed) void this.openList(accountId, drafts.path).catch(() => undefined);
    return appended ? { folder: drafts.path, uid: appended.uid } : null;
  }

  async discardDraft(accountId: string, draft: { folder: string; uid: number }) {
    await this.exclusive(accountId, async (client) => {
      await this.ensureSelected(client, accountId, draft.folder);
      await client.store(String(draft.uid), "+", ["\\Deleted"], { silent: true });
      await client.expunge(String(draft.uid));
    });
    await (await this.cacheFor(accountId)).removeMessages(draft.folder, [draft.uid]).catch(() => undefined);
    this.patchEnvelopes(accountId, draft.folder, [draft.uid], () => null);
  }

  ownAddresses() {
    return ownAddresses(this.snapshot.accounts);
  }

  // ---- For organising (components/mail/organise.ts) ----
  // Filter rules, sending later, snoozing and reminders work through these:
  // the same connections, queue and vault as everything else here.

  // New mail in an inbox since the last look (all of it, read or not).
  readonly arrivals = new Set<(accountId: string, envelopes: CachedEnvelope[]) => void>();
  // A mail went out (its Message-ID).
  readonly sentListeners = new Set<(job: SendJob, messageId: string) => void>();
  vaultContents(): MailVaultContents {
    return this.contents;
  }
  // One IMAP task of an account (in its queue), with `folder` selected first.
  imapTask<T>(accountId: string, folder: string | null, work: (client: ImapClient) => Promise<T>, options: { priority?: boolean } = {}): Promise<T> {
    return this.exclusive(
      accountId,
      async (client) => {
        if (folder) await this.ensureSelected(client, accountId, folder);
        return work(client);
      },
      options,
    );
  }
  cacheOf(accountId: string): Promise<MailCache> {
    return this.cacheFor(accountId);
  }
  // A list shown that a change elsewhere made stale is read again.
  // The folder shown now is synced; another one is read again when opened.
  reloadList(accountId: string, folder: string) {
    const key = listKey(accountId, folder);
    if (this.viewing.get(accountId) === folder && this.snapshot.lists[key]) void this.openList(accountId, folder).catch(() => undefined);
    else if (this.snapshot.lists[key]) {
      const lists = { ...this.snapshot.lists };
      delete lists[key];
      this.set({ lists });
    }
    if (folder === INBOX && this.snapshot.lists[UNIFIED] && this.viewing.get(accountId) === INBOX) void this.openUnified().catch(() => undefined);
  }
  // A whole message as it is (a mail sent later waits as a draft): SMTP to
  // exactly these recipients, then a copy in "Gesendet" unless the provider
  // files it and the answered mail marked – as sendNow does.
  async deliverRaw(accountId: string, raw: Uint8Array, envelope: { from: string; to: string[] }, answered: SendJob["answered"]) {
    const account = this.account(accountId);
    if (!account) throw new Error("no-account");
    if (!envelope.to.length) throw new SmtpError("recipient", "No recipients");
    const smtp = await connectSmtp({ relayUrl: defaultRelayUrl(), host: account.smtp.host, port: account.smtp.port });
    try {
      await this.smtpLogin(smtp, account);
      const result = await smtp.send(envelope.from, envelope.to, raw);
      if (!result.accepted.length) throw new SmtpError("recipient", result.rejected.map((r) => r.message).join("; ") || "Rejected");
    } finally {
      await smtp.quit().catch(() => undefined);
    }
    const sent = this.folderOf(account.id, "sent");
    if (sent && !account.sentSavedByServer) await this.exclusive(account.id, (client) => client.append(sent.path, raw, { flags: ["\\Seen"] })).catch(() => undefined);
    if (answered) await this.setFlag(answered.account ?? account.id, answered.folder, [answered.uid], "\\Answered", true).catch(() => undefined);
    if (sent) this.reloadList(account.id, sent.path);
  }

  // ---- Staying up to date ----

  private onUpdate(accountId: string, update: ImapUpdate) {
    const folder = this.selected.get(accountId);
    if (update.type === "exists" || update.type === "expunge" || update.type === "vanished") {
      if (folder) this.dirty.add(listKey(accountId, folder));
    } else if (update.type === "fetch" && update.message.uid && update.message.flags) {
      const uid = update.message.uid,
        flags = update.message.flags;
      if (folder) this.patchEnvelopes(accountId, folder, [uid], (e) => ({ ...e, flags }));
    }
  }

  private startWatching() {
    this.watchAbort?.abort();
    const abort = new AbortController();
    this.watchAbort = abort;
    for (const account of this.snapshot.accounts) void this.watch(account.id, this.generation, abort.signal);
  }
  private restartWatching() {
    if (this.unlocked) this.startWatching();
  }

  // While unlocked: IDLE in the folder the person looks at (else the
  // inbox); on news the folder is synced. Not in the inbox, the inbox is
  // asked with STATUS every two minutes, for the badge and notifications.
  private async watch(accountId: string, generation: number, signal: AbortSignal) {
    let failures = 0;
    while (generation === this.generation && !signal.aborted && this.account(accountId)) {
      try {
        const folder = this.viewing.get(accountId) ?? INBOX;
        const client = await this.exclusive(accountId, async (c) => {
          await this.ensureSelected(c, accountId, folder);
          return c;
        });
        // News that came with other commands first (new mail can arrive
        // while syncing, too).
        const key = listKey(accountId, folder);
        const news = async () => {
          for (let round = 0; round < 5 && this.dirty.delete(key); round++) await (await this.syncFolder(accountId, folder)).rest;
        };
        await news();
        // Still more: a pause, then on. IDLE would not tell of it again.
        if (this.dirty.has(key)) {
          await sleep(NEWS_PAUSE, signal);
          continue;
        }
        // Ends with news, also news that arrives between here and the
        // server's "+" (ImapClient counts it).
        await client.idle({ timeoutMs: folder === INBOX ? 20 * 60_000 : 2 * 60_000, returnOnUpdate: true, signal });
        if (signal.aborted || generation !== this.generation) return;
        await news();
        if (folder !== INBOX) await this.checkInbox(accountId);
        failures = 0;
      } catch {
        if (signal.aborted || generation !== this.generation) return;
        failures++;
        await sleep(Math.min(120_000, 2000 * 2 ** Math.min(failures, 6)), signal);
      }
    }
  }

  private async checkInbox(accountId: string) {
    const status = await this.exclusive(accountId, (client) => client.status(INBOX));
    if (status.unseen !== null) this.setUnread(accountId, INBOX, status.unseen);
    const seen = this.lastSeenInbox.get(accountId);
    if (status.uidNext && seen !== undefined && status.uidNext - 1 > seen) await (await this.syncFolder(accountId, INBOX)).rest;
  }

  // Pull to refresh, the "Aktualisieren" button.
  async refresh(account: string, folder: string) {
    if (account === UNIFIED) {
      await Promise.all(this.snapshot.accounts.map((a) => this.refreshFolders(a.id).catch(() => undefined)));
      return this.openUnified();
    }
    await this.refreshFolders(account).catch(() => undefined);
    return this.openList(account, folder);
  }
}

// ---- Helpers ----

// Everyone with access to a shared mailbox, by name, without repeats.
function membersOf(info: SharedMailboxInfo): MailSharePerson[] {
  const out = new Map<string, MailSharePerson>([[info.owner.userId, info.owner]]);
  for (const p of [...info.holders, ...info.pending, ...info.waiting, ...info.people]) if (!out.has(p.userId)) out.set(p.userId, { userId: p.userId, name: p.name });
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

type TextPartInfo = { section: string; encoding: string; charset: string; html: boolean };

// The first text/plain part (else text/html) of a BODYSTRUCTURE, not an
// attachment.
function firstTextPart(part: import("@/lib/mail/imap").BodyPart): TextPartInfo | null {
  const walk = (p: import("@/lib/mail/imap").BodyPart, html: boolean): TextPartInfo | null => {
    if (p.children.length) {
      for (const child of p.children) {
        const found = walk(child, html);
        if (found) return found;
      }
      return null;
    }
    if (p.disposition === "attachment") return null;
    const wanted = html ? "text/html" : "text/plain";
    if (p.type !== wanted) return null;
    return { section: p.part || "1", encoding: (p.encoding ?? "7bit").toLowerCase(), charset: (p.params.charset ?? "utf-8").toLowerCase(), html };
  };
  return walk(part, false) ?? walk(part, true);
}

// The start of a part, decoded as far as it goes.
function decodePartial(bytes: Uint8Array, part: TextPartInfo): string {
  let data = bytes;
  if (part.encoding === "base64") {
    const text = new TextDecoder("latin1").decode(bytes).replace(/[^A-Za-z0-9+/]/g, "");
    const usable = text.slice(0, text.length - (text.length % 4));
    try {
      const binary = atob(usable);
      data = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    } catch {
      return "";
    }
  } else if (part.encoding === "quoted-printable") {
    const text = new TextDecoder("latin1").decode(bytes).replace(/=\r?\n/g, "");
    const out: number[] = [];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "=" && /^[0-9A-F]{2}$/i.test(text.slice(i + 1, i + 3))) {
        out.push(parseInt(text.slice(i + 1, i + 3), 16));
        i += 2;
      } else out.push(text.charCodeAt(i) & 0xff);
    }
    data = new Uint8Array(out);
  }
  let decoded: string;
  try {
    decoded = new TextDecoder(part.charset, { fatal: false }).decode(data);
  } catch {
    decoded = new TextDecoder("utf-8").decode(data);
  }
  // HTML as text with the engine's scanner (tags, then entities, &amp; last).
  if (part.html) decoded = htmlToText(decoded);
  // A cut multi-byte character at the end.
  return decoded.replace(/\uFFFD$/, "");
}

function prfResult(credential: PublicKeyCredential): Uint8Array | null {
  const results = credential.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer | ArrayBufferView } } };
  const first = results.prf?.results?.first;
  if (!first) return null;
  return first instanceof ArrayBuffer ? new Uint8Array(first) : new Uint8Array(first.buffer, first.byteOffset, first.byteLength);
}
function bytesBase64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function base64UrlBytes(text: string) {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

// Whether passkeys with the PRF extension can work in this browser at all
// (the final answer comes from the authenticator). Not in the desktop app on
// a Mac: its window's Touch ID passkeys give no PRF output and it can't
// reach the iCloud Keychain (lib/app-biometric.ts has its own way there).
export const passkeysPossible = () => typeof window !== "undefined" && !desktopOnMac() && !!window.PublicKeyCredential && !!navigator.credentials;

let instance: MailRuntime | null = null;
// The one runtime of the signed-in person (a new one after a switch of
// account; the old one is locked first).
export function mailRuntime(boot: MailClientBoot, userId: string): MailRuntime {
  if (instance && instance.userId === userId) return instance;
  instance?.lock();
  instance = new MailRuntime(boot, userId);
  void instance.load();
  return instance;
}
export const currentMailRuntime = () => instance;
