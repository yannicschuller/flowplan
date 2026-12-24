"use client";
// "Seite teilen": a panel under the top bar's "Teilen" button (a sheet on
// phones, and wherever the button is not there) with two tabs – Teilen
// (people with access to exactly this page, the general access) and
// Veröffentlichen (the publication). "Erweitert" unfolds the links with their own
// permissions under the general access. Both tabs stay mounted while it
// is open: a half-filled form survives switching tabs.
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useMediaQuery } from "@/modules/ui/ui/use-media-query";
import { AnchoredPanel } from "@/modules/ui/ui/anchored-panel";
import { ArrowSquareOut, CaretDown, CaretRight, Check, Copy, Gear, Globe, Link as LinkIcon, Lock, TrayArrowDown, Users } from "@phosphor-icons/react";
import type { Page, Role, Space } from "@/modules/shared/types";
import type { ShareLink } from "@/modules/publishing/share-links";
import type { PublicAppearance, PublicAppearanceChange } from "@/modules/publishing/public-appearance";
import { PERSONAL_FONTS, personalFontOf } from "@/modules/appearance/personal-font";
import { SYSTEM_FONT, bundledFont } from "@/modules/appearance/theme-fonts";
import { Select } from "@/modules/ui/ui/select";
import { pageLocationHash } from "@/modules/ui/page-location";
import { AiBlockToggle } from "@/modules/ai/ui/ai-settings";
import { publishingError, usePublishingAction } from "./publishing-action";
import { useT } from "@/modules/i18n/ui/i18n";
import { ExpiryEditor, PasswordEditor, formatExpiry, type ProtectionPatch, type ShareResult } from "./link-protection";
import { PagePeople } from "@/modules/workspaces/ui/page-people";
import { PublicationDomain } from "./publication-domain";
import { Hint } from "@/modules/workspaces/ui/share-hint";
import { openCollect } from "@/modules/folders/collect-client";
import { ShareLinks, type LinkCommand } from "./share-links";
import { Modal } from "@/modules/ui/ui/ui";
import { PublicSharingNote, usePublicSharing } from "./public-sharing-note";
import { clientPublicBase } from "@/modules/publishing/public-pages";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { HiddenFeatureHint } from "@/modules/feature-modules/ui/hidden-feature-hint";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { offerSnapshots } from "@/modules/flowlets/ui/flowlet-snapshot-offer";

type Tab = "share" | "web";
export type SharePublication = {
  includeChildren: boolean;
  // Sub-pages added later join by themselves (modules/publishing/publication.ts).
  autoChildren?: boolean;
  count: number;
  allowCopy?: boolean;
  // The arrow after links to the web (#217), preset from the publisher's
  // own setting when publishing.
  externalLinkIcon?: boolean;
  // Page icon placement, font and done tasks for visitors (#526), preset
  // from the publisher's own settings when publishing.
  appearance?: PublicAppearance;
  password?: boolean;
  expiresAt?: number | null;
  // The side bar with the tree of the published pages (on by default).
  sidebar?: boolean;
  // The page is the start page of a published space: changed in the
  // space's menu (modules/publishing/space-publication.ts).
  spaceId?: string | null;
};

type PublishOptions = { enabled: boolean; includeChildren?: boolean; autoChildren?: boolean; allowCopy?: boolean; externalLinkIcon?: boolean; sidebar?: boolean; appearance?: PublicAppearanceChange };
type ShareCommand =
  | LinkCommand
  | ({ action: "page.publish"; pageId: string } & PublishOptions)
  | ({ action: "publication.protect"; pageId: string } & ProtectionPatch);
