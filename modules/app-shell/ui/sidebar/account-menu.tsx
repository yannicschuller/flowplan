import { useRef, type Dispatch, type SetStateAction, type ReactNode } from "react";
import { TrashPopover } from "@/modules/documents/ui/trash-popover";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";
import type { Bootstrap } from "@/modules/shared/types";
import { type SidebarTool, SidebarToolRow, SidebarToolsPopover } from "../sidebar-tools";
import type { useT } from "@/modules/i18n/ui/i18n";
import { type useProfileSwitcherWay, openProfileSwitcher } from "@/modules/ui/native-app";
import type { Screen } from "../screen";
import { type Icon, ArrowSquareOut, CaretDown, Plus, ArrowsLeftRight, GearSix, SignOut, UserPlus } from "@phosphor-icons/react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { WorkspaceIcon } from "@/modules/workspaces/ui/workspace-icon";
import { HeldKeyBadge } from "../held-keys";
import { workspaceNumber } from "@/modules/app-shell/workspace-shortcuts";
import { Avatar } from "@/modules/ui/ui/ui";
import { WorkspaceMenuList } from "../workspace-menu-list";
import { isMacPlatform } from "@/modules/ui/keymap";
import { runWorkspaceAction } from "../background-tasks";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import type { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
// An entry of the account's part of the menu (modules/app-shell/ui/sidebar/use-sidebar-model.tsx):
// a link or an action; `iconOnly` shows the icon alone, beside another entry.
export type AccountItem = { id: string; label: string; icon: Icon; href?: string; external?: boolean; onSelect?: () => void; iconOnly?: boolean };
export function AccountMenu({
  safePadding,
  boot,
  phone,
  sidebarMore,
  settingsTools,
  hideSidebarTool,
  customizeSidebarTools,
  extraTools,
  t,
  switchWorkspace,
  reorderWorkspaces,
  setNewWorkspace,
  profileSwitcher,
  go,
  accountRows,
  signOut,
  trashOpen,
  setTrashOpen,
  act,
}: {
  safePadding: ReturnType<typeof safeCollisionPadding>;
  boot: Bootstrap;
  phone: boolean;
  sidebarMore: ReactNode;
  settingsTools: SidebarTool[];
  hideSidebarTool: (id: string) => void;
  customizeSidebarTools: () => void;
  extraTools: SidebarTool[];
  t: ReturnType<typeof useT>;
  switchWorkspace: (id: string, options?: { fromSidebar?: boolean }) => Promise<void>;
  reorderWorkspaces: (ids: string[]) => void;
  setNewWorkspace: Dispatch<SetStateAction<boolean>>;
  profileSwitcher: ReturnType<typeof useProfileSwitcherWay>;
  go: (s: Screen, keepNav?: boolean) => void;
  accountRows: AccountItem[][];
  signOut: () => Promise<void>;
  trashOpen: boolean;
  setTrashOpen: (open: boolean) => void;
  act: (body: Record<string, JsonValue | undefined>) => Promise<CommandAnswer | null>;
}) {
  const footer = useRef<HTMLDivElement>(null);
  return (
    <>
    <Dropdown.Root>
      <div ref={footer} className="sidebar-account flex items-center flex-none min-h-fixed-44 mx-(--sidebar-list-inset)">
        <Dropdown.Trigger className="workspace-switch" title={`${boot.workspace.name} · ${boot.user.name}`}>
          <WorkspaceIcon
            name={boot.workspace.name}
            icon={boot.workspace.icon}
          />
          <span>{boot.workspace.name}</span>
          {/* Its number while Ctrl/⌘ + Shift are held (#991). */}
          {boot.workspaces.length > 1 && (
            <HeldKeyBadge chord="workspaces" number={workspaceNumber(boot.workspaces, boot.workspace.id)} />
          )}
          <CaretDown size={14} />
        </Dropdown.Trigger>
        {phone ? sidebarMore : (
          <>
            {settingsTools.length > 0 && (
              <SidebarToolRow tools={settingsTools} onHide={hideSidebarTool} onCustomize={customizeSidebarTools} />
            )}
            {extraTools.length > 0 && (
              <SidebarToolsPopover tools={extraTools} onHide={hideSidebarTool} onCustomize={customizeSidebarTools} />
            )}
          </>
        )}
      </div>
      <Dropdown.Portal>
        {/* One menu for the workspace and the account (#565): who is
            signed in, the workspaces, then the account's entries (on
            phones too: "Mehr" holds the tools alone, #613) and signing
            out last, apart. */}
        <MenuContent collisionPadding={safePadding} className="dropdown workspace-menu" sheetTitle={t("Arbeitsbereich & Konto", "Workspace & account")} side="top" align="start" sideOffset={4}>
          <Dropdown.Label className="workspace-menu-person">
            <Avatar name={boot.user.name} userId={boot.user.id} small />
            <span className="workspace-menu-person-name min-w-[0] text-foreground [font-size:var(--text-base)] [font-weight:600]">
              {boot.user.name}
              {boot.user.email && <small>{boot.user.email}</small>}
              <small>
                {boot.members.length}{" "}
                {boot.members.length === 1 ? t("Mitglied", "member") : t("Mitglieder", "members")}
                {boot.instance?.name && (
                  <> · <span className="instance-name">{boot.instance.name}</span></>
                )}
              </small>
            </span>
          </Dropdown.Label>
          <Dropdown.Separator className="dropdown-separator" />
          {/* The first rows, as in the apps that put the workspace's own
              places under its name: the settings (always here, whatever the
              sidebar's row shows, #589) and, for owners, inviting people. */}
          <Dropdown.Group aria-label={t("Arbeitsbereich", "Workspace")}>
            <Dropdown.Item className="dropdown-item" onSelect={() => go("settings")}>
              <GearSix />
              {t("Einstellungen", "Settings")}
            </Dropdown.Item>
            {boot.workspace.role === "owner" && !boot.workspace.guest && (
              <Dropdown.Item className="dropdown-item" onSelect={() => { location.hash = settingsHash({ area: "settings", section: "members" }); }}>
                <UserPlus />
                {t("Mitglieder einladen", "Invite members")}
              </Dropdown.Item>
            )}
          </Dropdown.Group>
          <Dropdown.Separator className="dropdown-separator" />
          {/* In the person's own order, rearranged here (#991). */}
          <WorkspaceMenuList
            workspaces={boot.workspaces}
            current={boot.workspace.id}
            mac={isMacPlatform()}
            onSwitch={(id) => runWorkspaceAction(switchWorkspace(id, { fromSidebar: true }))}
            onReorder={reorderWorkspaces}
          />
          {/* K-Note keeps a line between the workspaces and creating one. */}
          {boot.instance?.allowWorkspaceCreation !== false && (
            <>
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.Item className="dropdown-item" onSelect={() => setNewWorkspace(true)}>
                <Plus />
                {t("Arbeitsbereich erstellen", "Create workspace")}
              </Dropdown.Item>
            </>
          )}
          {profileSwitcher && (
            <>
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.Item
                className="dropdown-item"
                onSelect={() => {
                  openProfileSwitcher();
                }}
              >
                <ArrowsLeftRight />
                {t("Profil wechseln …", "Switch profile …")}
              </Dropdown.Item>
            </>
          )}
          <Dropdown.Separator className="dropdown-separator" />
          <Dropdown.Group aria-label={t("Konto", "Account")}>
            {accountRows.map((row) => {
              const items = row.map(({ id, label, icon: ItemIcon, href, external, onSelect, iconOnly }) => {
                const className = `dropdown-item${iconOnly ? " workspace-menu-icon-only" : ""}`;
                // An icon alone keeps its name for screen readers (and
                // typeahead) and as a tooltip.
                const named = iconOnly ? { title: label } : {};
                const content = iconOnly ? (
                  <>
                    <ItemIcon aria-hidden />
                    <span className="sr-only">{label}</span>
                  </>
                ) : (
                  <>
                    <ItemIcon aria-hidden />
                    <span>{label}</span>
                    {external && <ArrowSquareOut className="workspace-menu-external" aria-label={t("öffnet außerhalb der App", "opens outside the app")} />}
                  </>
                );
                return href ? (
                  <Dropdown.Item key={id} className={className} asChild {...named}>
                    <a href={href} {...(external ? { target: "_blank", rel: "noopener" } : {})}>
                      {content}
                    </a>
                  </Dropdown.Item>
                ) : (
                  <Dropdown.Item key={id} className={className} onSelect={onSelect} {...named}>
                    {content}
                  </Dropdown.Item>
                );
              });
              return row.length > 1 ? (
                <div key={row[0].id} role="none" className="workspace-menu-split">
                  {items}
                </div>
              ) : (
                items
              );
            })}
          </Dropdown.Group>
          <Dropdown.Separator className="dropdown-separator" />
          <Dropdown.Item className="dropdown-item workspace-menu-sign-out" onSelect={() => runWorkspaceAction(signOut())}>
            <SignOut />
            {t("Abmelden", "Sign out")}
          </Dropdown.Item>
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
    {!phone && <TrashPopover open={trashOpen} onOpenChange={setTrashOpen} anchor={footer} boot={boot} act={act} onOpenAll={() => go("trash")} />}
    </>
  );
}
