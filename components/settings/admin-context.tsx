"use client";
// What the sections of the administration share: /api/admin in parts
// (loaded when a section that shows them opens; the previous answer shows
// meanwhile), commands with a reload of the open sections' parts, and errors.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { BuildInfo } from "@/lib/build-info";
import type { UpdateHint } from "@/lib/update-check";
import type { User } from "@/lib/types";
import type { MailFailures } from "@/lib/mail-failures";
import type { InstanceSettings } from "@/lib/instance-settings";
import type { starterSpaceStatus } from "@/lib/starter-content";
import type { feedbackFormChoices, feedbackStatus } from "@/lib/feedback-target";
import type { SsoGroupReport } from "@/lib/sso-group-report";
import type { sessionSettings } from "@/lib/session-policy";
type SessionSettings = Awaited<ReturnType<typeof sessionSettings>>;
import type { MarkdownExportStatus, SpaceGitOverview } from "../markdown-export-settings";
import type { EncryptionStatus } from "../encryption-settings";
import type { SsoMappingRow } from "../sso-mappings";
import { api } from "../ui";
import { RefreshSignal } from "../use-load";
import { adminOnlyAction } from "@/lib/admin-only-actions";
import type { GroupLimitsView, LimitSource } from "@/lib/user-limits";

export type AdminData = {
  users: User[];
  // pages without journal days; days counted apart (#49).
  workspaces: { id: string; name: string; members: number; pages: number; days?: number; owners: { id: string; name: string; email: string | null }[] }[];
  sessions: number;
  // Active sessions per account.
  userSessions?: Record<string, number>;
  audit: { id: string; name: string; action: string; resource_id: string; detail?: string | null; created_at: string }[];
  adminGroup: string;
  build?: BuildInfo;
  // A newer release than the running one (lib/update-check.ts), with this
  // administrator's "Später"; FLOWPLAN_UPDATE_CHECK=off switched the check off.
  update?: UpdateHint | null;
  updateCheckForcedOff?: boolean;
  // When GitHub was last asked (ms; null: never or off) – "Zuletzt geprüft".
  updateCheckedAt?: number | null;
  // How the instance is installed (lib/diagnostics.ts): the update hint's command.
  installMethod?: string;
  // APP_URL is plain http on another machine (lib/instance-https.ts).
  plainHttp?: boolean;
  // Calls reach Google's STUN server (lib/calls/turn.ts googleStunUsed).
  callsGoogleStun?: boolean;
  // The marketplace FLOWPLAN_MARKETPLACE_URL names; null: switched off there.
  marketplaceOrigin?: string | null;
  // The office server OFFICE_SERVER_URL names (#1664), "" switched off
  // there; null: the setting decides.
  officeServerFixed?: string | null;
  // The image library (#831, #1128, lib/image-library.ts): the chosen and
  // the used provider, and per key where it comes from and its last
  // characters, never the key.
  imageLibrary?: {
    enabled: boolean;
    choice: "auto" | "pexels" | "pixabay" | "openverse";
    provider: "pexels" | "pixabay" | "openverse" | null;
    keys: Record<"pexels" | "pixabay", ImageLibraryKeyView>;
    openverseCredentials: boolean;
  };
  userUsage?: {
    id: string;
    bytes: number;
    // Own workspaces (owner role) and every workspace the person is in.
    workspaces: number;
    memberOf?: string[];
    limits: {
      storageMb?: number | null;
      workspaces?: number | null;
      uploadMb?: number | null;
      // Transcription (#817).
      transcriptionMinutes?: number | null;
      recordingMaxMinutes?: number | null;
      liveTranscription?: boolean | null;
      // The media server for calls this person starts (lib/calls/route.ts).
      mediaServer?: boolean | null;
      // Public sharing (#819).
      publicMinAgeDays?: number | null;
      publicDaily?: number | null;
    };
    effective: { storageMb: number; workspaces: number; uploadMb: number; transcriptionMinutes?: number; recordingMaxMinutes?: number; liveTranscription?: boolean; mediaServer?: boolean; publicMinAgeDays?: number; publicDaily?: number };
    // Where each effective value comes from (lib/user-limits.ts).
    sources?: Partial<Record<"storageMb" | "workspaces" | "uploadMb" | "transcriptionMinutes" | "recordingMaxMinutes" | "liveTranscription" | "mediaServer" | "publicMinAgeDays" | "publicDaily", LimitSource>>;
    // Seconds of audio transcribed this calendar month (UTC, #817).
    transcriptionSeconds?: number;
  }[];
  // Limits per group (lib/user-limits.ts): the rules and the groups to choose from.
  groupLimits?: GroupLimitsView;
  oidcConfigured: boolean;
  // SSO groups mapped to workspaces (lib/sso-mappings.ts).
  ssoMappings?: SsoMappingRow[];
  workspaceGroups?: { id: string; workspace_id: string; name: string }[];
  metrics: {
    databaseBytes: number;
    uploadBytes: number;
    files: number;
    pages: number;
    trashedPages: number;
    journalDays?: number;
    rows: number;
    snapshots: number;
    pushPending: number;
    pushFailed: number;
    searchBacklog: number;
    reminders: number;
    demosActive: number;
    demosStarted: number;
    retentionDays: number;
    defaultQuotaMb: number;
    uptimeSeconds: number;
    node: string;
  };
  usage: { id: string; bytes: number; quotaMb: number | null; effectiveQuotaMb: number }[];
  settings: InstanceSettings;
  // Starter content for new accounts (#381, lib/starter-content.ts).
  starterSpaces?: { id: string; name: string; workspace: string }[];
  starter?: Awaited<ReturnType<typeof starterSpaceStatus>>;
  // "Feedback geht an" (#846, lib/feedback-target.ts).
  feedbackForms?: Awaited<ReturnType<typeof feedbackFormChoices>>;
  feedback?: Awaited<ReturnType<typeof feedbackStatus>>;
  // Effective session lifetimes (lib/session-policy.ts).
  sessionPolicy?: SessionSettings;
  localLogin?: boolean;
  // FLOWPLAN_EMERGENCY_ACCESS=off (#281): the switch cannot turn it on.
  emergencyForcedOff?: boolean;
  // FLOWPLAN_DEAD_MAN_SWITCH=off (#282): the switch cannot turn it on.
  deadManForcedOff?: boolean;
  // FLOWPLAN_INVITE_LINKS=off (#320): the switch cannot turn them on.
  inviteLinksForcedOff?: boolean;
  localAccounts?: Record<string, { admin: boolean; verified: boolean; passkeys: number; totp?: boolean; password?: boolean; invited?: boolean }>;
  // Unconfirmed addresses (#436, lib/unconfirmed-deletion.ts): which
  // accounts count, which this administrator may mark, the marked ones with
  // their day of deletion; available only while the instance sends e-mail.
  unconfirmed?: { available: boolean; ids: string[]; markable: string[]; marks: Record<string, number> };
  // Connected SSO identities (#101) and the accounts that sign in with LDAP.
  identities?: { user_id: string; id: string; issuer: string; email: string; created_at: number; last_used_at: number | null }[];
  ldapAccounts?: string[];
  // Accounts whose name comes from SCIM, LDAP or SSO (#975, lib/member-name.ts).
  managedNames?: Record<string, "scim" | "ldap" | "sso">;
  // Groups the SSO provider sent at each account's latest sign-in (#289).
  ssoGroups?: SsoGroupReport[];
  // Administrators of every kind of sign-in (lib/auth.ts adminUserIds).
  adminIds?: string[];
  // failed: given up and not acknowledged; resolved: acknowledged (#1208).
  mail: { configured: boolean; host: string | null; from: string | null; tlsServername?: string | null; tlsUnverified?: boolean; pending: number; failed: number; resolved?: number; sentWeek: number; lastError: string | null; failures?: MailFailures };
  markdownExport: MarkdownExportStatus;
  spaceGitExport: SpaceGitOverview;
  encryption: EncryptionStatus;
  backup: {
    enabled: boolean;
    hourly: boolean;
    encrypted: boolean;
    keep: number;
    target: "s3" | "local";
    last: { at: number; target: string; name: string; bytes: number; error: string | null; ms?: number } | null;
    // One going on right now (components/settings/admin/backup-run.tsx).
    run?: { id: string; startedAt: number; step: "prepare" | "upload" | "cleanup" | "sftp" } | null;
    // The additional SFTP target (lib/sftp-backup.ts).
    sftp?: { enabled: boolean; hostKey: string | null; last: { at: number; error: string | null } | null };
  };
  // Who may use AI when only selected people may (lib/ai/settings.ts).
  aiPolicy?: { access: "everyone" | "selected"; enabled: boolean; allowed: string[] };
  restorePending: { createdAt: string; users: number; workspaces: number; pages: number; files: number } | null;
};

