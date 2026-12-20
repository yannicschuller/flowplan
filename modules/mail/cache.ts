// The mail client's cache on the device: message lists, bodies and sync
// state, so folders open at once and search works offline. Everything is
// encrypted with AES-GCM under a key the UI derives from the person's mail
// passphrase (the server never has it): a fresh random IV per record, and
// the record's slot as additional data, so records cannot be swapped. The
// record names are HMACs, so not even folder names show in IndexedDB.
// IndexedDB in the browser; an in-memory backend for tests.
import { z } from "zod";
import { ownBuffer } from "./bytes";

export interface CacheBackend {
  get(key: string): Promise<Uint8Array | undefined>;
  put(key: string, value: Uint8Array): Promise<void>;
  delete(keys: string[]): Promise<void>;
  /** Every key starting with `prefix`. */
  keys(prefix: string): Promise<string[]>;
}

export class MemoryBackend implements CacheBackend {
  readonly records = new Map<string, Uint8Array>();
  async get(key: string) {
    return this.records.get(key);
  }
  async put(key: string, value: Uint8Array) {
    this.records.set(key, value);
  }
  async delete(keys: string[]) {
    for (const key of keys) this.records.delete(key);
  }
  async keys(prefix: string) {
    return [...this.records.keys()].filter((key) => key.startsWith(prefix));
  }
}

const STORE = "records";

/** IndexedDB, one object store of (key → encrypted bytes). */
export class IndexedDbBackend implements CacheBackend {
  private db: Promise<IDBDatabase>;

  constructor(name = "flowplan-mail") {
    this.db = new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  private async run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
    const db = await this.db;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async get(key: string) {
    const value = await this.run<unknown>("readonly", (store) => store.get(key));
    return value instanceof ArrayBuffer ? new Uint8Array(value) : value instanceof Uint8Array ? value : undefined;
  }

  async put(key: string, value: Uint8Array) {
    await this.run("readwrite", (store) => {
      store.put(value, key);
    });
  }

  async delete(keys: string[]) {
    if (!keys.length) return;
    await this.run("readwrite", (store) => {
      for (const key of keys) store.delete(key);
    });
  }

  async keys(prefix: string) {
    const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
    const keys = await this.run<IDBValidKey[]>("readonly", (store) => store.getAllKeys(range));
    return (keys ?? []).map(String);
  }

  /** Deletes the whole database (sign-out, "forget this device"). */
  static destroy(name = "flowplan-mail"): Promise<void> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }
}

/** The keys of one account's cache: encryption, and naming of records. */
export interface CacheKeys {
  /** AES-GCM, 256 bits, usages encrypt/decrypt. */
  enc: CryptoKey;
  /** HMAC-SHA-256, usage sign. */
  mac: CryptoKey;
}

/**
 * Derives the cache keys from key material the UI got from the mail
 * passphrase (e.g. PBKDF2/Argon2 output imported as an HKDF key). Neither
 * derived key can be exported.
 */
export async function deriveCacheKeys(material: CryptoKey, salt: Uint8Array): Promise<CacheKeys> {
  const info = (label: string) => new TextEncoder().encode(`flowplan-mail-cache/${label}`);
  const enc = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: ownBuffer(salt), info: info("enc") },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const mac = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: ownBuffer(salt), info: info("mac") },
    material,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"],
  );
  return { enc, mac };
}

export interface CachedAddress {
  name?: string;
  address: string;
}

/** One message in a folder's list. */
export interface CachedEnvelope {
  uid: number;
  messageId?: string | null;
  inReplyTo?: string | null;
  references?: string[];
  subject: string;
  from: CachedAddress[];
  to: CachedAddress[];
  cc?: CachedAddress[];
  /** ms since epoch. */
  date: number;
  flags: string[];
  size?: number;
  /** The first characters of the text, for the list and the local search. */
  snippet?: string;
  hasAttachments?: boolean;
}

export interface SyncState {
  uidValidity: number;
  uidNext?: number | null;
  /** CONDSTORE mod-sequence, as a decimal string. */
  highestModseq?: string | null;
  /** When the folder was last synchronised (ms). */
  syncedAt?: number;
}

interface FolderIndex {
  folders: string[];
}

