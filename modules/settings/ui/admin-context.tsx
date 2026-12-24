"use client";
// What the sections of the administration share: /api/admin in parts
// (loaded when a section that shows them opens; the previous answer shows
// meanwhile), commands with a reload of the open sections' parts, and errors.
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { errorMessage } from "@/modules/platform/error-message";
import type { UserSettingsProps } from "./user-context";
import type { BuildInfo } from "@/modules/platform/build-info";
import type { UpdateHint } from "@/modules/admin/update-check";
import type { User } from "@/modules/shared/types";
import type { MailFailures } from "@/modules/notifications/mail-failures";
import type { InstanceSettings } from "@/modules/instance/instance-settings";
import type { starterSpaceStatus } from "@/modules/workspaces/starter-content";
import type { feedbackFormChoices, feedbackStatus } from "@/modules/admin-console/feedback-target";
import type { SsoGroupReport } from "@/modules/auth/sso-group-report";
import type { sessionSettings } from "@/modules/auth/session-policy";
type SessionSettings = Awaited<ReturnType<typeof sessionSettings>>;
import type { MarkdownExportStatus, SpaceGitOverview } from "@/modules/import-export/ui/markdown-export-settings";
import type { EncryptionStatus } from "@/modules/admin/ui/encryption-settings";
import type { SsoMappingRow } from "@/modules/auth/ui/sso-mappings";
import { api } from "@/modules/ui/ui/ui";
import { adminOnlyAction } from "@/modules/settings/admin-only-actions";
import type { GroupLimitsView, LimitSource } from "@/modules/admin/user-limits";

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
  // A newer release than the running one (modules/admin/update-check.ts), with this
  // administrator's "Später"; FLOWPLAN_UPDATE_CHECK=off switched the check off.
  update?: UpdateHint | null;
  updateCheckForcedOff?: boolean;
  // When GitHub was last asked (ms; null: never or off) – "Zuletzt geprüft".
  updateCheckedAt?: number | null;
  // How the instance is installed (modules/admin/diagnostics.ts): the update hint's command.
  installMethod?: string;
  // APP_URL is plain http on another machine (modules/platform/instance-https.ts).
  plainHttp?: boolean;
  // Calls reach Google's STUN server (modules/instance/turn.ts googleStunUsed).
  callsGoogleStun?: boolean;
  // The marketplace FLOWPLAN_MARKETPLACE_URL names; null: switched off there.
  marketplaceOrigin?: string | null;
  // The office server OFFICE_SERVER_URL names (#1664), "" switched off
  // there; null: the setting decides.
  officeServerFixed?: string | null;
  // The image library (#831, #1128, modules/files/image-library.ts): the chosen and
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
      // The media server for calls this person starts (modules/calls/route.ts).
      mediaServer?: boolean | null;
      // Public sharing (#819).
      publicMinAgeDays?: number | null;
      publicDaily?: number | null;
    };
    effective: { storageMb: number; workspaces: number; uploadMb: number; transcriptionMinutes?: number; recordingMaxMinutes?: number; liveTranscription?: boolean; mediaServer?: boolean; publicMinAgeDays?: number; publicDaily?: number };
    // Where each effective value comes from (modules/admin/user-limits.ts).
    sources?: Partial<Record<"storageMb" | "workspaces" | "uploadMb" | "transcriptionMinutes" | "recordingMaxMinutes" | "liveTranscription" | "mediaServer" | "publicMinAgeDays" | "publicDaily", LimitSource>>;
    // Seconds of audio transcribed this calendar month (UTC, #817).
    transcriptionSeconds?: number;
  }[];
  // Limits per group (modules/admin/user-limits.ts): the rules and the groups to choose from.
  groupLimits?: GroupLimitsView;
  oidcConfigured: boolean;
  // SSO groups mapped to workspaces (modules/auth/sso-mappings.ts).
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
  // Starter content for new accounts (#381, modules/workspaces/starter-content.ts).
  starterSpaces?: { id: string; name: string; workspace: string }[];
  starter?: Awaited<ReturnType<typeof starterSpaceStatus>>;
  // "Feedback geht an" (#846, modules/admin-console/feedback-target.ts).
  feedbackForms?: Awaited<ReturnType<typeof feedbackFormChoices>>;
  feedback?: Awaited<ReturnType<typeof feedbackStatus>>;
  // Effective session lifetimes (modules/auth/session-policy.ts).
  sessionPolicy?: SessionSettings;
  localLogin?: boolean;
  // FLOWPLAN_EMERGENCY_ACCESS=off (#281): the switch cannot turn it on.
  emergencyForcedOff?: boolean;
  // FLOWPLAN_DEAD_MAN_SWITCH=off (#282): the switch cannot turn it on.
  deadManForcedOff?: boolean;
  // FLOWPLAN_INVITE_LINKS=off (#320): the switch cannot turn them on.
  inviteLinksForcedOff?: boolean;
  localAccounts?: Record<string, { admin: boolean; verified: boolean; passkeys: number; totp?: boolean; password?: boolean; invited?: boolean }>;
  // Unconfirmed addresses (#436, modules/auth/unconfirmed-deletion.ts): which
  // accounts count, which this administrator may mark, the marked ones with
  // their day of deletion; available only while the instance sends e-mail.
  unconfirmed?: { available: boolean; ids: string[]; markable: string[]; marks: Record<string, number> };
  // Connected SSO identities (#101) and the accounts that sign in with LDAP.
  identities?: { user_id: string; id: string; issuer: string; email: string; created_at: number; last_used_at: number | null }[];
  ldapAccounts?: string[];
  // Accounts whose name comes from SCIM, LDAP or SSO (#975, modules/auth/member-name.ts).
  managedNames?: Record<string, "scim" | "ldap" | "sso">;
  // Groups the SSO provider sent at each account's latest sign-in (#289).
  ssoGroups?: SsoGroupReport[];
  // Administrators of every kind of sign-in (modules/auth/auth.ts adminUserIds).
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
    // The additional SFTP target (modules/admin/sftp-backup.ts).
    sftp?: { enabled: boolean; hostKey: string | null; last: { at: number; error: string | null } | null };
  };
  // Who may use AI when only selected people may (modules/ai/settings.ts).
  aiPolicy?: { access: "everyone" | "selected"; enabled: boolean; allowed: string[] };
  restorePending: { createdAt: string; users: number; workspaces: number; pages: number; files: number } | null;
};

