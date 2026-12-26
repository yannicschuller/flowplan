"use client";
// "Seite teilen": a one-line summary (space, people, links, published) and
// three tabs – Personen (who has access to exactly this page), Links (links
// with their own permissions) and Web (the publication). All three stay
// mounted while the dialog is open: their counts feed the summary, and a
// half-filled form survives switching tabs.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ArrowSquareOut, CaretRight, Check, Copy, FolderSimple, Globe, Link as LinkIcon, TrayArrowDown, Users } from "@phosphor-icons/react";
import type { Page, Role, Space } from "@/lib/types";
import type { ShareLink } from "@/lib/share-links";
import type { PublicAppearance, PublicAppearanceChange } from "@/lib/public-appearance";
import { PERSONAL_FONTS, personalFontOf } from "@/lib/personal-font";
import { SYSTEM_FONT, bundledFont } from "@/lib/theme-fonts";
import { Select } from "./select";
import { pageLocationHash } from "@/lib/page-location";
import { AiBlockToggle } from "./ai-settings";
import { useT } from "./i18n";
import { ExpiryEditor, PasswordEditor, formatExpiry } from "./link-protection";
import { PagePeople, type Shares } from "./page-people";
import { PublicationDomain } from "./publication-domain";
import { Hint } from "./share-hint";
import { openCollect } from "@/lib/collect-client";
import { ShareLinks } from "./share-links";
import { Modal } from "./ui";
import { PublicSharingNote, usePublicSharing } from "./public-sharing-note";
import { clientPublicBase } from "@/lib/public-pages";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { HiddenFeatureHint } from "./hidden-feature-hint";
import { confirmDanger } from "./confirm-dialog";
import { offerSnapshots } from "./flowlet-snapshots";

type Tab = "people" | "links" | "web";
export type SharePublication = {
  includeChildren: boolean;
  // Sub-pages added later join by themselves (lib/publication.ts).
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
  // space's menu (lib/space-publication.ts).
  spaceId?: string | null;
};

