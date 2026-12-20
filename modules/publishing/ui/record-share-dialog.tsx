"use client";
// "Eintrag teilen" (#231): the Share menu of a single record, in its dialog
// and on its page – links with their own permissions (role, password, end
// date), publishing on the web, and which properties visitors see. Every
// share opens only this record (modules/publishing/record-share.ts); members get access
// through the database and the record's permissions instead.
import { z } from "zod";
import { publishingError, usePublishingAction } from "./publishing-action";
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { ArrowSquareOut, CaretRight, Check, Copy, Globe, Link as LinkIcon, ListChecks } from "@phosphor-icons/react";
import type { RecordShares } from "@/modules/publishing/record-share";
import { useT } from "@/modules/i18n/ui/i18n";
import { ExpiryEditor, PasswordEditor, formatExpiry, type ProtectionPatch } from "./link-protection";
import { Hint } from "@/modules/workspaces/ui/share-hint";
import { ShareLinks, type LinkCommand } from "./share-links";
import { clientPublicBase } from "@/modules/publishing/public-pages";
import { PublicSharingNote, usePublicSharing } from "./public-sharing-note";
import { Modal } from "@/modules/ui/ui/ui";

type Tab = "links" | "web" | "fields";

type RecordCommand =
  | LinkCommand
  | { action: "record.shares" }
  | { action: "record.share.fields"; fields: string[] | null }
  | { action: "record.publish"; enabled: boolean; includeChildren?: boolean }
  | ({ action: "record.publication.protect" } & ProtectionPatch);

const recordShares = z.object({
  links: z.array(z.object({
    token: z.string(), name: z.string(), role: z.enum(["viewer", "commenter", "editor"]),
    password: z.boolean(), expires_at: z.number().nullable(), includeChildren: z.boolean(),
  })),
  publication: z.object({
    token: z.string(), password: z.boolean(), expiresAt: z.number().nullable(),
    publishedAt: z.number(), includeChildren: z.boolean(),
  }).nullable(),
  subPages: z.number(),
  fields: z.array(z.object({
    id: z.string(), name: z.string(), type: z.string(), shown: z.boolean(), byDefault: z.boolean(),
  })),
  chosen: z.boolean(),
  private: z.boolean(),
});

type RecordDialogProps<Result> = {
  open: boolean;
  onClose: () => void;
  pageId: string;
  rowId: string;
  title: string;
  mutate: (input: RecordCommand & { pageId: string; rowId: string }) => Promise<Result>;
  onError: (message: string) => void;
};

export function RecordShareDialog<Result>(props: RecordDialogProps<Result>) {
  return <RecordPanel key={JSON.stringify([props.open, props.pageId, props.rowId])} {...props} />;
}

