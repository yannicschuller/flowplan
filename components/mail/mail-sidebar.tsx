"use client";
// The sidebar's Mail tab (docs/specs/mail.md, part 3; lib/sidebar-tabs.ts):
// the unified inbox, then each account with its folders – special ones
// first, with their icons and unread counts – and "Konto hinzufügen".
// Locked or not set up yet, one row that leads to the mail screen. Loaded
// only when the tab is first opened (components/workspace-app.tsx).
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { useState } from "react";
import { ArrowClockwise, DotsThree, GearSix, LockSimple, PencilSimple, Plus, Stack, Trash, EnvelopeSimple, NotePencil } from "@phosphor-icons/react";
import { accountLabel, type MailAccount } from "@/lib/mail-app/accounts";
import { INBOX, mailHash, UNIFIED, type MailPlace } from "@/lib/mail-app/route";
import { useT } from "../i18n";
import { MenuContent } from "../menu-sheet";
import { safeCollisionPadding } from "../safe-area";
import { confirmDanger } from "../confirm-dialog";
import { CountBadge, EmptyState, IconButton, ListRow, SectionHeader, Button } from "../ui-kit";
import { FolderIcon, folderName } from "./folder-icon";
import { AccountDialog } from "./account-dialog";
import { MailCtx, mailErrorText, useMail, useMailContext, type MailContext } from "./use-mail";
import { unreadKey } from "./runtime";
import "@/app/mail.css";

export default function SidebarMail({ ctx, current }: { ctx: MailContext; current: MailPlace | null }) {
  return (
    <MailCtx.Provider value={ctx}>
      <SidebarMailBody current={current} />
    </MailCtx.Provider>
  );
}

function SidebarMailBody({ current }: { current: MailPlace | null }) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const [editing, setEditing] = useState<MailAccount | "new" | null>(null);
  const go = (place: Partial<MailPlace>) => ctx.navigate(mailHash(place));
  if (snapshot.phase === "loading") return <p className="mail-sidebar-note muted">{t("Wird geladen …", "Loading …")}</p>;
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
      {snapshot.accounts.map((account) => {
        const folders = snapshot.folders[account.id];
        const connection = snapshot.connections[account.id];
        return (
          <section key={account.id} className="mail-sidebar-account">
            <SectionHeader
              label={accountLabel(account)}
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
                      <Dropdown.Item className="dropdown-item" onSelect={() => setEditing(account)}>
                        <PencilSimple />
                        {t("Konto bearbeiten", "Edit account")}
                      </Dropdown.Item>
                      <Dropdown.Item
                        className="dropdown-item danger"
                        onSelect={async () => {
                          if (
                            !(await confirmDanger(
                              t(
                                `„${accountLabel(account)}“ aus Flowplan entfernen? Die Mails beim Anbieter bleiben; die Zugangsdaten und der Zwischenspeicher auf diesem Gerät werden gelöscht.`,
                                `Remove “${accountLabel(account)}” from Flowplan? The mail at the provider stays; the sign-in data and the cache on this device are deleted.`,
                              ),
                              t("Entfernen", "Remove"),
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
                        <Trash />
                        {t("Konto entfernen", "Remove account")}
                      </Dropdown.Item>
                    </MenuContent>
                  </Dropdown.Portal>
                </Dropdown.Root>
              }
            />
            {connection?.state === "error" && !folders && (
              <p className="mail-sidebar-note form-error" role="status">
                {mailErrorText(connection.error, t, ctx.boot)}{" "}
                <button type="button" className="text-button" onClick={() => void runtime.refreshFolders(account.id).catch(() => undefined)}>
                  {t("Erneut versuchen", "Try again")}
                </button>
              </p>
            )}
            {!folders && connection?.state !== "error" && <p className="mail-sidebar-note muted">{t("Ordner werden geladen …", "Loading folders …")}</p>}
            {folders?.map((folder) => {
              const unread = snapshot.unread[unreadKey(account.id, folder.path)] ?? 0;
              const name = folderName(folder, t);
              return (
                <ListRow
                  key={folder.path}
                  level={folder.use ? 0 : folder.depth}
                  icon={<FolderIcon use={folder.use} />}
                  title={name}
                  disabled={!folder.selectable}
                  active={isCurrent(account.id, folder.path)}
                  current={isCurrent(account.id, folder.path) ? "page" : undefined}
                  count={unread && folder.use !== "trash" && folder.use !== "junk" ? <CountBadge count={unread} emphasis={folder.use === "inbox"} label={t(`${unread} ungelesen`, `${unread} unread`)} /> : undefined}
                  onClick={() => folder.selectable && go({ account: account.id, folder: folder.path })}
                />
              );
            })}
          </section>
        );
      })}
      <ListRow icon={<Plus size={16} aria-hidden="true" />} title={t("Konto hinzufügen", "Add account")} muted onClick={() => setEditing("new")} />
      {editing && <AccountDialog account={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </nav>
  );
}