export function ShareDialog({
  open,
  onClose,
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
  onError,
}: {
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
  act: (input: Record<string, unknown>) => Promise<unknown>;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  // Publishing hidden or switched off in this workspace (#836): nothing new
  // goes public; a published page can still be taken down.
  const publishing = moduleShownIn(useHiddenModules(), "publishing");
  const id = useId();
  const [tab, setTab] = useState<Tab>("people"),
    [people, setPeople] = useState<number | null>(null),
    [copied, setCopied] = useState<"page" | "public" | null>(null),
    [status, setStatus] = useState(""),
    [protection, setProtection] = useState<"password" | "expiry" | null>(null);
  const tabs = useRef<HTMLDivElement>(null);
  // Who may share publicly (#819): asked once per opening.
  const sharing = usePublicSharing(open);
  const mayShare = !sharing || sharing.allowed;
  // Every opening starts on "Personen".
  useEffect(() => {
    if (!open) return;
    setTab("people");
    setPeople(null);
    setProtection(null);
    setStatus("");
  }, [open, page?.id]);
  const pageId = page?.id;
  const links = role !== "viewer";
  const published = !!page?.public_token;
  const publicUrl = page?.public_token ? `${clientPublicBase()}/share/${page.public_token}` : "";
  const list: { key: Tab; label: string; icon: React.ReactNode; count?: number | null; dot?: boolean }[] = [
    { key: "people", label: t("Personen", "People"), icon: <Users aria-hidden />, count: people },
    ...(links ? [{ key: "links" as Tab, label: t("Links", "Links"), icon: <LinkIcon aria-hidden />, count: shareLinks?.length ?? 0 }] : []),
    { key: "web", label: t("Web", "Web"), icon: <Globe aria-hidden />, dot: published },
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
  const publish = (patch: { enabled: boolean; includeChildren?: boolean; autoChildren?: boolean; allowCopy?: boolean; externalLinkIcon?: boolean; sidebar?: boolean; appearance?: PublicAppearanceChange }) => {
    const includeChildren = patch.includeChildren ?? !!publication?.includeChildren;
    return act({
      action: "page.publish",
      pageId,
      ...(patch.enabled
        ? {
            enabled: true,
            includeChildren,
            // Only together with the sub-pages; off when they are.
            autoChildren: includeChildren && (patch.autoChildren ?? !!publication?.autoChildren),
            allowCopy: patch.allowCopy ?? publication?.allowCopy !== false,
            // Left out when publishing: the server takes the publisher's
            // own setting (lib/publication.ts).
            ...(published || patch.externalLinkIcon !== undefined
              ? { externalLinkIcon: patch.externalLinkIcon ?? publication?.externalLinkIcon !== false }
              : {}),
            // Only what was changed; the rest stays (lib/publication.ts).
            ...(patch.appearance ? { appearance: patch.appearance } : {}),
            ...(patch.sidebar !== undefined ? { sidebar: patch.sidebar } : {}),
          }
        : { enabled: false }),
    });
  };
  // "Im Web veröffentlichen" (#1413): off asks first – every link already
  // sent stops working; on again brings back the same address and settings
  // (kept by the server, lib/publication.ts parkPublication), so nothing
  // but the switch goes along.
  const togglePublished = async () => {
    if (!published) {
      const done = await act({ action: "page.publish", pageId, enabled: true });
      // Its Flowlets show visitors a still picture, once someone took it (#1318).
      if (done !== null && pageId) void offerSnapshots(pageId);
      return;
    }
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
    <Modal open={open} sheet onClose={onClose} title={t("Seite teilen", "Share page")} className="share-dialog">
      {page && (
        <div className="sh-root" data-published={published || undefined}>
          <p className="sh-summary">
            {space && (
              <span className="sh-summary-item">
                <FolderSimple aria-hidden />
                {t(`Bereich ${space.name}`, `Space ${space.name}`)}
              </span>
            )}
            {people !== null && (
              <span className="sh-summary-item">{people === 1 ? t("1 Person", "1 person") : t(`${people} Personen`, `${people} people`)}</span>
            )}
            {links && (
              <span className="sh-summary-item">
                {shareLinks?.length === 1 ? t("1 Link", "1 link") : t(`${shareLinks?.length ?? 0} Links`, `${shareLinks?.length ?? 0} links`)}
              </span>
            )}
            <span className={`sh-summary-item${published ? " sh-pub-on" : ""}`}>
              {published && <i className="sh-live" aria-hidden />}
              {published ? t("veröffentlicht", "published") : t("nicht veröffentlicht", "not published")}
            </span>
          </p>

          <div className="segmented sh-tabs" role="tablist" aria-label={t("Teilen", "Share")} ref={tabs}>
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
                {x.icon}
                {x.label}
                {x.count != null && <span className="sh-count">{x.count}</span>}
                {x.dot && <i className="sh-tab-dot" title={t("veröffentlicht", "published")} />}
              </button>
            ))}
          </div>

          <section {...panel("people")}>
            <PagePeople
              pageId={page.id}
              workspaceId={workspaceId}
              me={me}
              myRole={role}
              members={members}
              onChanged={onChanged}
              onShares={(s: Shares) => setPeople(s.people.filter((p) => p.id !== me.id).length + s.pending.length)}
              onError={onError}
            />
            {space && (
              <p className="sh-inherit">
                <Users aria-hidden />
                <span>
                  {space.visibility === "private" || spaceMembers === null
                    ? t(`Dazu alle mit Zugriff auf den Bereich ${space.name}`, `Plus everyone with access to the space ${space.name}`)
                    : spaceMembers === 1
                      ? t(`Dazu das 1 Mitglied des Bereichs ${space.name}`, `Plus the 1 member of the space ${space.name}`)
                      : t(`Dazu alle ${spaceMembers} Mitglieder des Bereichs ${space.name}`, `Plus all ${spaceMembers} members of the space ${space.name}`)}
                </span>
                {onManageSpace && (
                  <button type="button" className="sh-link-button" onClick={onManageSpace}>
                    {t("Bereich verwalten", "Manage space")}
                  </button>
                )}
              </p>
            )}
            <AiBlockToggle targetId={page.id} kind="page" onError={onError} />
          </section>

          {links && (
            <section {...panel("links")}>
              <ShareLinks pageId={page.id} links={shareLinks || []} act={act} sharing={sharing} />
              {/* Links that only take files (#1661, components/collect-dialog.tsx). */}
              {page.kind === "folder" && editable && (
                <div className="sh-row sh-collect">
                  <span className="sh-link-icon" aria-hidden>
                    <TrayArrowDown />
                  </span>
                  <span className="sh-who">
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
            </section>
          )}

          <section {...panel("web")}>
            <div className="sh-publish">
              <span className="sh-publish-icon" aria-hidden>
                <Globe />
              </span>
              <span className="sh-who">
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
                disabled={!editable || spaceSite || (!published && (!mayShare || !publishing))}
                onClick={() => void togglePublished()}
              >
                <span />
              </button>
            </div>
            {!editable && blockedBy && (
              <p className="sh-publish-reason" role="note">
                {blockedBy === "locked"
                  ? t("Die Seite ist schreibgeschützt. Hebe den Schreibschutz im Seitenmenü auf, um sie zu veröffentlichen.", "The page is read-only. Switch that off in the page menu to publish it.")
                  : blockedBy === "module"
                    ? t("Dieser Bereich ist in der Administration abgeschaltet; seine Seiten lassen sich nicht veröffentlichen.", "This feature is switched off in the administration; its pages can't be published.")
                    : t("Zum Veröffentlichen brauchst du Bearbeitungsrechte auf dieser Seite.", "Publishing needs edit rights on this page.")}
              </p>
            )}
            {!published && !publishing && <HiddenFeatureHint module="publishing" />}
            {!published && editable && <PublicSharingNote status={sharing} />}
            {published && spaceSite && (
              <p className="sh-publish-reason" role="note">
                {t(
                  "Diese Seite ist die Startseite des veröffentlichten Bereichs. Ändere die Veröffentlichung im Menü des Bereichs unter „Im Web veröffentlichen …“.",
                  "This page is the start page of the published space. Change the publication in the space's menu under “Publish on the web …”.",
                )}
              </p>
            )}
            {published && !spaceSite && (
              <>
                <div className="sh-url">
                  <input readOnly aria-label={t("Öffentlicher Link", "Public link")} value={publicUrl} onFocus={(e) => e.target.select()} />
                  <button type="button" className="button compact" onClick={() => void copy("public", publicUrl)}>
                    {copied === "public" ? <Check aria-hidden /> : <Copy aria-hidden />}
                    {t("Kopieren", "Copy")}
                  </button>
                  <a className="icon-button" href={publicUrl} target="_blank" rel="noopener noreferrer" aria-label={t("Veröffentlichte Seite öffnen", "Open the published page")}>
                    <ArrowSquareOut aria-hidden />
                  </a>
                </div>
                <div className="sh-opts">
                  <div className="sh-opt-block">
                    <div className="sh-opt">
                      <span className="sh-opt-label">
                        <span id={`${id}-children`}>{t("Aktuell vorhandene Unterseiten mit veröffentlichen", "Also publish the current sub-pages")}</span>
                        <Hint text={t("Später erstellte Unterseiten kommen erst dazu, wenn du die Auswahl ergänzt.", "Sub-pages created later only join once you add them to the selection.")} />
                      </span>
                      <button
                        type="button"
                        role="switch"
                        className="switch"
                        aria-checked={!!publication?.includeChildren}
                        aria-labelledby={`${id}-children`}
                        disabled={!editable}
                        onClick={() => void publish({ enabled: true, includeChildren: !publication?.includeChildren })}
                      >
                        <span />
                      </button>
                    </div>
                    <div className="sh-opt">
                      <span className="sh-opt-label">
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
                        disabled={!editable || !publication?.includeChildren}
                        onClick={() => void publish({ enabled: true, autoChildren: !publication?.autoChildren })}
                      >
                        <span />
                      </button>
                    </div>
                    {publication?.includeChildren && !publication?.autoChildren && editable && (
                      <div className="sh-opt-panel">
                        <button type="button" className="button compact" onClick={() => void publish({ enabled: true, includeChildren: true })}>
                          {t("Auswahl um neue Unterseiten ergänzen", "Add new sub-pages to the selection")}
                        </button>
                      </div>
                    )}
                    <div className="sh-opt">
                      <span className="sh-opt-label">
                        <span id={`${id}-sidebar`}>{t("Seitenleiste mit allen veröffentlichten Seiten", "Side bar with all published pages")}</span>
                        <Hint text={t("Ab zwei Seiten: links der Baum der Seiten mit Suche, auf dem Handy über die Menütaste.", "From two pages on: the tree of pages with search on the left, on phones behind the menu button.")} />
                      </span>
                      <button
                        type="button"
                        role="switch"
                        className="switch"
                        aria-checked={!!publication?.includeChildren && publication?.sidebar !== false}
                        aria-labelledby={`${id}-sidebar`}
                        disabled={!editable || !publication?.includeChildren}
                        onClick={() => void publish({ enabled: true, sidebar: publication?.sidebar === false })}
                      >
                        <span />
                      </button>
                    </div>
                  </div>
                  <div className="sh-opt">
                    <span className="sh-opt-label">
                      <span id={`${id}-copy`}>{t("Besucher dürfen eine Kopie in ihren Arbeitsbereich übernehmen", "Visitors may copy it into their workspace")}</span>
                      {publication?.password && <Hint text={t("Mit Passwort kann die Veröffentlichung nicht kopiert werden.", "With a password the publication cannot be copied.")} />}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      className="switch"
                      aria-checked={publication?.allowCopy !== false}
                      aria-labelledby={`${id}-copy`}
                      disabled={!editable}
                      onClick={() => void publish({ enabled: true, allowCopy: publication?.allowCopy === false })}
                    >
                      <span />
                    </button>
                  </div>
                  <div className="sh-opt">
                    <span className="sh-opt-label">
                      <span id={`${id}-link-icon`}>{t("Pfeil ↗ hinter Links zeigen", "Show ↗ arrow after links")}</span>
                      <Hint text={t("Gilt für Links ins Web auf der veröffentlichten Seite. Voreingestellt wie in deinen Einstellungen unter Darstellung.", "Applies to links to the web on the published page. Preset from your appearance settings.")} />
                    </span>
                    <button
                      type="button"
                      role="switch"
                      className="switch"
                      aria-checked={publication?.externalLinkIcon !== false}
                      aria-labelledby={`${id}-link-icon`}
                      disabled={!editable}
                      onClick={() => void publish({ enabled: true, externalLinkIcon: publication?.externalLinkIcon === false })}
                    >
                      <span />
                    </button>
                  </div>
                  <PublicationLook appearance={publication?.appearance} editable={editable} onChange={(appearance) => void publish({ enabled: true, appearance })} />
                  {(
                    [
                      ["password", t("Passwort", "Password"), publication?.password ? t("Festgelegt", "Set||state") : t("Ohne", "None||password")],
                      ["expiry", t("Läuft ab", "Expires"), expiry],
                    ] as const
                  ).map(([key, label, value]) => (
                    <div className="sh-opt-block" key={key}>
                      <div className="sh-opt">
                        <span className="sh-opt-label" id={`${id}-${key}`}>
                          {label}
                        </span>
                        {editable ? (
                          <button
                            type="button"
                            className="sh-value"
                            aria-expanded={protection === key}
                            aria-controls={`${id}-${key}-panel`}
                            aria-describedby={`${id}-${key}`}
                            onClick={() => setProtection(protection === key ? null : key)}
                          >
                            {value}
                            <CaretRight className="sh-caret" aria-hidden />
                          </button>
                        ) : (
                          <span className="sh-value">{value}</span>
                        )}
                      </div>
                      {editable && (
                        <div className="sh-opt-panel" id={`${id}-${key}-panel`} hidden={protection !== key}>
                          {key === "password" ? (
                            <PasswordEditor
                              label={t("öffentlichen Link", "public link")}
                              password={!!publication?.password}
                              onSave={(patch) => act({ action: "publication.protect", pageId, ...patch })}
                            />
                          ) : (
                            <ExpiryEditor
                              label={t("öffentlichen Link", "public link")}
                              expiresAt={expiresAt}
                              onSave={(patch) => act({ action: "publication.protect", pageId, ...patch })}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                  <PublicationDomain pageId={page.id} title={page.title} pages={count} editable={editable} password={!!publication?.password} onError={onError} />
                </div>
                <p className="sh-note sh-web-note">
                  {count === 1 ? t("1 Seite veröffentlicht.", "1 page published.") : t(`${count} Seiten veröffentlicht.`, `${count} pages published.`)}{" "}
                  {t("Kommentare und Mitgliederangaben bleiben privat.", "Comments and member details stay private.")}
                  <Hint text={t("Dokumente, Datensatzinhalte und darin verlinkte Uploads sind öffentlich.", "Documents, record contents and uploads linked in them are public.")} />
                </p>
              </>
            )}
          </section>

          <div className="sh-footer">
            <button
              type="button"
              className="button compact"
              onClick={() => void copy("page", `${location.origin}${location.pathname}${pageLocationHash({ pageId: page.id })}`)}
            >
              {copied === "page" ? <Check aria-hidden /> : <LinkIcon aria-hidden />}
              {t("Link zur Seite kopieren", "Copy link to page")}
            </button>
            <button type="button" className="button compact primary" onClick={onClose}>
              {t("Fertig", "Done")}
            </button>
          </div>
          <p role="status" className="sr-only">
            {status}
          </p>
        </div>
      )}
    </Modal>
  );
}

// How the published page looks to visitors (#526, lib/public-appearance.ts):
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
      <div className="sh-opt">
        <span className="sh-opt-label">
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
      <div className="sh-opt">
        <span className="sh-opt-label" id={`${id}-font`}>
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
      <div className="sh-opt">
        <span className="sh-opt-label" id={`${id}-strike`}>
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