function RecordPanel<Result>({ open, onClose, pageId, rowId, title, mutate, onError }: RecordDialogProps<Result>) {
  const t = useT();
  const id = useId();
  const [tab, setTab] = useState<Tab>("links"),
    [changed, setShares] = useState<RecordShares | null>(null),
    [copied, setCopied] = useState(false),
    [status, setStatus] = useState(""),
    [protection, setProtection] = useState<"password" | "expiry" | null>(null);
  const tabs = useRef<HTMLDivElement>(null);
  // Who may share publicly (#819): asked once per opening.
  const sharing = usePublicSharing(open);
  const { busy, begin, finish } = usePublishingAction(rowId);
  const request = async (input: RecordCommand): Promise<RecordShares> =>
    recordShares.parse(await mutate({ ...input, pageId, rowId }));
  const initial = usePanelQuery(["record-shares", pageId, rowId], async (signal) => {
    try {
      return await request({ action: "record.shares" });
    } catch (cause) {
      if (!signal.aborted) onError(publishingError(cause));
      throw cause;
    }
  }, open);
  const shares = changed ?? initial.data;
  const act = async (input: RecordCommand) => {
    if (!shares) return null;
    const signal = begin();
    if (!signal) return null;
    try {
      const result = await request(input);
      if (signal.aborted) return null;
      setShares(result);
      return true;
    } catch (cause) {
      if (!signal.aborted) onError(publishingError(cause, shares.publication?.token ?? "", ...shares.links.map((link) => link.token), "password" in input ? input.password ?? "" : ""));
      return null;
    } finally {
      finish(signal);
    }
  };
  const publication = shares?.publication || null;
  const publicUrl = publication && globalThis.location ? `${clientPublicBase()}/share/${publication.token}` : "";
  const list: { key: Tab; label: string; icon: React.ReactNode; count?: number; dot?: boolean }[] = [
    { key: "links", label: t("Links", "Links"), icon: <LinkIcon aria-hidden />, count: shares?.links.length ?? 0 },
    { key: "web", label: t("Web", "Web"), icon: <Globe aria-hidden />, dot: !!publication },
    { key: "fields", label: t("Eigenschaften", "Properties"), icon: <ListChecks aria-hidden /> },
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
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setStatus(t("Link kopiert", "Link copied"));
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onError(t("Der Link konnte nicht kopiert werden. Bitte erlaube den Zugriff auf die Zwischenablage.", "The link could not be copied. Please allow access to the clipboard."));
    }
  };
  const [now] = useState(() => Date.now());
  const expiresAt = publication?.expiresAt ?? null;
  const expiry = expiresAt ? (expiresAt <= now ? t("abgelaufen", "expired") : formatExpiry(expiresAt)) : t("Nie", "Never");
  const setFields = (ids: string[] | null) => act({ action: "record.share.fields", fields: ids });
  const panel = (key: Tab) => ({
    role: "tabpanel" as const,
    id: `${id}-panel-${key}`,
    "aria-labelledby": `${id}-tab-${key}`,
    hidden: tab !== key,
    className: "sh-panel",
    tabIndex: 0,
  });
  const locked = !!shares?.private;
  return (
    <Modal open={open} sheet onClose={onClose} title={t("Eintrag teilen", "Share record")} className="share-dialog record-share-dialog">
      <div className="sh-root flex flex-col [font-size:var(--text-md-plus)]" data-published={!!publication || undefined}>
        <p className="sh-summary flex flex-wrap items-center gap-[theme(--spacing-fixed-2)_0] m-[0_0_theme(--spacing-fixed-16)] [font-size:var(--text-md)] text-muted-foreground">
          <span className="sh-summary-item inline-flex items-center gap-fixed-5 sh-record-title min-w-[0] max-w-full overflow-hidden text-ellipsis whitespace-nowrap">{title}</span>
          <span className="sh-summary-item inline-flex items-center gap-fixed-5">
            {shares?.links.length === 1 ? t("1 Link", "1 link") : t(`${shares?.links.length ?? 0} Links`, `${shares?.links.length ?? 0} links`)}
          </span>
          <span className={`sh-summary-item inline-flex items-center gap-fixed-5${publication ? " sh-pub-on" : ""}`}>
            {publication && <i className="sh-live" aria-hidden />}
            {publication ? t("veröffentlicht", "published") : t("nicht veröffentlicht", "not published")}
          </span>
        </p>
        <p className="sh-note sh-record-note">
          {t(
            "Geteilt wird nur dieser Eintrag – nicht die Datenbank und keine anderen Einträge. Mitglieder erreichen ihn wie bisher über die Datenbank und die Rechte des Eintrags.",
            "Only this record is shared – not the database and no other records. Members reach it as before through the database and the record's permissions.",
          )}
        </p>
        {locked && (
          <p className="sh-note sh-record-private" role="note">
            {t("Dieser Eintrag ist privat. Private Einträge lassen sich nicht per Link teilen oder veröffentlichen.", "This record is private. Private records cannot be shared by link or published.")}
          </p>
        )}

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
              {x.count != null && <span className="sh-count min-w-fixed-18 p-[0_theme(--spacing-fixed-5)] rounded-control [font-size:var(--text-xs)] leading-fixed-17 text-center [font-variant-numeric:tabular-nums]">{x.count}</span>}
              {x.dot && <i className="sh-tab-dot" title={t("veröffentlicht", "published")} />}
            </button>
          ))}
        </div>

        {initial.isError && (
          <button className="button" disabled={initial.isFetching} onClick={() => initial.refetch()}>{t("Erneut versuchen", "Try again")}</button>
        )}
        <section {...panel("links")}>
          {shares && (locked && !shares.links.length ? null : <ShareLinks disabled={busy} pageId={pageId} rowId={rowId} links={shares.links} act={act} sharing={sharing} />)}
        </section>

        <section {...panel("web")}>
          <div className="sh-publish flex items-center gap-fixed-12 p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-14)]">
            <span className="sh-publish-icon inline-flex text-primary" aria-hidden>
              <Globe />
            </span>
            <span className="sh-who flex min-w-[0]">
              <strong id={`${id}-publish`}>{t("Im Web veröffentlichen", "Publish on the web")}</strong>
              <small id={`${id}-publish-note`}>
                {t("Jeder mit dem Link kann diesen Eintrag lesen – nur ihn, ohne die Datenbank.", "Anyone with the link can read this record – only it, without the database.")}
              </small>
            </span>
            <button
              type="button"
              role="switch"
              className="switch"
              aria-checked={!!publication}
              aria-labelledby={`${id}-publish`}
              aria-describedby={`${id}-publish-note`}
              disabled={busy || !shares || (locked && !publication) || (!publication && !!sharing && !sharing.allowed)}
              onClick={() => act({ action: "record.publish", enabled: !publication })}
            >
              <span />
            </button>
          </div>
          {!publication && !locked && <PublicSharingNote status={sharing} />}
          {publication && (
          <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0] sh-record-children">
            <span className="sh-opt-label min-w-[0]">
              <span id={`${id}-children`}>{t("Unterseiten einbeziehen", "Include sub-pages")}</span>
              <Hint
                text={
                  shares?.subPages === 1
                    ? t("Besucher lesen auch die Unterseite dieses Eintrags und spätere – sonst nichts aus der Datenbank.", "Visitors also read this record's sub-page and later ones – nothing else of the database.")
                    : shares?.subPages
                      ? t(
                          `Besucher lesen auch die ${shares.subPages} Unterseiten dieses Eintrags und spätere – sonst nichts aus der Datenbank.`,
                          `Visitors also read this record's ${shares.subPages} sub-pages and later ones – nothing else of the database.`,
                        )
                      : t("Dieser Eintrag hat noch keine Unterseiten. Spätere werden dann mit veröffentlicht.", "This record has no sub-pages yet. Later ones are then published too.")
                }
              />
            </span>
            <button
              type="button"
              role="switch"
              className="switch"
              disabled={busy}
              aria-checked={publication.includeChildren}
              aria-labelledby={`${id}-children`}
              onClick={() => act({ action: "record.publish", enabled: true, includeChildren: !publication.includeChildren })}
            >
              <span />
            </button>
          </div>
          )}
          {publication && (
            <>
              <div className="sh-url flex gap-fixed-6 items-center">
                <input readOnly aria-label={t("Öffentlicher Link", "Public link")} value={publicUrl} onFocus={(e) => e.target.select()} />
                <button type="button" className="button compact" onClick={() => copy(publicUrl)}>
                  {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                  {t("Kopieren", "Copy")}
                </button>
                <a className="icon-button" href={publicUrl} target="_blank" rel="noopener noreferrer" aria-label={t("Veröffentlichten Eintrag öffnen", "Open the published record")}>
                  <ArrowSquareOut aria-hidden />
                </a>
              </div>
              <div className="sh-opts mt-fixed-10">
                {(
                  [
                    ["password", t("Passwort", "Password"), publication.password ? t("Festgelegt", "Set||state") : t("Ohne", "None||password")],
                    ["expiry", t("Läuft ab", "Expires"), expiry],
                  ] as const
                ).map(([key, label, value]) => (
                  <div className="sh-opt-block" key={key}>
                    <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
                      <span className="sh-opt-label min-w-[0]" id={`${id}-${key}`}>
                        {label}
                      </span>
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
                    </div>
                    <div className="sh-opt-panel" id={`${id}-${key}-panel`} hidden={protection !== key}>
                      {key === "password" ? (
                        <PasswordEditor
                          disabled={busy}
                          label={t("öffentlichen Link", "public link")}
                          password={publication.password}
                          onSave={(patch) => act({ action: "record.publication.protect", ...patch })}
                        />
                      ) : (
                        <ExpiryEditor
                          disabled={busy}
                          label={t("öffentlichen Link", "public link")}
                          expiresAt={expiresAt}
                          onSave={(patch) => act({ action: "record.publication.protect", ...patch })}
                        />
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <p className="sh-note sh-web-note flex flex-wrap items-center gap-[0_theme(--spacing-fixed-4)]">
                {t("Kommentare bleiben privat; Suchmaschinen bleiben draußen.", "Comments stay private; search engines stay out.")}
                <Hint text={t("Der Inhalt des Eintrags, die gewählten Eigenschaften und darin verlinkte Uploads sind öffentlich.", "The record's content, the chosen properties and uploads linked in them are public.")} />
              </p>
            </>
          )}
        </section>

        <section {...panel("fields")}>
          <div className="sh-label-row relative flex items-center gap-fixed-4 mb-fixed-8 [font-size:var(--text-md)] [font-weight:600] text-secondary-text">
            <span id={`${id}-fields`}>{t("Was Besucher sehen", "What visitors see")}</span>
            <Hint
              text={t(
                "Gilt für alle Links und die Veröffentlichung dieses Eintrags. Leere Eigenschaften werden nicht angezeigt. Eigenschaften mit Leserechten und Rollups bleiben immer privat.",
                "Applies to all links and the publication of this record. Empty properties are not shown. Properties with read permissions and rollups always stay private.",
              )}
            />
          </div>
          {shares && (
            <ul className="sh-list [list-style:none] p-[0] sh-field-list" aria-labelledby={`${id}-fields`}>
              <li className="sh-field">
                <label>
                  <input type="checkbox" checked disabled />
                  <span>{t("Titel, Symbol, Cover und Inhalt", "Title, icon, cover and content")}</span>
                </label>
              </li>
              {shares.fields.map((f) => (
                <li key={f.id} className="sh-field">
                  <label>
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={f.shown}
                      onChange={() =>
                        setFields(shares.fields.filter((x) => (x.id === f.id ? !x.shown : x.shown)).map((x) => x.id))
                      }
                    />
                    <span>{f.name}</span>
                    {f.type === "relation" && <small className="muted">{t("zeigt Titel verknüpfter Einträge", "shows titles of linked records")}</small>}
                    {["person", "created_by", "updated_by"].includes(f.type) && (
                      <small className="muted">{t("zeigt Namen von Mitgliedern", "shows member names")}</small>
                    )}
                  </label>
                </li>
              ))}
            </ul>
          )}
          {shares?.chosen && (
            <button type="button" className="button compact" disabled={busy} onClick={() => setFields(null)}>
              {t("Standardauswahl wiederherstellen", "Restore the default selection")}
            </button>
          )}
        </section>

        <div className="sh-footer position-sticky z-5 flex justify-between gap-fixed-8 [background:var(--bg)] [border-top:theme(--spacing-fixed-1)_solid_var(--border)]">
          <button type="button" className="button compact primary" onClick={onClose}>
            {t("Fertig", "Done")}
          </button>
        </div>
        <p role="status" className="sr-only">
          {status}
        </p>
      </div>
    </Modal>
  );
}