type ShareDialogProps = {
  open: boolean;
  onClose: () => void;
  // Null while the page loads.
  page: Page | null;
  role: Role;
  editable: boolean;
  // Why the page can't be published or changed here (#524); shown under the
  // switch so a greyed-out switch is never a riddle.
  blockedBy?: "locked" | "rights" | "module" | null;
  shareLinks?: ShareLink[];
  publication?: SharePublication;
  workspaceId: string;
  me: { id: string; name: string; email: string };
  // Workspace members to suggest (without the person looking).
  members: { id: string; name: string; email: string }[];
  space?: Space;
  // Members of a team space; null: not known (a private space, a guest).
  spaceMembers: number | null;
  // "Bereich verwalten", for those who may.
  onManageSpace?: () => void;
  act: (input: ShareCommand) => Promise<ShareResult>;
  onChanged: () => void;
  onError: (message: string) => void;
};

export function ShareDialog(props: ShareDialogProps) {
  const { open, page, me, workspaceId, onClose } = props;
  const t = useT();
  const opener = useRef<HTMLElement | null>(null);
  // Who may share publicly (#819): asked once per opening.
  const sharing = usePublicSharing(open);
  // Under the top bar's "Teilen" button where there is one; a sheet on
  // phones and wherever the button is not shown (the palette, a link).
  const phone = useMediaQuery("(max-width: 600px)");
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [placed, setPlaced] = useState(false);
  useLayoutSync(() => {
    const button = open && !phone ? document.querySelector<HTMLElement>(".page-top-actions .share-button") : null;
    setAnchor(button && button.getClientRects().length > 0 ? button : null);
    setPlaced(open);
  }, [open, phone]);
  const content = open && page && (
    <SharePanel key={JSON.stringify([me.id, workspaceId, page.id])} {...props} page={page} sharing={sharing} popover={!!anchor} />
  );
  const title = t("Seite teilen", "Share page");
  if (anchor)
    return (
      <AnchoredPanel open={open} onClose={onClose} anchor={anchor} label={title} className="share-panel">
        {content}
      </AnchoredPanel>
    );
  return (
    <Modal
      open={open && placed}
      sheet
      onClose={onClose}
      onOpenAutoFocus={() => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
      onCloseAutoFocus={() => {
        const from = opener.current;
        requestAnimationFrame(() => {
          if (document.activeElement === document.body && from?.isConnected) from.focus();
        });
      }}
      title={title}
      className="share-dialog"
    >
      {content}
    </Modal>
  );
}

function SharePanel({
  sharing,
  page,
  role,
  editable,
  blockedBy = null,
  shareLinks,
  publication,
  workspaceId,
  me,
  members,
  space,
  spaceMembers,
  onManageSpace,
  act,
  onChanged,
  onClose,
  onError,
  popover,
}: ShareDialogProps & { page: Page; sharing: ReturnType<typeof usePublicSharing>; popover: boolean }) {
  const t = useT();
  // Publishing hidden or switched off in this workspace (#836): nothing new
  // goes public; a published page can still be taken down.
  const publishing = moduleShownIn(useHiddenModules(), "publishing");
  const id = useId();
  const [tab, setTab] = useState<Tab>("share"),
    [advanced, setAdvanced] = useState(false),
    [copied, setCopied] = useState<"page" | "public" | null>(null),
    [status, setStatus] = useState(""),
    [protection, setProtection] = useState<"password" | "expiry" | null>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const mayShare = !sharing || sharing.allowed;
  const pageId = page.id;
  const { busy, begin, finish } = usePublishingAction(pageId);
  const links = role !== "viewer";
  const published = !!page?.public_token;
  const publicUrl = page?.public_token ? `${clientPublicBase()}/share/${page.public_token}` : "";
  const list: { key: Tab; label: string; dot?: boolean }[] = [
    { key: "share", label: t("Teilen", "Share") },
    { key: "web", label: t("Veröffentlichen", "Publish"), dot: published },
  ];
  const keyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = list.findIndex((x) => x.key === tab);
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const step = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 }[e.key];
    const next = step ? (i + step + list.length) % list.length : e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    setTab(list[next].key);
    tabs.current?.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus();
  };
  const copy = async (what: "page" | "public", value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(what);
      setStatus(t("Link kopiert", "Link copied"));
      setTimeout(() => setCopied((c) => (c === what ? null : c)), 1800);
    } catch {
      onError(t("Der Link konnte nicht kopiert werden. Bitte erlaube den Zugriff auf die Zwischenablage.", "The link could not be copied. Please allow access to the clipboard."));
    }
  };
  // `again`: only the switch goes along (togglePublished).
  const publish = async ({ again = false, ...patch }: PublishOptions & { again?: boolean }) => {
    const includeChildren = patch.includeChildren ?? !!publication?.includeChildren;
    if (!editable || !pageId || (!published && (!mayShare || !publishing))) return;
    const signal = begin();
    if (!signal) return;
    try {
      const done = await act({
        action: "page.publish",
        pageId,
        ...(again
          ? { enabled: true }
          : patch.enabled
          ? {
              enabled: true,
              includeChildren,
              // Only together with the sub-pages; off when they are.
              autoChildren: includeChildren && (patch.autoChildren ?? !!publication?.autoChildren),
              allowCopy: patch.allowCopy ?? publication?.allowCopy !== false,
              // Left out when publishing: the server takes the publisher's
              // own setting (modules/publishing/publication.ts).
              ...((published || patch.externalLinkIcon !== undefined) &&
                  { externalLinkIcon: patch.externalLinkIcon ?? publication?.externalLinkIcon !== false }),
              // Only what was changed; the rest stays (modules/publishing/publication.ts).
              ...(!!patch.appearance && { appearance: patch.appearance }),
              ...(patch.sidebar !== undefined && { sidebar: patch.sidebar }),
            }
          : { enabled: false }),
      });
      // Its Flowlets show visitors a still picture, once someone took it (#1318).
      if (again && done !== null) offerSnapshots(pageId).catch(console.error);
    } catch (cause) {
      if (!signal.aborted) onError(publishingError(cause, page?.public_token ?? ""));
    } finally {
      finish(signal);
    }
  };
  // "Im Web veröffentlichen" (#1413): off asks first – every link already
  // sent stops working; on again brings back the same address and settings
  // (kept by the server, modules/publishing/publication.ts parkPublication), so nothing
  // but the switch goes along.
  const togglePublished = async () => {
    if (!published) return publish({ enabled: true, again: true });
    const ok = await confirmDanger(
      t(
        "Nicht mehr im Web veröffentlichen? Jeder bereits verschickte Link funktioniert dann nicht mehr. Schaltest du es wieder ein, gilt dieselbe Adresse mit denselben Einstellungen.",
        "Stop publishing on the web? Every link you already sent stops working. If you switch it on again, the same address with the same settings comes back.",
      ),
      t("Nicht mehr veröffentlichen", "Stop publishing"),
    );
    if (ok) await publish({ enabled: false });
  };
  const [now] = useState(() => Date.now());
  const expiresAt = publication?.expiresAt ?? null;
  const expiry = expiresAt ? (expiresAt <= now ? t("abgelaufen", "expired") : formatExpiry(expiresAt)) : t("Nie", "Never");
  const count = publication?.count || 1;
  // The start page of a published space: its publication is the space's.
  const spaceSite = !!publication?.spaceId;
  const panel = (key: Tab) => ({
    role: "tabpanel" as const,
    id: `${id}-panel-${key}`,
    "aria-labelledby": `${id}-tab-${key}`,
    hidden: tab !== key,
    className: "sh-panel",
    tabIndex: 0,
  });
  return (
        <div className={`sh-root flex flex-col [font-size:var(--text-md-plus)]${popover ? " sh-pop" : ""}`} data-published={published || undefined}>
          <div className="sh-tabs sh-tabs-line" role="tablist" aria-label={t("Teilen", "Share")} ref={tabs}>
            {list.map((x) => (
              <button
                key={x.key}
                type="button"
                role="tab"
                id={`${id}-tab-${x.key}`}
                aria-controls={`${id}-panel-${x.key}`}
                aria-selected={tab === x.key}
                data-active={tab === x.key}
                tabIndex={tab === x.key ? 0 : -1}
                onClick={() => setTab(x.key)}
                onKeyDown={keyDown}
              >
                {x.label}
                {x.dot && <i className="sh-tab-dot" title={t("veröffentlicht", "published")} />}
              </button>
            ))}
          </div>

          <section {...panel("share")}>
            <PagePeople
              pageId={page.id}
              workspaceId={workspaceId}
              me={me}
              myRole={role}
              members={members}
              onChanged={onChanged}
              onError={onError}
              autoFocusInvite={popover}
            />
            {space && (
              <p className="sh-inherit flex flex-wrap items-center gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-8)] m-[theme(--spacing-fixed-12)_0_0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] rounded-[theme(--spacing-fixed-8)] [background:var(--surface)] [font-size:var(--text-md)] text-secondary-text">
                <Users aria-hidden />
                <span>
                  {space.visibility === "private" || spaceMembers === null
                    ? t(`Dazu alle mit Zugriff auf den Bereich ${space.name}`, `Plus everyone with access to the space ${space.name}`)
                    : spaceMembers === 1
                      ? t(`Dazu das 1 Mitglied des Bereichs ${space.name}`, `Plus the 1 member of the space ${space.name}`)
                      : t(`Dazu alle ${spaceMembers} Mitglieder des Bereichs ${space.name}`, `Plus all ${spaceMembers} members of the space ${space.name}`)}
                </span>
                {onManageSpace && (
                  <button type="button" className="sh-link-button p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-4)] [font-weight:500]" onClick={onManageSpace}>
                    {t("Bereich verwalten", "Manage space")}
                  </button>
                )}
              </p>
            )}
            <AiBlockToggle targetId={page.id} kind="page" onError={onError} />

            {/* Who gets in without being invited: the summary of the links and
                the publication; the links themselves unfold under it. */}
            <div className="sh-general">
              <div className="sh-section-label" id={`${id}-general`}>
                {t("Allgemeiner Zugriff", "General access")}
              </div>
              {(() => {
                const count = shareLinks?.length ?? 0;
                const Icon = published ? Globe : count ? LinkIcon : Lock;
                const head = published ? t("Im Web veröffentlicht", "Published to the web") : count ? (count === 1 ? t("1 Link", "1 link") : t(`${count} Links`, `${count} links`)) : t("Nur eingeladene Personen", "Only people invited");
                const body = (
                  <>
                    <span className="sh-access-icon inline-flex" aria-hidden>
                      <Icon />
                    </span>
                    <span className="sh-who flex min-w-[0]">
                      <strong>{head}</strong>
                    </span>
                    {links && <CaretDown className="sh-caret" aria-hidden />}
                  </>
                );
                return links ? (
                  <button type="button" className="sh-access" aria-expanded={advanced} aria-controls={`${id}-advanced`} aria-describedby={`${id}-general`} onClick={() => setAdvanced(!advanced)}>
                    {body}
                  </button>
                ) : (
                  <div className="sh-access">{body}</div>
                );
              })()}
              {links && (
                <div id={`${id}-advanced`} hidden={!advanced}>
                  <ShareLinks key={page.id} pageId={page.id} links={shareLinks || []} act={act} sharing={sharing} />
                  {/* Links that only take files (#1661, modules/collect/ui/collect-dialog.tsx). */}
                  {page.kind === "folder" && editable && (
                    <div className="sh-row sh-collect flex items-center gap-fixed-11 p-[theme(--spacing-fixed-7)_theme(--spacing-fixed-6)] m-[0_calc(-1*theme(--spacing-fixed-6))] rounded-control">
                      <span className="sh-link-icon inline-flex items-center justify-center w-fixed-32 h-fixed-32 [background:var(--surface)] text-secondary-text" aria-hidden>
                        <TrayArrowDown />
                      </span>
                      <span className="sh-who flex min-w-[0]">
                        <strong>{t("Dateien sammeln", "Collect files")}</strong>
                        <small>{t("Leute ohne Konto schicken Dateien in diesen Ordner, ohne ihn zu sehen.", "People without an account send files into this folder without seeing it.")}</small>
                      </span>
                      <button
                        type="button"
                        className="button compact"
                        onClick={() => {
                          onClose();
                          openCollect(page.id);
                        }}
                      >
                        {t("Dateien sammeln …", "Collect files …")}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          <section {...panel("web")}>
            <div className="sh-publish flex items-center gap-fixed-12 p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-14)]">
              <span className="sh-publish-icon inline-flex text-primary" aria-hidden>
                <Globe />
              </span>
              <span className="sh-who flex min-w-[0]">
                <strong id={`${id}-publish`}>{t("Im Web veröffentlichen", "Publish on the web")}</strong>
                <small id={`${id}-publish-note`}>{t("Jeder mit dem Link kann den Inhalt dieser Seite lesen.", "Anyone with the link can read this page's content.")}</small>
              </span>
              <button
                type="button"
                role="switch"
                className="switch"
                aria-checked={published}
                aria-labelledby={`${id}-publish`}
                aria-describedby={`${id}-publish-note`}
                disabled={busy || !editable || spaceSite || (!published && (!mayShare || !publishing))}
                onClick={() => togglePublished()}
              >
                <span />
              </button>
            </div>
            {!editable && blockedBy && (
              <p className="sh-publish-reason m-[theme(--spacing-fixed-8)_theme(--spacing-fixed-2)_0] text-secondary-text [font-size:var(--text-md)] [line-height:1.45]" role="note">
                {blockedBy === "locked"
                  ? t("Die Seite ist gesperrt – entsperre sie im Seitenmenü, um sie zu veröffentlichen.", "The page is locked – unlock it in the page menu to publish it.")
                  : blockedBy === "module"
                    ? t("Dieser Bereich ist in der Administration abgeschaltet; seine Seiten lassen sich nicht veröffentlichen.", "This feature is switched off in the administration; its pages can't be published.")
                    : t("Zum Veröffentlichen brauchst du Bearbeitungsrechte auf dieser Seite.", "Publishing needs edit rights on this page.")}
              </p>
            )}
            {!published && !publishing && <HiddenFeatureHint module="publishing" />}
            {!published && editable && <PublicSharingNote status={sharing} />}
            {published && spaceSite && (
              <p className="sh-publish-reason m-[theme(--spacing-fixed-8)_theme(--spacing-fixed-2)_0] text-secondary-text [font-size:var(--text-md)] [line-height:1.45]" role="note">
                {t(
                  "Diese Seite ist die Startseite des veröffentlichten Bereichs. Ändere die Veröffentlichung im Menü des Bereichs unter „Im Web veröffentlichen …“.",
                  "This page is the start page of the published space. Change the publication in the space's menu under “Publish on the web …”.",
                )}
              </p>
            )}
            {published && !spaceSite && (
              <>
                <div className="sh-url flex gap-fixed-6 items-center">
                  <input readOnly aria-label={t("Öffentlicher Link", "Public link")} value={publicUrl} onFocus={(e) => e.target.select()} />
                  <button type="button" className="button compact" onClick={() => copy("public", publicUrl)}>
                    {copied === "public" ? <Check aria-hidden /> : <Copy aria-hidden />}
                    {t("Kopieren", "Copy")}
                  </button>
                  <a className="icon-button" href={publicUrl} target="_blank" rel="noopener noreferrer" aria-label={t("Veröffentlichte Seite öffnen", "Open the published page")}>
                    <ArrowSquareOut aria-hidden />
                  </a>
                </div>
                <div className="sh-opts mt-fixed-10">
                  <div className="sh-opt-block">
                    <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
                      <span className="sh-opt-label min-w-[0]">
                        <span id={`${id}-children`}>{t("Aktuell vorhandene Unterseiten mit veröffentlichen", "Also publish the current sub-pages")}</span>
                        <Hint text={t("Später erstellte Unterseiten kommen erst dazu, wenn du die Auswahl ergänzt.", "Sub-pages created later only join once you add them to the selection.")} />
                      </span>
                      <button
                        type="button"
                        role="switch"
                        className="switch"
                        aria-checked={!!publication?.includeChildren}
                        aria-labelledby={`${id}-children`}
                        disabled={busy || !editable}
                        onClick={() => publish({ enabled: true, includeChildren: !publication?.includeChildren })}
                      >
                        <span />
                      </button>
                    </div>
                    <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
                      <span className="sh-opt-label min-w-[0]">
                        <span id={`${id}-auto-children`}>{t("Neue Unterseiten automatisch veröffentlichen", "Publish new sub-pages automatically")}</span>
                        <Hint
                          text={t(
                            "Auch Seiten, die andere später unter dieser Seite erstellen oder hierher verschieben, werden dann öffentlich – mit Passwort, Ablauf und Aussehen dieser Veröffentlichung.",
                            "Pages that others later create under this page or move here become public too – with this publication's password, expiry and look.",
                          )}
                        />
                      </span>
                      <button
                        type="button"
                        role="switch"
                        className="switch"
                        aria-checked={!!publication?.includeChildren && !!publication?.autoChildren}
                        aria-labelledby={`${id}-auto-children`}
                        disabled={busy || !editable || !publication?.includeChildren}
                        onClick={() => publish({ enabled: true, autoChildren: !publication?.autoChildren })}
                      >
                        <span />
                      </button>
                    </div>
                    {publication?.includeChildren && !publication?.autoChildren && editable && (
                      <div className="sh-opt-panel">
                        <button type="button" className="button compact" disabled={busy} onClick={() => publish({ enabled: true, includeChildren: true })}>
                          {t("Auswahl um neue Unterseiten ergänzen", "Add new sub-pages to the selection")}
                        </button>
                      </div>
                    )}
                    <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
                      <span className="sh-opt-label min-w-[0]">
                        <span id={`${id}-sidebar`}>{t("Seitenleiste mit allen veröffentlichten Seiten", "Side bar with all published pages")}</span>
                        <Hint text={t("Ab zwei Seiten: links der Baum der Seiten mit Suche, auf dem Handy über die Menütaste.", "From two pages on: the tree of pages with search on the left, on phones behind the menu button.")} />
                      </span>
                      <button
                        type="button"
                        role="switch"
                        className="switch"
                        aria-checked={!!publication?.includeChildren && publication?.sidebar !== false}
                        aria-labelledby={`${id}-sidebar`}
                        disabled={busy || !editable || !publication?.includeChildren}
                        onClick={() => publish({ enabled: true, sidebar: publication?.sidebar === false })}
                      >
                        <span />
                      </button>
                    </div>
                  </div>
                  <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
                    <span className="sh-opt-label min-w-[0]">
                      <span id={`${id}-copy`}>{t("Besucher dürfen eine Kopie in ihren Arbeitsbereich übernehmen", "Visitors may copy it into their workspace")}</span>
                      {publication?.password && <Hint text={t("Mit Passwort kann die Veröffentlichung nicht kopiert werden.", "With a password the publication cannot be copied.")} />}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      className="switch"
                      aria-checked={publication?.allowCopy !== false}
                      aria-labelledby={`${id}-copy`}
                      disabled={busy || !editable}
                      onClick={() => publish({ enabled: true, allowCopy: publication?.allowCopy === false })}
                    >
                      <span />
                    </button>
                  </div>
                  <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
                    <span className="sh-opt-label min-w-[0]">
                      <span id={`${id}-link-icon`}>{t("Pfeil ↗ hinter Links zeigen", "Show ↗ arrow after links")}</span>
                      <Hint text={t("Gilt für Links ins Web auf der veröffentlichten Seite. Voreingestellt wie in deinen Einstellungen unter Darstellung.", "Applies to links to the web on the published page. Preset from your appearance settings.")} />
                    </span>
                    <button
                      type="button"
                      role="switch"
                      className="switch"
                      aria-checked={publication?.externalLinkIcon !== false}
                      aria-labelledby={`${id}-link-icon`}
                      disabled={busy || !editable}
                      onClick={() => publish({ enabled: true, externalLinkIcon: publication?.externalLinkIcon === false })}
                    >
                      <span />
                    </button>
                  </div>
                  <PublicationLook appearance={publication?.appearance} editable={editable && !busy} onChange={(appearance) => publish({ enabled: true, appearance })} />
                  {(
                    [
                      ["password", t("Passwort", "Password"), publication?.password ? t("Festgelegt", "Set||state") : t("Ohne", "None||password")],
                      ["expiry", t("Läuft ab", "Expires"), expiry],
                    ] as const
                  ).map(([key, label, value]) => (
                    <div className="sh-opt-block" key={key}>
                      <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
                        <span className="sh-opt-label min-w-[0]" id={`${id}-${key}`}>
                          {label}
                        </span>
                        {editable ? (
                          <button
                            type="button"
                            className="sh-value inline-flex items-center gap-fixed-4 p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-6)] text-end wrap-anywhere"
                            aria-expanded={protection === key}
                            aria-controls={`${id}-${key}-panel`}
                            aria-describedby={`${id}-${key}`}
                            onClick={() => setProtection(protection === key ? null : key)}
                          >
                            {value}
                            <CaretRight className="sh-caret" aria-hidden />
                          </button>
                        ) : (
                          <span className="sh-value inline-flex items-center gap-fixed-4 p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-6)] text-end wrap-anywhere">{value}</span>
                        )}
                      </div>
                      {editable && (
                        <div className="sh-opt-panel" id={`${id}-${key}-panel`} hidden={protection !== key}>
                          {key === "password" ? (
                            <PasswordEditor
                              key={page.public_token}
                              disabled={busy}
                              label={t("öffentlichen Link", "public link")}
                              password={!!publication?.password}
                              onSave={(patch) => act({ action: "publication.protect", pageId, ...patch })}
                            />
                          ) : (
                            <ExpiryEditor
                              key={page.public_token}
                              disabled={busy}
                              label={t("öffentlichen Link", "public link")}
                              expiresAt={expiresAt}
                              onSave={(patch) => act({ action: "publication.protect", pageId, ...patch })}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                  <PublicationDomain key={page.id} pageId={page.id} title={page.title} pages={count} editable={editable} password={!!publication?.password} onError={onError} />
                </div>
                <p className="sh-note sh-web-note flex flex-wrap items-center gap-[0_theme(--spacing-fixed-4)]">
                  {count === 1 ? t("1 Seite veröffentlicht.", "1 page published.") : t(`${count} Seiten veröffentlicht.`, `${count} pages published.`)}{" "}
                  {t("Kommentare und Mitgliederangaben bleiben privat.", "Comments and member details stay private.")}
                  <Hint text={t("Dokumente, Datensatzinhalte und darin verlinkte Uploads sind öffentlich.", "Documents, record contents and uploads linked in them are public.")} />
                </p>
              </>
            )}
          </section>

          <div className="sh-footer position-sticky z-5 flex justify-between gap-fixed-8 [background:var(--bg)] [border-top:theme(--spacing-fixed-1)_solid_var(--border)]">
            {links ? (
              <button
                type="button"
                className="button compact sh-advanced"
                aria-expanded={advanced}
                aria-controls={`${id}-advanced`}
                onClick={() => {
                  setTab("share");
                  setAdvanced(!advanced);
                }}
              >
                <Gear aria-hidden />
                {t("Erweitert", "Advanced")}
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              className="button compact"
              onClick={() => copy("page", `${location.origin}${location.pathname}${pageLocationHash({ pageId: page.id })}`)}
            >
              {copied === "page" ? <Check aria-hidden /> : <LinkIcon aria-hidden />}
              {t("Link kopieren", "Copy link")}
            </button>
          </div>
          <p role="status" className="sr-only">
            {status}
          </p>
        </div>
  );
}

// How the published page looks to visitors (#526, modules/publishing/public-appearance.ts):
// where the page icon sits, the font and whether done tasks are struck
// through – preset from the publisher's appearance settings, changed here
// for this publication only.
export function PublicationLook({
  appearance,
  editable,
  onChange,
}: {
  appearance?: PublicAppearance;
  editable: boolean;
  onChange: (change: PublicAppearanceChange) => void;
}) {
  const t = useT();
  const id = useId();
  const icon = appearance?.pageIcon ?? "above";
  const font = personalFontOf(appearance?.font) ?? "";
  const fonts = (category: "sans" | "serif") => PERSONAL_FONTS.filter((f) => f !== SYSTEM_FONT && bundledFont(f)?.category === category);
  return (
    <div className="sh-opt-block sh-look">
      <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
        <span className="sh-opt-label min-w-[0]">
          <span id={`${id}-icon`}>{t("Seitensymbol", "Page icon")}</span>
          <Hint text={t("Seitensymbol, Schrift und erledigte Aufgaben sind voreingestellt wie in deinen Einstellungen unter Darstellung und gelten nur für diese Veröffentlichung.", "Page icon, font and done tasks are preset from your appearance settings and apply to this publication only.")} />
        </span>
        <div className="segmented sh-look-icon" role="radiogroup" aria-labelledby={`${id}-icon`}>
          {(
            [
              ["above", t("Über dem Titel", "Above the title")],
              ["inline", t("Neben dem Titel", "Next to the title")],
            ] as const
          ).map(([value, label]) => (
            <label key={value} data-active={icon === value}>
              <input
                type="radio"
                name={`${id}-icon`}
                checked={icon === value}
                disabled={!editable}
                onChange={() => onChange({ pageIcon: value })}
              />{" "}
              {label}
            </label>
          ))}
        </div>
      </div>
      <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
        <span className="sh-opt-label min-w-[0]" id={`${id}-font`}>
          {t("Schriftart", "Font")}
        </span>
        <Select
          className="sh-look-font"
          aria-labelledby={`${id}-font`}
          value={font}
          disabled={!editable}
          onChange={(e) => onChange({ font: personalFontOf(e.target.value) })}
        >
          <option value="">{t("Standard", "Default")}</option>
          <option value={SYSTEM_FONT}>{t("Systemschrift", "System font")}</option>
          {(
            [
              ["sans", t("Serifenlos", "Sans serif")],
              ["serif", t("Mit Serifen", "Serif")],
            ] as const
          ).map(([category, label]) => (
            <optgroup key={category} label={label}>
              {fonts(category).map((f) => (
                <option key={f} value={f}>
                  {bundledFont(f)!.name}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </div>
      <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
        <span className="sh-opt-label min-w-[0]" id={`${id}-strike`}>
          {t("Erledigte Aufgaben durchstreichen", "Strike through done tasks")}
        </span>
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={appearance?.strikeDoneTasks !== false}
          aria-labelledby={`${id}-strike`}
          disabled={!editable}
          onClick={() => onChange({ strikeDoneTasks: appearance?.strikeDoneTasks === false })}
        >
          <span />
        </button>
      </div>
    </div>
  );
}
