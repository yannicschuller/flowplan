// Website icons beside mail (#1903) in the browser: which domain a row asks
// for, and the icons fetched from this Flowplan server (lib/mail-icons.ts),
// kept in memory until mail is locked. Off unless the person switched it on
// for the account (`iconAccounts` of the vault's settings).
import type { CachedAddress, CachedEnvelope } from "../mail/cache";
import type { FolderEntry } from "./inbox";
import { INBOX } from "./route";

// Whom a row stands for: who wrote it, in Sent and Drafts whom it goes to.
export function rowPerson(e: Pick<CachedEnvelope, "from" | "to">, folder: Pick<FolderEntry, "use"> | null): CachedAddress | null {
  return (folder?.use === "sent" || folder?.use === "drafts" ? e.to[0] : e.from[0]) ?? null;
}

// The domain to ask for, or null: never for spam, nor while the folder's
// kind is not known yet (only the inbox is always itself).
export function rowDomain(e: Pick<CachedEnvelope, "from" | "to"> & { folder: string }, folder: Pick<FolderEntry, "use"> | null): string | null {
  if (folder ? folder.use === "junk" : e.folder !== INBOX) return null;
  const domain = rowPerson(e, folder)?.address.split("@").pop()?.trim().toLowerCase() ?? "";
  return domain.includes(".") && domain.length <= 253 ? domain : null;
}

export function initialsOf(person: CachedAddress | null): string {
  const words = (person?.name?.trim() || person?.address || "").replace(/[^\p{L}\p{N}@\s]/gu, " ").split(/[@\s]+/).filter(Boolean);
  return words.slice(0, person?.name?.trim() ? 2 : 1).map((w) => [...w][0]).join("").toUpperCase() || "?";
}

type Answer = { icons: Record<string, string | null>; pending: string[] };
const BATCH = 25;
const TRIES = 4;
const AGAIN_MS = 3_000;
const FAILED_MS = 30_000;

export class SiteIcons {
  private icons = new Map<string, string | null>();
  private waiting = new Set<string>();
  private tries = new Map<string, number>();
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private busy = false;
  private round = 0;
  constructor(private ask: (domains: string[]) => Promise<Answer>) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  get = (domain: string | null) => (domain ? (this.icons.get(domain) ?? null) : null);

  want(domain: string) {
    if (this.icons.has(domain) || this.tries.has(domain)) return;
    this.tries.set(domain, 0);
    this.waiting.add(domain);
    this.soon(50);
  }
  // Locked, or switched off: nothing stays.
  clear() {
    this.round++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.busy = false;
    this.icons.clear();
    this.waiting.clear();
    this.tries.clear();
    for (const listener of this.listeners) listener();
  }

  private soon(ms: number) {
    if (this.busy || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.send();
    }, ms);
  }
  private async send() {
    const domains = [...this.waiting].slice(0, BATCH);
    if (!domains.length) return;
    const round = this.round;
    this.busy = true;
    for (const domain of domains) this.waiting.delete(domain);
    let answer: Answer | null = null;
    try {
      answer = await this.ask(domains);
    } catch {}
    if (round !== this.round) return;
    this.busy = false;
    for (const [domain, icon] of Object.entries(answer?.icons ?? {})) this.icons.set(domain, icon?.startsWith("data:image/png;base64,") ? icon : null);
    // Still on its way, or no answer: a few more times, then the initials stay.
    const again = (answer?.pending ?? domains).filter((domain) => {
      const tries = (this.tries.get(domain) ?? 0) + 1;
      this.tries.set(domain, tries);
      if (tries >= TRIES) this.icons.set(domain, null);
      return tries < TRIES;
    });
    for (const listener of this.listeners) listener();
    if (answer) {
      // The others need not wait for a slow website.
      if (again.length)
        setTimeout(() => {
          if (round !== this.round) return;
          for (const domain of again) this.waiting.add(domain);
          this.soon(0);
        }, AGAIN_MS);
      if (this.waiting.size) this.soon(50);
    } else {
      for (const domain of again) this.waiting.add(domain);
      if (this.waiting.size) this.soon(FAILED_MS);
    }
  }
}
