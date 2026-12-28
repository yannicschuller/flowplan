"use client";
// What every section of the (user) settings needs: the bootstrap, saving,
// errors and – for workspace owners – the workspace's invitations, groups,
// grants and SSO mappings (/api/settings), loaded once for all sections.
import { useCallback, createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { z } from "zod";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import type { ThemeChoice } from "@/modules/appearance/theme";
import type { Bootstrap } from "@/modules/shared/types";
import { redactSecrets } from "@/modules/platform/redact";
import { classifyError } from "@/modules/shared/error-kinds";
import { DONE_MS } from "@/modules/ui/confirmation";
import { useSaveState } from "@/modules/ui/ui/form-primitives";
import { api, ApiError, friendlyError, isOfflineNotice, offlineNotice, reportError } from "@/modules/ui/ui/ui";
import type { SsoMappingRow } from "@/modules/auth/ui/sso-mappings";

export function settingsError(cause: unknown) {
  if (isOfflineNotice(cause)) return offlineNotice();
  const { kind, detail } = classifyError(cause instanceof Error ? cause : null);
  if (cause instanceof ApiError && !cause.transient && cause.status >= 400 && cause.status < 500 && detail) {
    const token = cause.data?.token;
    const privateDetail = /https?:\/\/|\S+@\S+|[?&#](?:invite|share|code|token|key)=|(?:password|secret|token)\s*[:=]|fpscim_/i.test(detail);
    if (!privateDetail && !(token && detail.includes(String(token))) && redactSecrets(detail) === detail) return detail;
  }
  return friendlyError({ kind });
}

export function settingsHandler<Args extends unknown[], Result>(action: (...args: Args) => Promise<Result>, onError: (message: string) => void = reportError) {
  return (...args: Args) => {
    action(...args).catch((cause) => onError(settingsError(cause)));
  };
}

export function useSettingsSave(shown?: number) {
  const [status, run] = useSaveState(shown);
  const save = <T,>(write: () => Promise<T>) => run(async () => {
    try {
      return await write();
    } catch (cause) {
      throw new Error(settingsError(cause));
    }
  });
  return [status, settingsHandler(save), save] as const;
}
// … where a save button confirms it (#1844, useSaveButton of the form primitives).
export const useSettingsSaveButton = () => useSettingsSave(DONE_MS);

export type InviteLinkRow = {
  id: string;
  role: string;
  guest: boolean;
  uses: number;
  maxUses: number | null;
  usedUp: boolean;
  expiresAt: number;
  createdAt: number;
  creator: string | null;
  // Workspace groups whoever joins is added to (#861).
  groups?: { id: string; name: string }[];
  // Null when the link cannot be shown again (the secrets key changed).
  url: string | null;
};

export type WorkspaceSettingsData = {
  invites: { id: string; email: string; role: string; guest?: number; created_at?: number | null; inviter?: string | null; pages?: string[]; token?: string; groups?: { id: string; name: string }[] }[];
  // Invitation links for several people (#320, modules/workspaces/invite-links.ts).
  inviteLinks?: InviteLinkRow[];
  inviteLinksEnabled?: boolean;
  // rights: the group permissions as JSON (#1318, "flowlets.create").
  groups: { id: string; name: string; rights?: string }[];
  groupMembers: { group_id: string; user_id: string }[];
  grants: { resource_id: string; user_id: string; group_id: string; role: string }[];
  // SSO groups mapped to membership and groups (modules/auth/sso-mappings.ts).
  sso?: boolean;
  ssoMappings?: SsoMappingRow[];
  ssoSources?: { user_id: string; target: string; sso_group: string }[];
  // Members whose name this owner may not change, with why (#975,
  // modules/auth/member-name.ts); the others' "Namen ändern …" is open.
  nameRefusals?: Record<string, "self" | "scim" | "ldap" | "sso" | "other_workspace">;
};

export type UserSettingsProps = {
  boot: Bootstrap;
  // `refresh: false`: no reload of the bootstrap afterwards.
  mutate: (body: z.core.$loose["in"], options?: { refresh?: boolean }) => Promise<CommandAnswer>;
  // Failures only; confirmations go to showToast().
  onError: (s: string) => void;
  onRefresh: () => Promise<void>;
  onWorkspaceExit: (id: string | null) => Promise<void> | void;
  theme: ThemeChoice;
  setTheme: (choice: ThemeChoice) => void;
  // How a place of the history reads: the back button of a section opened
  // from another place names it (#775, modules/settings/ui/shell.tsx).
  describePlace: (hash: string) => { title: string };
};

export type SettingsCommand = Parameters<UserSettingsProps["mutate"]>[0];

type Ctx = UserSettingsProps & {
  owner: boolean;
  // /api/settings of the workspace; null until loaded and for non-owners.
  workspace: WorkspaceSettingsData | null;
  reload: () => Promise<void>;
  // A workspace command, then a reload; false when it failed (the error is
  // shown already).
  act: (body: SettingsCommand) => Promise<boolean>;
};

const UserSettingsContext = createContext<Ctx | null>(null);

type ProviderProps = UserSettingsProps & { children: ReactNode };

export function UserSettingsProvider(props: ProviderProps) {
  return <UserSettingsSession key={JSON.stringify([props.boot.user.id, props.boot.workspace.id])} {...props} />;
}

function UserSettingsSession({ children, ...props }: ProviderProps) {
  const { boot, mutate, onError, onRefresh, onWorkspaceExit, theme, setTheme, describePlace } = props;
  const owner = boot.workspace.role === "owner";
  const [workspace, setWorkspace] = useState<WorkspaceSettingsData | null>(null);
  const read = useCallback(async (signal?: AbortSignal) => {
    if (!owner) return null;
    return api<WorkspaceSettingsData>(`/api/settings?workspace=${boot.workspace.id}`, undefined, {}, signal);
  }, [owner, boot.workspace.id]);
  useAbortableTask(read, { onSuccess: setWorkspace, onError: (cause) => onError(settingsError(cause)) });
  const currentReadRef = useLiveRef(read);
  const reload = useCallback(async () => {
    if (!owner || currentReadRef.current !== read) return;
    const data = await read();
    if (currentReadRef.current === read) setWorkspace(data);
  }, [owner, read, currentReadRef]);
  const act = useCallback(async (b: SettingsCommand) => {
    try {
      await mutate({ workspaceId: boot.workspace.id, ...b });
      await reload();
      return true;
    } catch (e) {
      onError(settingsError(e));
      return false;
    }
  }, [mutate, boot.workspace.id, reload, onError]);
  // One value per change, not per render: a render of the app above
  // re-renders no section that reads this.
  const value = useMemo(
    () => ({ boot, mutate, onError, onRefresh, onWorkspaceExit, theme, setTheme, describePlace, owner, workspace: owner ? workspace : null, reload, act }),
    [boot, mutate, onError, onRefresh, onWorkspaceExit, theme, setTheme, describePlace, owner, workspace, reload, act],
  );
  return <UserSettingsContext.Provider value={value}>{children}</UserSettingsContext.Provider>;
}

export function useUserSettings() {
  const ctx = useContext(UserSettingsContext);
  if (!ctx) throw new Error("useUserSettings outside UserSettingsProvider");
  return ctx;
}
