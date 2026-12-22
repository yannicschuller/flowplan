"use client";
// The "Links" tab of the share dialog: links with their own permissions –
// a list with copy and a menu (edit password and end date, revoke), and
// "Neuer Link" unfolding a compact form.
import { DatePart } from "@/modules/ui/ui/date-part";
import { publishingError, usePublishingAction } from "./publishing-action";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { useId, useState } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { Check, Copy, DotsThree, Link as LinkIcon, PencilSimple, Plus, Trash, X } from "@phosphor-icons/react";
import type { ShareLink } from "@/modules/publishing/share-links";
import { ExpiryEditor, PasswordEditor, ProtectionChips, fromLocalInput, type ProtectionPatch, type ShareResult } from "./link-protection";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { Hint } from "@/modules/workspaces/ui/share-hint";
import { useFeatureModules } from "@/modules/feature-modules/feature-modules-client";
import { clientPublicBase } from "@/modules/publishing/public-pages";
import type { PublicSharingStatus } from "@/modules/publishing/public-sharing";
import { PublicSharingNote } from "./public-sharing-note";
import { HiddenFeatureHint } from "@/modules/feature-modules/ui/hidden-feature-hint";
import { moduleShownIn } from "@/modules/instance/feature-modules";

// On the instance's own address for public pages when it has one (#819).
const linkUrl = (token: string) => `${clientPublicBase()}/share/${token}`;

// The links of a page, or (`rowId`, #231) of a single record: those have
// their own commands (modules/publishing/record-share.ts) and include the record's
// sub-pages as they are, also later ones ("Unterseiten einbeziehen").
type LinkItem = Pick<ShareLink, "token" | "name" | "role" | "password" | "expires_at"> & { count?: number; includeChildren?: boolean };
type LinkAction = "share" | "record.share";
export type LinkCommand = { pageId: string; rowId?: string } & (
  | ({ action: `${LinkAction}.create`; name: string; role: string; includeChildren: boolean } & ProtectionPatch)
  | { action: `${LinkAction}.revoke`; token: string }
  | ({ action: `${LinkAction}.protect`; token: string } & ProtectionPatch)
);

