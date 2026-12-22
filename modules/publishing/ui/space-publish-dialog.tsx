"use client";
// "Im Web veröffentlichen …" in a space's menu (modules/publishing/space-publication.ts):
// the whole space as one website – all its pages in the side bar's tree,
// new ones joining by themselves – with a start page, and the options of a
// page's publication (side bar, copying, arrow after links, look, password,
// end date, custom domain). Loaded on demand (modules/app-shell/ui/workspace-app.tsx).
import { useCallback, useId, useState } from "react";
import { ArrowSquareOut, Check, Copy, Globe } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, Modal } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { Select } from "@/modules/ui/ui/select";
import { Hint } from "@/modules/workspaces/ui/share-hint";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { PublicationLook } from "./share-dialog";
import { ExpiryEditor, PasswordEditor, formatExpiry, type ProtectionPatch, type ShareResult } from "./link-protection";
import { PublicationDomain } from "./publication-domain";
import { PublicSharingNote, usePublicSharing } from "./public-sharing-note";
import { clientPublicBase } from "@/modules/publishing/public-pages";
import type { PublicAppearance, PublicAppearanceChange } from "@/modules/publishing/public-appearance";

export type SpacePublicationState = {
  spaceId: string;
  name: string;
  editable: boolean;
  encrypted: boolean;
  pages: { id: string; title: string; icon: string | null; kind: string }[];
  published: boolean;
  token: string | null;
  startPageId: string | null;
  startMissing: boolean;
  settings: {
    count: number;
    allowCopy: boolean;
    externalLinkIcon: boolean;
    appearance?: PublicAppearance;
    password: boolean;
    expiresAt: number | null;
    sidebar: boolean;
  } | null;
};

