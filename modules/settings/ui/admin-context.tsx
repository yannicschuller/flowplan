"use client";
// What the sections of the administration share: /api/admin (loaded when a
// section that needs it opens; the previous answer shows meanwhile),
// commands with a reload, and errors.
import { createContext, useContext, useState, type ReactNode } from "react";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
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

type Ctx = AdminProps & {
  data: AdminData | null;
  // Loads /api/admin again (after a change, or the refresh button).
  load: () => Promise<void>;
  // A command, then a reload; the command's result, undefined when it failed.
  act: AdminProps["mutate"];
  // Sections that need /api/admin call this when they open (useAdminData does).
  ensure: () => void;
};

const AdminContext = createContext<Ctx | null>(null);

export function AdminProvider({ children, mutate, onError }: AdminProps & { children: ReactNode }) {
  const [data, setData] = useState<AdminData | null>(null);
  const errorRef = useLiveRef(onError);
  const load = async () => {
    try {
      setData(await api("/api/admin"));
    } catch (e) {
      errorRef.current?.(errorMessage(e) ?? "");
    }
  };
  // A section that opens shows what was loaded before and fetches anew
  // (changes made in another section or by another admin).
  const ensure = () => {
    load().catch((e) => errorRef.current?.(errorMessage(e) ?? ""));
  };
  const act: AdminProps["mutate"] = async (b) => {
    try {
      const result = await mutate(b);
      await load();
      return result;
    } catch (e) {
      errorRef.current?.(errorMessage(e) ?? "");
    }
  };
  return <AdminContext.Provider value={{ mutate, onError, data, load, act, ensure }}>{children}</AdminContext.Provider>;
}

export function useAdmin() {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error("useAdmin outside AdminProvider");
  return ctx;
}

// /api/admin for a section: null while it loads (show <AdminLoading/>).
export function useAdminData() {
  const ctx = useAdmin();
  useAbortableTask(ctx.load, { onError: (e) => ctx.onError(e.message) });
  return ctx;
}
export type ImageLibraryKeyView = { source: "stored" | "env" | null; hint: string; unreadable: boolean; envKey: boolean };
