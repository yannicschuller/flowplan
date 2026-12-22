"use client";
// What every section of the (user) settings needs: the bootstrap, saving,
// errors and – for workspace owners – the workspace's invitations, groups,
// grants and SSO mappings (/api/settings), loaded once for all sections.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ThemeChoice } from "@/lib/theme";
import type { Bootstrap } from "@/lib/types";
import { api } from "../ui";
import type { SsoMappingRow } from "../sso-mappings";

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
  // Invitation links for several people (#320, lib/invite-links.ts).
  inviteLinks?: InviteLinkRow[];
  inviteLinksEnabled?: boolean;
  // rights: the group permissions as JSON (#1318, "flowlets.create").
  groups: { id: string; name: string; rights?: string }[];
  groupMembers: { group_id: string; user_id: string }[];
  grants: { resource_id: string; user_id: string; group_id: string; role: string }[];
  // SSO groups mapped to membership and groups (lib/sso-mappings.ts).
  sso?: boolean;
  ssoMappings?: SsoMappingRow[];
  ssoSources?: { user_id: string; target: string; sso_group: string }[];
  // Members whose name this owner may not change, with why (#975,
  // lib/member-name.ts); the others' "Namen ändern …" is open.
  nameRefusals?: Record<string, "self" | "scim" | "ldap" | "sso" | "other_workspace">;
};

export type UserSettingsProps = {
  boot: Bootstrap;
  // `refresh: false`: no reload of the bootstrap afterwards.
  mutate: (b: Record<string, unknown>, options?: { refresh?: boolean }) => Promise<unknown>;
  // Failures only; confirmations go to showToast().
  onError: (s: string) => void;
  onRefresh: () => Promise<unknown>;
  onWorkspaceExit: (id: string | null) => Promise<unknown> | void;
  theme: ThemeChoice;
  setTheme: (choice: ThemeChoice) => void;
  // How a place of the history reads: the back button of a section opened
  // from another place names it (#775, components/settings/shell.tsx).
  describePlace?: (hash: string) => { title: string };
};

type Ctx = UserSettingsProps & {
  owner: boolean;
  // /api/settings of the workspace; null until loaded and for non-owners.
  workspace: WorkspaceSettingsData | null;
  reload: () => Promise<void>;
  // A workspace command, then a reload; false when it failed (the error is
  // shown already).
  act: (body: Record<string, unknown>) => Promise<boolean>;
};

const UserSettingsContext = createContext<Ctx | null>(null);

export function UserSettingsProvider({ children, ...props }: UserSettingsProps & { children: ReactNode }) {
  const { boot, mutate, onError, onRefresh, onWorkspaceExit, theme, setTheme, describePlace } = props;
  const owner = boot.workspace.role === "owner";
  const [workspace, setWorkspace] = useState<WorkspaceSettingsData | null>(null);
  const reload = useCallback(async () => {
    if (owner) setWorkspace(await api(`/api/settings?workspace=${boot.workspace.id}`));
  }, [owner, boot.workspace.id]);
  // The callbacks of the app may change identity on every render.
  const errorRef = useRef(onError);
  errorRef.current = onError;
  useEffect(() => {
    void reload().catch((e) => errorRef.current((e as Error).message));
  }, [reload]);
  const act = useCallback(
    async (b: Record<string, unknown>) => {
      try {
        await mutate({ workspaceId: boot.workspace.id, ...b });
        await reload();
        return true;
      } catch (e) {
        onError((e as Error).message);
        return false;
      }
    },
    [mutate, boot.workspace.id, reload, onError],
  );
  // One value per change, not per render: a render of the app above
  // re-renders no section that reads this.
  const value = useMemo(
    () => ({ boot, mutate, onError, onRefresh, onWorkspaceExit, theme, setTheme, describePlace, owner, workspace, reload, act }),
    [boot, mutate, onError, onRefresh, onWorkspaceExit, theme, setTheme, describePlace, owner, workspace, reload, act],
  );
  return <UserSettingsContext.Provider value={value}>{children}</UserSettingsContext.Provider>;
}

export function useUserSettings() {
  const ctx = useContext(UserSettingsContext);
  if (!ctx) throw new Error("useUserSettings outside UserSettingsProvider");
  return ctx;
}