export default function SpacePublishDialog({
  spaceId,
  onClose,
  onError,
  initial,
}: {
  spaceId: string;
  onClose: () => void;
  onError: (message: string) => void;
  // For the gallery: the state without asking the server first.
  initial?: SpacePublicationState;
}) {
  const t = useT();
  const id = useId();
  const [state, setState] = useState<SpacePublicationState | null>(initial ?? null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [protection, setProtection] = useState<"password" | "expiry" | null>(null);
  const [start, setStart] = useState(initial?.startPageId || initial?.pages[0]?.id || "");
  const sharing = usePublicSharing(true);
  const mayShare = !sharing || sharing.allowed;
  const fetchState = useCallback(() => api<SpacePublicationState>("/api/command", { action: "space.publication", spaceId }), [spaceId]);
  const applyState = (next: SpacePublicationState) => {
    setState(next);
    setStart((s) => next.startPageId || s || next.pages[0]?.id || "");
  };
  const load = async () => {
    try {
      applyState(await fetchState());
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };
  // Asked once on opening; the gallery passes the state instead.
  const firstState = useCallback(async () => (initial ? null : await fetchState()), [initial, fetchState]);
  useAbortableTask(firstState, {
    onSuccess: (next) => {
      if (next) applyState(next);
    },
    onError: (e) => onError(e.message),
  });
  const publish = async (patch: { enabled: boolean; startPageId?: string; allowCopy?: boolean; externalLinkIcon?: boolean; sidebar?: boolean; appearance?: PublicAppearanceChange }) => {
    setBusy(true);
    try {
      const body = { action: "space.publish", spaceId, ...patch };
      if (patch.enabled && !patch.startPageId && start) body.startPageId = start;
      const next = await api<SpacePublicationState>("/api/command", body);
      setState(next);
      if (next.startPageId) setStart(next.startPageId);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const protect = async (patch: ProtectionPatch): Promise<ShareResult> => {
    await api("/api/command", { action: "publication.protect", pageId: state?.startPageId, ...patch });
    await load();
    return true;
  };
  const published = !!state?.published;
  const url = state?.token ? `${clientPublicBase()}/share/${state.token}` : "";
  const settings = state?.settings;
  const editable = !!state?.editable;
  const [now] = useState(() => Date.now());
  const expiresAt = settings?.expiresAt ?? null;
  const expiry = expiresAt ? (expiresAt <= now ? t("abgelaufen", "expired") : formatExpiry(expiresAt)) : t("Nie", "Never");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onError(t("Der Link konnte nicht kopiert werden. Bitte erlaube den Zugriff auf die Zwischenablage.", "The link could not be copied. Please allow access to the clipboard."));
    }
  };
  const switchRow = (key: string, label: string, checked: boolean, onClick: () => void, hint?: string) => (
    <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
      <span className="sh-opt-label min-w-[0]">
        <span id={`${id}-${key}`}>{label}</span>
        {hint && <Hint text={hint} />}
      </span>
      <button type="button" role="switch" className="switch" aria-checked={checked} aria-labelledby={`${id}-${key}`} disabled={!editable || busy} onClick={onClick}>
        <span />
      </button>
    </div>
  );
  return (
    <Modal open onClose={onClose} title={t("Bereich im Web veröffentlichen", "Publish space on the web")} subtitle={state?.name} className="share-dialog space-publish-dialog">
      {state && (
        <div className="sh-root flex flex-col [font-size:var(--text-md-plus)]" data-published={published || undefined}>
          <div className="sh-publish flex items-center gap-fixed-12 p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-14)]">
            <span className="sh-publish-icon inline-flex text-primary" aria-hidden>
              <Globe />
            </span>
            <span className="sh-who flex min-w-[0]">
              <strong id={`${id}-publish`}>{t("Im Web veröffentlichen", "Publish on the web")}</strong>
              <small id={`${id}-publish-note`}>
                {t(
                  "Jeder mit dem Link kann alle Seiten des Bereichs lesen – auch neue. Nicht dabei: Seiten, die du nicht bearbeiten darfst, Journale mit PIN und Workflow-Seiten.",
                  "Anyone with the link can read every page of the space – new ones too. Not included: pages you can't edit, journals with a PIN and workflow pages.",
                )}
              </small>
            </span>
            <button
              type="button"
              role="switch"
              className="switch"
              aria-checked={published}
              aria-labelledby={`${id}-publish`}
              aria-describedby={`${id}-publish-note`}
              disabled={!editable || busy || state.encrypted || (!published && (!mayShare || !state.pages.length))}
              onClick={async () => {
                // Off asks first (#1413): every link already sent stops
                // working; on again brings back the same address.
                if (
                  published &&
                  !(await confirmDanger(
                    t(
                      "Den Bereich nicht mehr im Web veröffentlichen? Jeder bereits verschickte Link funktioniert dann nicht mehr. Schaltest du es wieder ein, gilt dieselbe Adresse mit denselben Einstellungen.",
                      "Stop publishing the space on the web? Every link you already sent stops working. If you switch it on again, the same address with the same settings comes back.",
                    ),
                    t("Nicht mehr veröffentlichen", "Stop publishing"),
                  ))
                )
                  return;
                await publish({ enabled: !published });
              }}

            >
              <span />
            </button>
          </div>
          {state.encrypted && (
            <p className="sh-publish-reason m-[theme(--spacing-fixed-8)_theme(--spacing-fixed-2)_0] text-secondary-text [font-size:var(--text-md)] [line-height:1.45]" role="note">
              {t("Verschlüsselte Bereiche lassen sich nicht veröffentlichen.", "Encrypted spaces can't be published.")}
            </p>
          )}
          {!state.editable && (
            <p className="sh-publish-reason m-[theme(--spacing-fixed-8)_theme(--spacing-fixed-2)_0] text-secondary-text [font-size:var(--text-md)] [line-height:1.45]" role="note">
              {t("Zum Veröffentlichen brauchst du Bearbeitungsrechte im Bereich.", "Publishing needs edit rights in the space.")}
            </p>
          )}
          {!published && editable && <PublicSharingNote status={sharing} />}
          {state.pages.length > 0 && !state.encrypted && (
            <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
              <span className="sh-opt-label min-w-[0]">
                <span id={`${id}-start`}>{t("Startseite", "Start page")}</span>
                <Hint text={t("Die Seite, die der Link öffnet. Die anderen Seiten stehen in der Seitenleiste.", "The page the link opens. The other pages are in the side bar.")} />
              </span>
              <Select
                aria-labelledby={`${id}-start`}
                value={start}
                disabled={!editable || busy}
                onChange={async (e) => {
                  setStart(e.target.value);
                  if (published) await publish({ enabled: true, startPageId: e.target.value });
                }}
              >
                {state.pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title || t("Ohne Titel", "Untitled")}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {published && state.startMissing && (
            <p className="sh-publish-reason m-[theme(--spacing-fixed-8)_theme(--spacing-fixed-2)_0] text-secondary-text [font-size:var(--text-md)] [line-height:1.45]" role="alert">
              {t("Die Startseite liegt nicht mehr in diesem Bereich. Wähle eine neue, damit die Veröffentlichung wieder erreichbar ist.", "The start page is no longer in this space. Choose a new one to make the publication reachable again.")}
            </p>
          )}
          {published && settings && (
            <>
              <div className="sh-url flex gap-fixed-6 items-center">
                <input readOnly aria-label={t("Öffentlicher Link", "Public link")} value={url} onFocus={(e) => e.target.select()} />
                <button type="button" className="button compact" onClick={copy}>
                  {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                  {t("Kopieren", "Copy")}
                </button>
                <a className="icon-button" href={url} target="_blank" rel="noopener noreferrer" aria-label={t("Veröffentlichte Seite öffnen", "Open the published page")}>
                  <ArrowSquareOut aria-hidden />
                </a>
              </div>
              <div className="sh-opts mt-fixed-10">
                {switchRow(
                  "sidebar",
                  t("Seitenleiste mit allen veröffentlichten Seiten", "Side bar with all published pages"),
                  settings.sidebar,
                  () => publish({ enabled: true, sidebar: !settings.sidebar }),
                  t("Ab zwei Seiten: links der Baum der Seiten mit Suche, auf dem Handy über die Menütaste.", "From two pages on: the tree of pages with search on the left, on phones behind the menu button."),
                )}
                {switchRow(
                  "copy",
                  t("Besucher dürfen eine Kopie in ihren Arbeitsbereich übernehmen", "Visitors may copy it into their workspace"),
                  settings.allowCopy,
                  () => publish({ enabled: true, allowCopy: !settings.allowCopy }),
                )}
                {switchRow(
                  "link-icon",
                  t("Pfeil ↗ hinter Links zeigen", "Show ↗ arrow after links"),
                  settings.externalLinkIcon,
                  () => publish({ enabled: true, externalLinkIcon: !settings.externalLinkIcon }),
                )}
                <PublicationLook appearance={settings.appearance} editable={editable && !busy} onChange={(appearance) => publish({ enabled: true, appearance })} />
                {(
                  [
                    ["password", t("Passwort", "Password"), settings.password ? t("Festgelegt", "Set||state") : t("Ohne", "None||password")],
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
                        </button>
                      ) : (
                        <span className="sh-value inline-flex items-center gap-fixed-4 p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-6)] text-end wrap-anywhere">{value}</span>
                      )}
                    </div>
                    {editable && (
                      <div className="sh-opt-panel" id={`${id}-${key}-panel`} hidden={protection !== key}>
                        {key === "password" ? (
                          <PasswordEditor label={t("öffentlichen Link", "public link")} password={settings.password} onSave={protect} />
                        ) : (
                          <ExpiryEditor label={t("öffentlichen Link", "public link")} expiresAt={expiresAt} onSave={protect} />
                        )}
                      </div>
                    )}
                  </div>
                ))}
                {state.startPageId && (
                  <PublicationDomain pageId={state.startPageId} title={state.name} pages={settings.count} editable={editable} password={settings.password} onError={onError} />
                )}
              </div>
              <p className="sh-note sh-web-note flex flex-wrap items-center gap-[0_theme(--spacing-fixed-4)]">
                {settings.count === 1 ? t("1 Seite veröffentlicht.", "1 page published.") : t(`${settings.count} Seiten veröffentlicht.`, `${settings.count} pages published.`)}{" "}
                {t("Kommentare und Mitgliederangaben bleiben privat.", "Comments and member details stay private.")}
              </p>
            </>
          )}
          <div className="sh-footer position-sticky z-5 flex justify-between gap-fixed-8 [background:var(--bg)] [border-top:theme(--spacing-fixed-1)_solid_var(--border)]">
            <button type="button" className="button compact primary" onClick={onClose}>
              {t("Fertig", "Done")}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
