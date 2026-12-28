"use client";
// The sidebar's Mail tab (docs/specs/mail.md, part 3; lib/sidebar-tabs.ts):
// the unified inbox, then each account with its folders – special ones
// first, with their icons and unread counts – and "Konto hinzufügen". An
// account's heading collapses it to the folders chosen for that
// (./collapsed-folders-dialog.tsx, lib/mail-app/sidebar-folders.ts).
// Locked or not set up yet, one row that leads to the mail screen. Loaded
// only when the tab is first opened (components/workspace-app.tsx).
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { useState } from "react";
import { ArrowClockwise, DotsThree, GearSix, LockSimple, ListChecks, PencilSimple, Plus, Stack, Trash, EnvelopeSimple, NotePencil, ShareNetwork, SignOut } from "@phosphor-icons/react";
import { accountLabel, type MailAccount } from "@/lib/mail-app/accounts";
import { countsUnread, foldersWhenCollapsed, hiddenUnread, loadCollapsedAccounts, saveCollapsedAccount, withCollapsed } from "@/lib/mail-app/sidebar-folders";
import { INBOX, mailHash, UNIFIED, type MailPlace } from "@/lib/mail-app/route";
import { useT } from "../i18n";
import { MenuContent } from "../menu-sheet";
import { safeCollisionPadding } from "../safe-area";
import { confirmDanger } from "../confirm-dialog";
import { CountBadge, EmptyState, IconButton, ListRow, SectionHeader, Button } from "../ui-kit";
import { ListSkeleton } from "../skeleton";
import { FolderIcon, folderName } from "./folder-icon";
import { AccountDialog } from "./account-dialog";
import { CollapsedFoldersDialog } from "./collapsed-folders-dialog";
import { ShareDialog } from "./share-dialog";
import { MailCtx, mailErrorText, useMail, useMailContext, type MailContext } from "./use-mail";
import { unreadKey, type ShareMeta } from "./runtime";
import { assignedTo } from "@/lib/mail-app/team-inbox";
import "@/app/mail.css";

const deviceStorage = () => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

// "Geteilt mit …" under a mailbox one shared.
function shareAudience(share: ShareMeta, t: (de: string, en: string) => string) {
  const parts: string[] = [];
  if (share.workspace) parts.push(t(`Geteilt mit „${share.workspace.name}“`, `Shared with “${share.workspace.name}”`));
  if (share.people.length === 1) parts.push(t(`Geteilt mit ${share.people[0].name}`, `Shared with ${share.people[0].name}`));
  else if (share.people.length > 1) parts.push(t(`Geteilt mit ${share.people.length} Personen`, `Shared with ${share.people.length} people`));
  return parts.join(" · ") || t("Noch mit niemandem geteilt", "Not shared with anyone yet");
}

// The team inbox (#1442): how many conversations are assigned to me and
// not done; a click shows them ("Meine").
function AssignedToMe({ account }: { account: MailAccount }) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const team = snapshot.teams[account.id];
  const n = team ? assignedTo(team.inbox, ctx.userId) : 0;
  if (!n) return null;
  return (
    <button
      type="button"
      className="text-button mail-sidebar-assigned"
      onClick={() => {
        runtime.setTeamView(account.id, "mine");
        ctx.navigate(mailHash({ account: account.id, folder: INBOX }));
      }}
    >
      {n === 1 ? t("1 Unterhaltung dir zugewiesen", "1 conversation assigned to you") : t(`${n} Unterhaltungen dir zugewiesen`, `${n} conversations assigned to you`)}
    </button>
  );
}

export default function SidebarMail({ ctx, current }: { ctx: MailContext; current: MailPlace | null }) {
  return (
    <MailCtx.Provider value={ctx}>
      <SidebarMailBody key={ctx.userId} current={current} />
    </MailCtx.Provider>
  );
}