export function ShareLinks({
  pageId,
  rowId,
  links,
  act,
  sharing = null,
  disabled = false,
}: {
  pageId: string;
  rowId?: string;
  links: LinkItem[];
  disabled?: boolean;
  act: (input: LinkCommand) => Promise<ShareResult>;
  // Whether new public links are allowed now (#819, modules/publishing/public-sharing.ts).
  sharing?: PublicSharingStatus | null;
}) {
  const command = rowId ? "record.share" : "share";
  const target = rowId ? { pageId, rowId } : { pageId };
  const t = useT();
  const formId = useId();
  const { busy: pending, begin, finish } = usePublishingAction(rowId || pageId);
  const busy = disabled || pending;
  const [name, setName] = useState(""),
    [role, setRole] = useState("viewer"),
    [children, setChildren] = useState(false),
    [password, setPassword] = useState(""),
    [expiry, setExpiry] = useState(""),
    [adding, setAdding] = useState(false),
    [editing, setEditing] = useState<string | null>(null),
    [copied, setCopied] = useState<string | null>(null),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  // Comments hidden (#794): no new "Lesen und kommentieren"; switched off
  // for the instance, such links only read (modules/publishing/shared-content.ts).
  const { effective, off } = useFeatureModules();
  const commentsOff = off.includes("comments");
  const publishing = moduleShownIn(effective, "publishing");
  const labels = {
    viewer: t("Lesen", "Read"),
    commenter: commentsOff ? t("Lesen", "Read") : t("Kommentieren", "Comment"),
    editor: t("Bearbeiten", "Edit"),
  };
  const reset = () => {
    setName("");
    setRole("viewer");
    setChildren(false);
    setPassword("");
    setExpiry("");
  };
  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!publishing || sharing?.allowed === false) return;
    if (busy) return;
    const signal = begin();
    if (!signal) return;
    setMessage("");
    setError("");
    try {
      const result = await act({
        action: `${command}.create`,
        ...target,
        name,
        role,
        includeChildren: children,
        ...(!!password && { password }),
        ...(!!expiry && { expiresAt: fromLocalInput(expiry) }),
      });
      if (result && !signal.aborted) {
        setMessage(t(`Link „${name}“ erstellt.`, `Link “${name}” created.`));
        reset();
        setAdding(false);
      }
    } catch (cause) {
      setError(publishingError(cause, password));
    } finally {
      finish(signal);
    }
  }
  async function copy(link: LinkItem) {
    try {
      await navigator.clipboard.writeText(linkUrl(link.token));
      setCopied(link.token);
      setMessage(t("Link kopiert", "Link copied"));
      setTimeout(() => setCopied((c) => (c === link.token ? null : c)), 1800);
    } catch {
      // The address to copy by hand is in the unfolded row.
      setEditing(link.token);
      setMessage(t("Bitte den Link im Textfeld kopieren.", "Please copy the link in the text field."));
    }
  }
  async function revoke(link: LinkItem) {
    if (busy) return;
    const signal = begin();
    if (!signal) return;
    setMessage("");
    setError("");
    try {
      if (await act({ action: `${command}.revoke`, ...target, token: link.token })) {
        setMessage(t(`Link „${link.name}“ widerrufen.`, `Link “${link.name}” revoked.`));
        if (editing === link.token) setEditing(null);
      }
    } catch (cause) {
      setError(publishingError(cause, link.token));
    } finally {
      finish(signal);
    }
  }
  return (
    <div className="share-links">
      <div className="sh-label-row relative flex items-center gap-fixed-4 mb-fixed-8 [font-size:var(--text-md)] [font-weight:600] text-secondary-text">
        <span id={`${formId}-title`}>{t("Links mit eigenen Berechtigungen", "Links with their own permissions")}</span>
        <Hint
          text={
            rowId
              ? t(
                  "Jeder mit einem Link sieht nur diesen Eintrag – keine anderen Einträge und nicht die Datenbank. Bearbeiten erlaubt Änderungen am Dokument und an sichtbaren Eigenschaften. Gastkommentare erscheinen nur auf dem Link, über den sie geschrieben wurden, und bei Mitgliedern.",
                  "Everyone with a link sees only this record – no other records and not the database. Edit allows changes to the document and visible properties. Guest comments appear only on the link they were written through, and to members.",
                )
              : t(
                  "Jeder mit einem Link erhält dessen Rechte, auch ohne Anmeldung. Bearbeiten erlaubt Änderungen an Titel, Dokumenten und sichtbaren Datensatzeigenschaften. Gastkommentare erscheinen nur auf dem Link, über den sie geschrieben wurden, und bei Mitgliedern.",
                  "Everyone with a link gets its permissions, even without signing in. Edit allows changes to the title, documents and visible record properties. Guest comments appear only on the link they were written through, and to members.",
                )
          }
        />
      </div>
      {links.length ? (
        <ul className="sh-list [list-style:none] p-[0]" aria-labelledby={`${formId}-title`}>
          {links.map((link) => {
            const open = editing === link.token;
            const panel = `${formId}-${link.token}`;
            return (
              <li key={link.token} className="sh-link" data-open={open || undefined}>
                <div className="sh-row flex items-center gap-fixed-11 p-[theme(--spacing-fixed-7)_theme(--spacing-fixed-6)] m-[0_calc(-1*theme(--spacing-fixed-6))] rounded-control">
                  <span className="sh-link-icon inline-flex items-center justify-center w-fixed-32 h-fixed-32 [background:var(--surface)] text-secondary-text" aria-hidden>
                    <LinkIcon />
                  </span>
                  <span className="sh-who flex min-w-[0]">
                    <strong>{link.name}</strong>
                    <span className="sh-badges flex flex-wrap items-center gap-fixed-5 mt-fixed-3">
                      <span className="sh-perm me-fixed-2 [font-size:var(--text-sm)] [font-weight:500] text-secondary-text">{labels[link.role]}</span>
                      {rowId && link.includeChildren && <span className="tag">{t("mit Unterseiten", "with sub-pages")}</span>}
                      {!!link.count && link.count > 1 && (
                        <span className="tag">
                          {link.count === 2
                            ? t("mit 1 Unterseite", "with 1 sub-page")
                            : t(`mit ${link.count - 1} Unterseiten`, `with ${link.count - 1} sub-pages`)}
                        </span>
                      )}
                      <ProtectionChips password={link.password} expiresAt={link.expires_at} />
                    </span>
                  </span>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t(`Link ${link.name} kopieren`, `Copy link ${link.name}`)}
                    title={t("Link kopieren", "Copy link")}
                    onClick={() => copy(link)}
                  >
                    {copied === link.token ? <Check /> : <Copy />}
                  </button>
                  <Dropdown.Root>
                    <Dropdown.Trigger className="icon-button" aria-label={t(`Mehr zu ${link.name}`, `More for ${link.name}`)} disabled={busy}>
                      <DotsThree weight="bold" />
                    </Dropdown.Trigger>
                    <Dropdown.Portal>
                      <MenuContent className="dropdown" align="end" sideOffset={4} collisionPadding={safeCollisionPadding()}>
                        <Dropdown.Item className="dropdown-item" onSelect={() => setEditing(open ? null : link.token)}>
                          <PencilSimple />
                          {t("Passwort und Ablaufdatum", "Password and expiry date")}
                        </Dropdown.Item>
                        <Dropdown.Separator className="dropdown-separator" />
                        <Dropdown.Item className="dropdown-item danger" onSelect={() => revoke(link)}>
                          <Trash />
                          {t("Widerrufen", "Revoke")}
                        </Dropdown.Item>
                      </MenuContent>
                    </Dropdown.Portal>
                  </Dropdown.Root>
                </div>
                {open && (
                  <div className="sh-panel-box [background:var(--surface)]" id={panel} role="group" aria-label={link.name}>
                    <div className="sh-box-head flex items-center justify-between gap-fixed-8 mb-fixed-8 [font-size:var(--text-md-plus)]">
                      <strong>{link.name}</strong>
                      <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} onClick={() => setEditing(null)}>
                        <X />
                      </button>
                    </div>
                    <div className="sh-url flex gap-fixed-6 items-center">
                      <input aria-label={t(`Link ${link.name}`, `Link ${link.name}`)} readOnly value={linkUrl(link.token)} onFocus={(e) => e.target.select()} />
                    </div>
                    <PasswordEditor
                      label={link.name}
                      password={link.password}
                      disabled={busy}
                      onSave={(patch) => act({ action: `${command}.protect`, ...target, token: link.token, ...patch })}
                    />
                    <ExpiryEditor
                      label={link.name}
                      expiresAt={link.expires_at}
                      disabled={busy}
                      onSave={(patch) => act({ action: `${command}.protect`, ...target, token: link.token, ...patch })}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        !adding && (
          <p className="sh-empty p-fixed-14 text-center">
            {rowId
              ? t("Noch keine Links. Ein Link teilt diesen Eintrag auch mit Menschen ohne Konto.", "No links yet. A link shares this record with people without an account too.")
              : t("Noch keine Links. Ein Link teilt die Seite auch mit Menschen ohne Konto.", "No links yet. A link shares the page with people without an account too.")}
          </p>
        )
      )}
      {adding ? (
        <form className="sh-panel-box [background:var(--surface)] sh-link-form" method="post" action="/api/auth/no-script" onSubmit={create} aria-labelledby={`${formId}-new`}>
          <div className="sh-box-head flex items-center justify-between gap-fixed-8 mb-fixed-8 [font-size:var(--text-md-plus)]">
            <strong id={`${formId}-new`}>{t("Neuer Link", "New link")}</strong>
            <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} disabled={pending} onClick={() => setAdding(false)}>
              <X />
            </button>
          </div>
          <div className="sh-grid-2 display-grid">
            <label>
              {t("Name", "Name")}
              <input
                aria-label={t("Linkname", "Link name")}
                required
                autoFocus
                maxLength={100}
                placeholder={t("Zum Beispiel Feedback vom Kunden", "For example customer feedback")}
                disabled={pending}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              {t("Berechtigung", "Permission")}
              <Select aria-label={t("Linkberechtigung", "Link permission")} disabled={pending} value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="viewer">{t("Lesen", "Read")}</option>
                {!effective.includes("comments") && <option value="commenter">{t("Lesen und kommentieren", "Read and comment")}</option>}
                <option value="editor">{commentsOff ? t("Lesen und bearbeiten", "Read and edit") : t("Lesen, kommentieren und bearbeiten", "Read, comment and edit")}</option>
              </Select>
            </label>
          </div>
          <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
            <span className="sh-opt-label min-w-[0]">
              <span id={`${formId}-children`}>
                {rowId ? t("Unterseiten einbeziehen", "Include sub-pages") : t("Aktuell vorhandene Unterseiten einschließen", "Include current sub-pages")}
              </span>
              <Hint
                text={
                  rowId
                    ? t(
                        "Besucher öffnen auch die Unterseiten dieses Eintrags – die heutigen und spätere, solange sie unter ihm liegen. Sonst nichts aus der Datenbank.",
                        "Visitors can also open this record's sub-pages – today's and later ones, as long as they sit under it. Nothing else of the database.",
                      )
                    : t(
                        "Neue Unterseiten werden nicht automatisch freigegeben. Jeder Link lässt sich einzeln widerrufen.",
                        "New sub-pages are not shared automatically. Every link can be revoked on its own.",
                      )
                }
              />
            </span>
            <button
              type="button"
              role="switch"
              className="switch"
              disabled={pending}
              aria-checked={children}
              aria-labelledby={`${formId}-children`}
              onClick={() => setChildren(!children)}
            >
              <span />
            </button>
          </div>
          <div className="sh-grid-2 display-grid">
            <label>
              {t("Passwort (optional)", "Password (optional)")}
              <input
                type="password"
                autoComplete="new-password"
                aria-label={t("Passwort für den neuen Link", "Password for the new link")}
                minLength={6}
                maxLength={200}
                placeholder={t("Ohne Passwort", "No password")}
                disabled={pending}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <label>
              {t("Läuft ab am (optional)", "Expires on (optional)")}
              <DatePart
                type="datetime-local"
                aria-label={t("Ablaufdatum für den neuen Link", "Expiry date for the new link")}
                disabled={pending}
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
              />
            </label>
          </div>
          <div className="sh-form-actions flex flex-wrap justify-end gap-fixed-8 mt-fixed-2">
            <button type="button" className="button compact" disabled={pending} onClick={() => setAdding(false)}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button className="button compact primary" disabled={busy || !publishing || sharing?.allowed === false || !name.trim() || (password.length > 0 && password.length < 6)}>
              {t("Link erstellen", "Create link")}
            </button>
          </div>
        </form>
      ) : (
        <>
          {/* Publishing hidden or switched off in this workspace (#836): no new public link. */}
          {!publishing && <HiddenFeatureHint module="publishing" />}
          <PublicSharingNote status={sharing} />
          <button type="button" className="button compact sh-new-link" disabled={!publishing || (!!sharing && !sharing.allowed)} onClick={() => setAdding(true)}>
            <Plus />
            {t("Neuer Link", "New link")}
          </button>
        </>
      )}
      {error && <p role="alert" className="field-error">{error}</p>}
      <p role="status" className="sr-only">
        {message}
      </p>
    </div>
  );
}