export type AdminProps = Pick<UserSettingsProps, "mutate" | "onError">;

// The parts of /api/admin (app/api/[...path]/handler.ts adminParts):
// "base" what every section reads (a few KB), "people" the accounts with
// their usage, sessions and sign-in methods (about 1 KB per account),
// "audit" the last changes. A section asks for what it shows; the answers
// are merged into one AdminData.
const ADMIN_VIEWS = ["base", "people", "audit"] as const;
export type AdminView = (typeof ADMIN_VIEWS)[number];
const BASE: readonly AdminView[] = ["base"];


type Ctx = AdminProps & {
  data: AdminData | null;
  // The parts loaded so far.
  have: ReadonlySet<AdminView>;
  // Loads the parts the open sections show again (after a change, or the
  // refresh button).
  load: () => Promise<void>;
  // A command, then a reload of the open sections' parts; the command's
  // result, undefined when it failed.
  act: (body: Parameters<AdminProps["mutate"]>[0]) => ReturnType<AdminProps["mutate"]>;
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
type Kept = { userId: string; data: AdminData | null; have: Set<AdminView>; loadedAt: Map<AdminView, number>; pending: Map<AdminView, Promise<void>> };
let kept: Kept | null = null;
function keptFor(userId: string): Kept {
  if (kept?.userId !== userId) kept = { userId, data: null, have: new Set(), loadedAt: new Map(), pending: new Map() };
  return kept;
}

export function AdminProvider({ children, mutate, onError, userId }: AdminProps & { userId: string; children: ReactNode }) {
  const [store] = useState(() => keptFor(userId));
  const [data, setData] = useState<AdminData | null>(() => store.data);
  const [have, setHave] = useState<ReadonlySet<AdminView>>(() => new Set(store.have));
  const errorRef = useLiveRef(onError);
  const watched = useRef(new Map<AdminView, number>());
  const fetchViews = useCallback(
    async (views: readonly AdminView[]) => {
      const own = keptFor(userId);
      const read = async () => {
        // The answer holds the asked parts only; what is missing shows as
        // not loaded (`have`), never as empty.
        const answer = await api<AdminData>(`/api/admin?view=${views.join(",")}`);
        const at = Date.now();
        for (const v of views) {
          own.loadedAt.set(v, at);
          own.have.add(v);
        }
        own.data = { ...own.data, ...answer };
        setData(own.data);
        setHave((before) => (views.every((v) => before.has(v)) ? before : new Set([...before, ...views])));
      };
      const promise = read();
      const done = Promise.allSettled([promise]).then(() => {});
      for (const v of views) own.pending.set(v, done);
      const settled = () => {
        for (const v of views) if (own.pending.get(v) === done) own.pending.delete(v);
      };
      try {
        await promise;
      } catch (e) {
        errorRef.current?.(errorMessage(e) ?? "");
      } finally {
        settled();
      }
    },
    [userId, errorRef],
  );
  const ensure = useCallback(
    (...asked: AdminView[]) => {
      const own = keptFor(userId);
      const now = Date.now();
      const views = asked.length ? asked : BASE;
      const show = () => {
        setData(own.data);
        setHave(new Set(own.have));
      };
      // Asked by another section of this or an earlier screen: show what
      // arrives (the kept parts show already).
      for (const v of views) own.pending.get(v)?.then(show).catch(console.error);
      const missing = views.filter((v) => !own.pending.has(v) && now - (own.loadedAt.get(v) ?? 0) >= FRESH_MS);
      if (missing.length) fetchViews(missing).catch(console.error);
    },
    [userId, fetchViews],
  );
  const watch = useCallback((views: readonly AdminView[]) => {
    const counts = watched.current;
    for (const v of views) counts.set(v, (counts.get(v) || 0) + 1);
    return () => {
      for (const v of views) {
        const n = (counts.get(v) || 1) - 1;
        if (n) counts.set(v, n);
        else counts.delete(v);
      }
    };
  }, []);
  // What the open sections show; at least the base. A change made meanwhile
  // needs a new answer, not the one in flight.
  const load = useCallback(async () => {
    // The parts of sections not open now are old too: asked again when they open.
    const own = keptFor(userId);
    own.loadedAt.clear();
    await Promise.all(own.pending.values());
    own.loadedAt.clear();
    await fetchViews([...new Set<AdminView>(["base", ...watched.current.keys()])]);
  }, [userId, fetchViews]);
  const act = useCallback<Ctx["act"]>(
    async (b) => {
      try {
        const result = await mutate(b, adminOnlyAction(b) ? { refresh: false } : undefined);
        await load();
        return result;
      } catch (e) {
        errorRef.current?.(errorMessage(e) ?? "");
      }
    },
    [mutate, load, errorRef],
  );
  const value = useMemo(() => ({ mutate, onError, data, have, load, act, ensure, watch }), [mutate, onError, data, have, load, act, ensure, watch]);
  return <AdminContext.Provider value={value}>{children}</AdminContext.Provider>;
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
// null until all of them have loaded (show <AdminLoading/>); afterwards the
// previous answer shows while a new one loads.
export function useAdminData(...views: AdminView[]) {
  const ctx = useAdmin();
  const { ensure, watch, have } = ctx;
  const key = (views.length ? views : BASE).join(",");
  useSubscription(() => {
    const parts = ADMIN_VIEWS.filter((v) => key.split(",").includes(v));
    const stop = watch(parts);
    ensure(...parts);
    return stop;
  }, [key, ensure, watch]);
  const ready = (views.length ? views : BASE).every((v) => have.has(v));
  return ready ? ctx : { ...ctx, data: null };
}
export type ImageLibraryKeyView = { source: "stored" | "env" | null; hint: string; unreadable: boolean; envKey: boolean };