export type AdminProps = {
  // `refresh: false`: no reload of the app's bootstrap afterwards (a
  // command that changes nothing the app shows, ADMIN_ONLY_ACTIONS).
  mutate: (b: Record<string, unknown>, options?: { refresh?: boolean }) => Promise<unknown>;
  onError: (s: string) => void;
};

// The parts of /api/admin (app/api/[...path]/handler.ts adminParts):
// "base" what every section reads (a few KB), "people" the accounts with
// their usage, sessions and sign-in methods (about 1 KB per account),
// "audit" the last changes. A section asks for what it shows; the answers
// are merged into one AdminData.
export type AdminView = "base" | "people" | "audit";
const BASE: readonly AdminView[] = ["base"];


type Ctx = AdminProps & {
  data: AdminData | null;
  // Why the parts that are missing did not come; null while they load.
  failed: unknown;
  // The parts loaded so far.
  have: ReadonlySet<AdminView>;
  // Loads the parts the open sections show again (after a change).
  load: () => Promise<void>;
  // "Aktualisieren" and "Erneut versuchen": the same, and what a section
  // loads on its own (components/use-load.ts).
  refresh: () => void;
  // A command, then a reload of the open sections' parts; the command's
  // result, undefined when it failed.
  act: (body: Record<string, unknown>) => Promise<unknown>;
  // Sections call this when they open (useAdminData does): the parts load
  // anew, unless an answer for them is on its way or just arrived.
  ensure: (...views: AdminView[]) => void;
  // A section that shows parts: they load again after a change (act).
  watch: (views: readonly AdminView[]) => () => void;
};