// The shapes of the records, checked when read back.
const cachedAddress: z.ZodType<CachedAddress> = z.looseObject({ name: z.string().optional(), address: z.string() });
const cachedEnvelopes: z.ZodType<CachedEnvelope[]> = z.array(
  z.looseObject({
    uid: z.number(),
    messageId: z.string().nullable().optional(),
    inReplyTo: z.string().nullable().optional(),
    references: z.array(z.string()).optional(),
    subject: z.string(),
    from: z.array(cachedAddress),
    to: z.array(cachedAddress),
    cc: z.array(cachedAddress).optional(),
    date: z.number(),
    flags: z.array(z.string()),
    size: z.number().optional(),
    snippet: z.string().optional(),
    hasAttachments: z.boolean().optional(),
  }),
);
const syncState: z.ZodType<SyncState> = z.looseObject({
  uidValidity: z.number(),
  uidNext: z.number().nullable().optional(),
  highestModseq: z.string().nullable().optional(),
  syncedAt: z.number().optional(),
});
const folderIndex: z.ZodType<FolderIndex> = z.looseObject({ folders: z.array(z.string()) });
const uidList = z.array(z.number());

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const VERSION = 1;

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Lower case, accents removed, for matching. */
export function foldText(text: string): string {
  return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export class MailCache {
  private constructor(
    private readonly keys: CacheKeys,
    private readonly backend: CacheBackend,
    /** HMAC of the account id: every record of this account starts with it. */
    private readonly prefix: string,
  ) {}

  /** One account's cache. `accountId` is any stable id; it is stored only as an HMAC. */
  static async open(options: { keys: CacheKeys; accountId: string; backend?: CacheBackend }): Promise<MailCache> {
    const backend = options.backend ?? new IndexedDbBackend();
    const prefix = (await hmac(options.keys.mac, `account:${options.accountId}`)).slice(0, 32);
    return new MailCache(options.keys, backend, prefix);
  }

  private async slot(...parts: (string | number)[]): Promise<string> {
    return `${this.prefix}/${await hmac(this.keys.mac, JSON.stringify(parts))}`;
  }

  private async write<T>(slot: string, value: T): Promise<void> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = encoder.encode(JSON.stringify(value));
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(slot) }, this.keys.enc, plain));
    const record = new Uint8Array(1 + iv.length + cipher.length);
    record[0] = VERSION;
    record.set(iv, 1);
    record.set(cipher, 1 + iv.length);
    await this.backend.put(slot, record);
  }

  private async writeBytes(slot: string, bytes: Uint8Array): Promise<void> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(slot) }, this.keys.enc, ownBuffer(bytes)));
    const record = new Uint8Array(1 + iv.length + cipher.length);
    record[0] = VERSION;
    record.set(iv, 1);
    record.set(cipher, 13);
    await this.backend.put(slot, record);
  }

  /** The decrypted bytes of a record; undefined when missing, damaged, or from another key. */
  private async readBytes(slot: string): Promise<Uint8Array | undefined> {
    const record = await this.backend.get(slot);
    if (!record || record.length < 29 || record[0] !== VERSION) return undefined;
    try {
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: ownBuffer(record.subarray(1, 13)), additionalData: encoder.encode(slot) },
        this.keys.enc,
        ownBuffer(record.subarray(13)),
      );
      return new Uint8Array(plain);
    } catch {
      return undefined;
    }
  }

  /** A record as `schema` reads it; undefined when missing, damaged or of another shape. */
  private async read<T>(slot: string, schema: z.ZodType<T>): Promise<T | undefined> {
    const bytes = await this.readBytes(slot);
    if (!bytes) return undefined;
    let json;
    try {
      json = JSON.parse(decoder.decode(bytes));
    } catch {
      return undefined;
    }
    const parsed = schema.safeParse(json);
    return parsed.success ? parsed.data : undefined;
  }

  private async addFolder(folder: string) {
    const slot = await this.slot("folders");
    const index = (await this.read(slot, folderIndex)) ?? { folders: [] };
    if (!index.folders.includes(folder)) {
      index.folders.push(folder);
      await this.write(slot, index);
    }
  }

  /** The folders that have cached data. */
  async folders(): Promise<string[]> {
    return (await this.read(await this.slot("folders"), folderIndex))?.folders ?? [];
  }

  async getSyncState(folder: string): Promise<SyncState | undefined> {
    return this.read(await this.slot("sync", folder), syncState);
  }

  /**
   * Stores the folder's sync state. A changed UIDVALIDITY means the UIDs no
   * longer name the same messages: the folder's cache is dropped first.
   */
  async putSyncState(folder: string, state: SyncState): Promise<{ invalidated: boolean }> {
    const previous = await this.getSyncState(folder);
    let invalidated = false;
    if (previous && previous.uidValidity !== state.uidValidity) {
      await this.dropFolder(folder);
      invalidated = true;
    }
    await this.addFolder(folder);
    await this.write(await this.slot("sync", folder), state);
    return { invalidated };
  }

  async getEnvelopes(folder: string): Promise<CachedEnvelope[]> {
    return (await this.read(await this.slot("envelopes", folder), cachedEnvelopes)) ?? [];
  }

  /** Adds or replaces envelopes (by UID); `replaceAll` makes the list exactly these. */
  async putEnvelopes(folder: string, envelopes: CachedEnvelope[], options: { replaceAll?: boolean } = {}): Promise<void> {
    const slot = await this.slot("envelopes", folder);
    const byUid = new Map<number, CachedEnvelope>();
    if (!options.replaceAll) for (const envelope of (await this.read(slot, cachedEnvelopes)) ?? []) byUid.set(envelope.uid, envelope);
    for (const envelope of envelopes) byUid.set(envelope.uid, envelope);
    await this.addFolder(folder);
    await this.write(slot, [...byUid.values()].sort((a, b) => b.date - a.date));
  }

  /** Updates the flags of cached messages (after STORE or a server push). */
  async updateFlags(folder: string, changes: { uid: number; flags: string[] }[]): Promise<void> {
    const slot = await this.slot("envelopes", folder);
    const list = (await this.read(slot, cachedEnvelopes)) ?? [];
    const flags = new Map(changes.map((c) => [c.uid, c.flags]));
    let changed = false;
    for (const envelope of list) {
      const next = flags.get(envelope.uid);
      if (next) {
        envelope.flags = next;
        changed = true;
      }
    }
    if (changed) await this.write(slot, list);
  }

  /** Removes messages (expunged, moved away) with their bodies. */
  async removeMessages(folder: string, uids: number[]): Promise<void> {
    const gone = new Set(uids);
    const slot = await this.slot("envelopes", folder);
    const list = (await this.read(slot, cachedEnvelopes)) ?? [];
    await this.write(slot, list.filter((envelope) => !gone.has(envelope.uid)));
    const validity = (await this.getSyncState(folder))?.uidValidity ?? 0;
    await this.backend.delete(await Promise.all(uids.map((uid) => this.slot("body", folder, validity, uid))));
  }

  async getBody(folder: string, uid: number): Promise<Uint8Array | undefined> {
    const validity = (await this.getSyncState(folder))?.uidValidity ?? 0;
    return this.readBytes(await this.slot("body", folder, validity, uid));
  }

  /** Stores a message's raw bytes (encrypted). */
  async putBody(folder: string, uid: number, raw: Uint8Array): Promise<void> {
    const validity = (await this.getSyncState(folder))?.uidValidity ?? 0;
    await this.addFolder(folder);
    await this.writeBytes(await this.slot("body", folder, validity, uid), raw);
    const bodiesSlot = await this.slot("bodies", folder);
    const uids = (await this.read(bodiesSlot, uidList)) ?? [];
    if (!uids.includes(uid)) {
      uids.push(uid);
      await this.write(bodiesSlot, uids);
    }
  }

  /** Drops everything cached for one folder. */
  async dropFolder(folder: string): Promise<void> {
    const validity = (await this.getSyncState(folder))?.uidValidity ?? 0;
    const uids = (await this.read(await this.slot("bodies", folder), uidList)) ?? [];
    const slots = await Promise.all([
      this.slot("envelopes", folder),
      this.slot("bodies", folder),
      this.slot("sync", folder),
      ...uids.map((uid) => this.slot("body", folder, validity, uid)),
    ]);
    await this.backend.delete(slots);
  }

  /** Drops this account's whole cache. */
  async clear(): Promise<void> {
    await this.backend.delete(await this.backend.keys(`${this.prefix}/`));
  }

  /**
   * Local search over the cached envelopes (subject, people, snippet): every
   * word must match, case and accents ignored. Newest first.
   */
  async search(query: string, options: { folder?: string; limit?: number } = {}): Promise<{ folder: string; envelope: CachedEnvelope }[]> {
    const words = foldText(query).split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const folders = options.folder ? [options.folder] : await this.folders();
    const hits: { folder: string; envelope: CachedEnvelope }[] = [];
    for (const folder of folders) {
      for (const envelope of await this.getEnvelopes(folder)) {
        const people = [...envelope.from, ...envelope.to, ...(envelope.cc ?? [])].map((a) => `${a.name ?? ""} ${a.address}`).join(" ");
        const haystack = foldText(`${envelope.subject} ${people} ${envelope.snippet ?? ""}`);
        if (words.every((word) => haystack.includes(word))) hits.push({ folder, envelope });
      }
    }
    hits.sort((a, b) => b.envelope.date - a.envelope.date);
    return hits.slice(0, options.limit ?? 200);
  }
}

async function hmac(key: CryptoKey, text: string): Promise<string> {
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
}