function SidebarMailBody({ current }: { current: MailPlace | null }) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const [editing, setEditing] = useState<MailAccount | "new" | null>(null);
  const [sharing, setSharing] = useState<MailAccount | null>(null);
  const [choosing, setChoosing] = useState<MailAccount | null>(null);
  const [collapsedAccounts, setCollapsedAccounts] = useState(() => loadCollapsedAccounts(deviceStorage(), ctx.userId));
  const collapse = (account: string, on: boolean) => {
    setCollapsedAccounts((list) => withCollapsed(list, account, on));
    saveCollapsedAccount(deviceStorage(), ctx.userId, account, on);
  };
  const go = (place: Partial<MailPlace>) => ctx.navigate(mailHash(place));
  if (snapshot.phase === "loading") return <ListSkeleton rows={4} />;
  if (snapshot.phase !== "unlocked")
    return (
      <EmptyState
        size="sm"
        icon={snapshot.phase === "locked" ? <LockSimple /> : <EnvelopeSimple />}
        title={snapshot.phase === "locked" ? t("Mail ist gesperrt", "Mail is locked") : snapshot.phase === "none" ? t("Mail einrichten", "Set up mail") : t("Mail nicht erreichbar", "Mail not reachable")}
        text={
          snapshot.phase === "locked"
            ? t("Entsperre sie mit deiner Mail-Passphrase.", "Unlock it with your mail passphrase.")
            : snapshot.phase === "none"
              ? t("Deine Mailkonten, verschlüsselt im Browser.", "Your mail accounts, encrypted in the browser.")
              : mailErrorText(snapshot.loadError, t)
        }
        action={
          <Button size="sm" onClick={() => go({})}>
            {snapshot.phase === "locked" ? t("Entsperren", "Unlock") : t("Öffnen", "Open")}
          </Button>
        }
      />
    );
  const unifiedUnread = snapshot.accounts.reduce((n, a) => n + (snapshot.unread[unreadKey(a.id, INBOX)] ?? 0), 0);
  // With one account the unified inbox is that account's inbox.
  const here = current && current.account === UNIFIED && snapshot.accounts.length === 1 ? { account: snapshot.accounts[0].id, folder: INBOX } : current;
  const isCurrent = (account: string, folder: string) => !!here && here.account === account && here.folder === folder;
  return (
    <nav className="mail-sidebar" aria-label={t("Mail", "Mail")}>
      <div className="mail-sidebar-top">
        <Button size="sm" variant="primary" icon={<NotePencil size={16} />} onClick={() => {
            runtime.request("compose");
            go(current ?? {});
          }}>
          {t("Verfassen", "Compose")}
        </Button>
        <IconButton size="sm" label={t("Mail sperren", "Lock mail")} icon={<LockSimple size={16} />} onClick={() => runtime.lock()} />
        <IconButton size="sm" label={t("Mail-Einstellungen", "Mail settings")} icon={<GearSix size={16} />} onClick={() => {
            runtime.request("settings");
            go(current ?? {});
          }} />
      </div>
      {snapshot.accounts.length > 1 && (
        <ListRow
          icon={<Stack size={16} aria-hidden="true" />}
          title={t("Alle Posteingänge", "All inboxes")}
          active={isCurrent(UNIFIED, INBOX)}
          current={isCurrent(UNIFIED, INBOX) ? "page" : undefined}
          count={unifiedUnread ? <CountBadge count={unifiedUnread} emphasis label={t(`${unifiedUnread} ungelesen`, `${unifiedUnread} unread`)} /> : undefined}
          onClick={() => go({ account: UNIFIED, folder: INBOX })}
        />
      )}
      {[...snapshot.accounts.filter((a) => !snapshot.shares[a.id]), ...snapshot.accounts.filter((a) => snapshot.shares[a.id])].map((account, index, sorted) => {
        const folders = snapshot.folders[account.id];
        const connection = snapshot.connections[account.id];
        const share = snapshot.shares[account.id] ?? null;
        const firstShared = !!share && (index === 0 || !snapshot.shares[sorted[index - 1].id]);
        const owner = !share || share.role === "owner";
        const collapsed = collapsedAccounts.includes(account.id);
        const shown = folders && collapsed ? foldersWhenCollapsed(folders, snapshot.settings.collapsedFolders, account.id, here?.account === account.id ? here.folder : null) : folders;
        const hidden = folders && shown && collapsed ? hiddenUnread(folders, shown, (path) => snapshot.unread[unreadKey(account.id, path)] ?? 0) : null;
        return (
          <section key={account.id} className="mail-sidebar-account" data-shared={share ? "" : undefined}>
            {firstShared && <h3 className="mail-sidebar-group">{t("Geteilte Postfächer", "Shared mailboxes")}</h3>}
            <SectionHeader
              label={
                <>
                  <span className="mail-sidebar-account-name">{accountLabel(account)}</span>
                  {!!hidden?.count && (
                    <CountBadge count={hidden.count} emphasis={hidden.inbox} label={t(`${hidden.count} ungelesen in ausgeblendeten Ordnern`, `${hidden.count} unread in hidden folders`)} />
                  )}
                </>
              }
              collapsed={collapsed}
              onToggle={() => collapse(account.id, !collapsed)}
              controls={`mail-folders-${account.id}`}
              actions={
                <Dropdown.Root>
                  <Dropdown.Trigger asChild>
                    <IconButton size="sm" label={t(`Aktionen für ${accountLabel(account)}`, `Actions for ${accountLabel(account)}`)} icon={<DotsThree size={16} weight="bold" />} />
                  </Dropdown.Trigger>
                  <Dropdown.Portal>
                    <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
                      <Dropdown.Item className="dropdown-item" onSelect={() => void runtime.refreshFolders(account.id).catch(() => undefined)}>
                        <ArrowClockwise />
                        {t("Ordner aktualisieren", "Refresh folders")}
                      </Dropdown.Item>
                      <Dropdown.Item className="dropdown-item" disabled={!folders?.length} onSelect={() => setChoosing(account)}>
                        <ListChecks />
                        {t("Ordner beim Einklappen …", "Folders when collapsed …")}
                      </Dropdown.Item>
                      {owner && (
                        <Dropdown.Item className="dropdown-item" onSelect={() => setEditing(account)}>
                          <PencilSimple />
                          {t("Konto bearbeiten", "Edit account")}
                        </Dropdown.Item>
                      )}
                      {owner && (share || (runtime.canShare && ctx.boot.share !== false)) && (
                        <Dropdown.Item className="dropdown-item" onSelect={() => setSharing(account)}>
                          <ShareNetwork />
                          {share ? t("Freigabe verwalten …", "Manage sharing …") : t("Teilen …", "Share …")}
                        </Dropdown.Item>
                      )}
                      {share && !owner && (
                        <Dropdown.Item className="dropdown-item" onSelect={() => setSharing(account)}>
                          <ShareNetwork />
                          {t("Wer hat Zugriff?", "Who has access?")}
                        </Dropdown.Item>
                      )}
                      <Dropdown.Item
                        className="dropdown-item danger"
                        onSelect={async () => {
                          if (
                            !(await confirmDanger(
                              share && owner
                                ? t(
                                    `Das geteilte Postfach „${accountLabel(account)}“ für alle löschen? Die Mails beim Anbieter bleiben.`,
                                    `Delete the shared mailbox “${accountLabel(account)}” for everyone? The mail at the provider stays.`,
                                  )
                                : share
                                  ? t(`„${accountLabel(account)}“ verlassen? Du bekommst nur wieder Zugriff, wenn es neu mit dir geteilt wird.`, `Leave “${accountLabel(account)}”? You only get access again if it is shared with you anew.`)
                                  : t(
                                      `„${accountLabel(account)}“ aus Flowplan entfernen? Die Mails beim Anbieter bleiben; die Zugangsdaten und der Zwischenspeicher auf diesem Gerät werden gelöscht.`,
                                      `Remove “${accountLabel(account)}” from Flowplan? The mail at the provider stays; the sign-in data and the cache on this device are deleted.`,
                                    ),
                              share && !owner ? t("Verlassen", "Leave") : share ? t("Löschen", "Delete") : t("Entfernen", "Remove"),
                            ))
                          )
                            return;
                          try {
                            await runtime.removeAccount(account.id);
                            if (current?.account === account.id) go({});
                          } catch (error) {
                            ctx.notifyError(mailErrorText(error, t));
                          }
                        }}
                      >
                        {share && !owner ? <SignOut /> : <Trash />}
                        {share && !owner ? t("Postfach verlassen", "Leave mailbox") : share ? t("Geteiltes Postfach löschen", "Delete shared mailbox") : t("Konto entfernen", "Remove account")}
                      </Dropdown.Item>
                    </MenuContent>
                  </Dropdown.Portal>
                </Dropdown.Root>
              }
            />
            {share && !collapsed && (
              <p className="mail-sidebar-note muted">
                {share.role === "owner" ? shareAudience(share, t) : t(`Geteilt von ${share.owner.name}`, `Shared by ${share.owner.name}`)}
              </p>
            )}
            {share && <AssignedToMe account={account} />}
            {connection?.state === "error" && !folders && (
              <p className="mail-sidebar-note form-error" role="status">
                {mailErrorText(connection.error, t, ctx.boot)}{" "}
                <button type="button" className="text-button" onClick={() => void runtime.refreshFolders(account.id).catch(() => undefined)}>
                  {t("Erneut versuchen", "Try again")}
                </button>
              </p>
            )}
            {!folders && connection?.state !== "error" && <p className="mail-sidebar-note muted">{t("Ordner werden geladen …", "Loading folders …")}</p>}
            <div id={`mail-folders-${account.id}`}>
              {shown?.map((folder) => {
                const unread = snapshot.unread[unreadKey(account.id, folder.path)] ?? 0;
                const name = folderName(folder, t);
                return (
                  <ListRow
                    key={folder.path}
                    level={folder.use || collapsed ? 0 : folder.depth}
                    icon={<FolderIcon use={folder.use} />}
                    title={name}
                    disabled={!folder.selectable}
                    active={isCurrent(account.id, folder.path)}
                    current={isCurrent(account.id, folder.path) ? "page" : undefined}
                    count={unread && countsUnread(folder) ? <CountBadge count={unread} emphasis={folder.use === "inbox"} label={t(`${unread} ungelesen`, `${unread} unread`)} /> : undefined}
                    onClick={() => folder.selectable && go({ account: account.id, folder: folder.path })}
                  />
                );
              })}
            </div>
          </section>
        );
      })}
      <ListRow icon={<Plus size={16} aria-hidden="true" />} title={t("Konto hinzufügen", "Add account")} muted onClick={() => setEditing("new")} />
      {snapshot.sharesWaiting.length > 0 && (
        <p className="mail-sidebar-note muted" role="status">
          {t(
            `Geteilt von ${snapshot.sharesWaiting.map((w) => w.owner).join(", ")}: kommt, sobald jemand mit Zugriff Mail öffnet.`,
            `Shared by ${snapshot.sharesWaiting.map((w) => w.owner).join(", ")}: arrives once someone with access opens mail.`,
          )}
        </p>
      )}
      {editing && <AccountDialog account={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {choosing && <CollapsedFoldersDialog account={choosing} onClose={() => setChoosing(null)} />}
      {sharing && <ShareDialog account={sharing} onClose={() => setSharing(null)} />}
    </nav>
  );
}