const AdminContext = createContext<Ctx | null>(null);
// An answer younger than this is not asked again by the next section that
// opens (several parts of one section open together; the screen asks as
// soon as the address names an instance section, the section again when it
// mounts).
const FRESH_MS = 2000;

// What was loaded, kept while the app runs (one administrator at a time):
// the merged parts, when each part arrived and the requests on their way.
// Settings opened again show the kept parts at once and load them anew in
// the background, instead of an empty outline; a part reloaded after a
// change updates what is kept.
type Kept = { userId: string; data: AdminData | null; have: Set<AdminView>; loadedAt: Map<AdminView, number>; pending: Map<AdminView, Promise<unknown>>; asked: number; shown: Map<AdminView, number> };
let kept: Kept | null = null;
function keptFor(userId: string): Kept {
  if (kept?.userId !== userId) kept = { userId, data: null, have: new Set(), loadedAt: new Map(), pending: new Map(), asked: 0, shown: new Map() };
  return kept;
}

export function AdminProvider({ children, mutate, onError, userId }: AdminProps & { userId: string; children: ReactNode }) {
  const store = keptFor(userId);
  const [data, setData] = useState<AdminData | null>(() => store.data);
  const [have, setHave] = useState<ReadonlySet<AdminView>>(() => new Set(store.have));
  const [failed, setFailed] = useState<unknown>(null);
  const [signal, setSignal] = useState(0);
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const watched = useRef(new Map<AdminView, number>());
  const fetchViews = useCallback(
    async (views: readonly AdminView[]) => {
      const own = keptFor(userId);
      const request = ++own.asked;
      // A newer request answered all of it already.
      const late = () => views.every((v) => (own.shown.get(v) ?? 0) > request);
      setFailed(null);
      const promise = api<Partial<AdminData>>(`/api/admin?view=${views.join(",")}`).then((answer) => {
        if (late()) return;
        const at = Date.now();
        for (const v of views) {
          own.shown.set(v, request);
          own.loadedAt.set(v, at);
          own.have.add(v);
        }
        own.data = { ...(own.data || {}), ...answer } as AdminData;
        setData(own.data);
        setHave((before) => (views.every((v) => before.has(v)) ? before : new Set([...before, ...views])));
      });
      const done = promise.then(() => null, (e: unknown) => e);
      for (const v of views) own.pending.set(v, done);
      void done.finally(() => {
        for (const v of views) if (own.pending.get(v) === done) own.pending.delete(v);
      });
      try {
        await promise;
      } catch (e) {
        if (late()) return;
        // With nothing to show, the section says so in its place (AdminPending).
        if (views.every((v) => own.have.has(v))) errorRef.current((e as Error).message);
        else setFailed(e);
      }
    },
    [userId],
  );
  const ensure = useCallback(
    (...asked: AdminView[]) => {
      const own = keptFor(userId);
      const now = Date.now();
      const views = asked.length ? asked : BASE;
      // Asked by another section of this or an earlier screen: show what
      // arrives (the kept parts show already).
      for (const v of views) {
        const on = own.pending.get(v);
        if (on)
          void on.then((error) => {
            setData(own.data);
            setHave(new Set(own.have));
            if (error && !own.have.has(v)) setFailed(error);
          });
      }
      const missing = views.filter((v) => !own.pending.has(v) && now - (own.loadedAt.get(v) ?? 0) >= FRESH_MS);
      if (missing.length) void fetchViews(missing);
    },
    [userId, fetchViews],
  );
  const watch = useCallback((views: readonly AdminView[]) => {
    for (const v of views) watched.current.set(v, (watched.current.get(v) || 0) + 1);
    return () => {
      for (const v of views) {
        const n = (watched.current.get(v) || 1) - 1;
        if (n) watched.current.set(v, n);
        else watched.current.delete(v);
      }
    };
  }, []);
  // What the open sections show; at least the base. A change made meanwhile
  // needs a new answer, not the one in flight.
  const openViews = () => [...new Set<AdminView>(["base", ...watched.current.keys()])];
  const load = useCallback(async () => {
    const views = openViews();
    await Promise.all(keptFor(userId).pending.values());
    await fetchViews(views);
  }, [userId, fetchViews]);
  const refresh = useCallback(() => {
    setSignal((n) => n + 1);
    // Sections with data of their own only need no /api/admin. No waiting
    // for a request on its way: it may be the one that hangs.
    if (watched.current.size) void fetchViews(openViews());
  }, [fetchViews]);
  const act = useCallback(
    async (b: Record<string, unknown>) => {
      try {
        const result = await mutate(b, adminOnlyAction(b) ? { refresh: false } : undefined);
        await load();
        return result;
      } catch (e) {
        errorRef.current((e as Error).message);
      }
    },
    [mutate, load],
  );
  const value = useMemo(() => ({ mutate, onError, data, failed, have, load, refresh, act, ensure, watch }), [mutate, onError, data, failed, have, load, refresh, act, ensure, watch]);
  return (
    <AdminContext.Provider value={value}>
      <RefreshSignal.Provider value={signal}>{children}</RefreshSignal.Provider>
    </AdminContext.Provider>
  );
}

export function useAdmin() {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error("useAdmin outside AdminProvider");
  return ctx;
}

// The administration's context, or null outside it (a person who is no
// administrator).
export const useAdminOrNull = () => useContext(AdminContext);

// /api/admin for a section, the parts it shows (default: the base): data is
// null until all of them have loaded (show <AdminPending/>); afterwards the
// previous answer shows while a new one loads.
export function useAdminData(...views: AdminView[]) {
  const ctx = useAdmin();
  const { ensure, watch, have } = ctx;
  const key = (views.length ? views : BASE).join(",");
  useEffect(() => {
    const parts = key.split(",") as AdminView[];
    const stop = watch(parts);
    ensure(...parts);
    return stop;
  }, [key, ensure, watch]);
  const ready = key.split(",").every((v) => have.has(v as AdminView));
  return ready ? ctx : { ...ctx, data: null };
}
export type ImageLibraryKeyView = { source: "stored" | "env" | null; hint: string; unreadable: boolean; envKey: boolean };
