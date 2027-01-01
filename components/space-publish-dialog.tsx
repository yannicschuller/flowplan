"use client";
// "Im Web veröffentlichen …" in a space's menu (lib/space-publication.ts):
// the whole space as one website – all its pages in the side bar's tree,
// new ones joining by themselves – with a start page, and the options of a
// page's publication (side bar, copying, arrow after links, look, password,
// end date, custom domain). Loaded on demand (components/workspace-app.tsx).
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ArrowSquareOut, CaretRight, Globe } from "@phosphor-icons/react";
import { CopyButton } from "./confirm-button";
import { useT } from "./i18n";
import { api, Modal } from "./ui";
import { LoadState } from "./load-state";
import { Select } from "./select";
import { ListSkeleton } from "./skeleton";
import { Hint } from "./share-hint";
import { confirmDanger } from "./confirm-dialog";
import { PublicationLook } from "./share-dialog";
import { ExpiryEditor, PasswordEditor, formatExpiry } from "./link-protection";
import { PublicationDomain } from "./publication-domain";
import { PublicSharingNote, usePublicSharing } from "./public-sharing-note";
import { clientPublicBase } from "@/lib/public-pages";
import type { PublicAppearance, PublicAppearanceChange } from "@/lib/public-appearance";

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
  const [failed, setFailed] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [protection, setProtection] = useState<"password" | "expiry" | null>(null);
  const [start, setStart] = useState(initial?.startPageId || initial?.pages[0]?.id || "");
  const sharing = usePublicSharing(true);
  const mayShare = !sharing || sharing.allowed;
  const reportError = useRef(onError);
  useEffect(() => {
    reportError.current = onError;
  }, [onError]);
  const run = useRef(0),
    there = useRef(!!initial);
  const load = useCallback(async () => {
    const mine = ++run.current;
    setFailed(null);
    try {
      const next = await api<SpacePublicationState>("/api/command", { action: "space.publication", spaceId });
      if (mine !== run.current) return;
      there.current = true;
      setState(next);
      setStart((s) => next.startPageId || s || next.pages[0]?.id || "");
    } catch (e) {
      if (mine !== run.current) return;
      // Already open: what is shown stays. Otherwise the dialog itself says it.
      if (there.current) reportError.current((e as Error).message);
      else setFailed(e);
    }
  }, [spaceId]);
  useEffect(() => {
    if (!initial) void load();
  }, [initial, load]);
  const publish = async (patch: { enabled: boolean; startPageId?: string; allowCopy?: boolean; externalLinkIcon?: boolean; sidebar?: boolean; appearance?: PublicAppearanceChange }) => {
    setBusy(true);
    try {
      const next = await api<SpacePublicationState>("/api/command", {
        action: "space.publish",
        spaceId,
        ...patch,
        ...(patch.enabled && !patch.startPageId && start ? { startPageId: start } : {}),
      });
      setState(next);
      if (next.startPageId) setStart(next.startPageId);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const protect = async (patch: Record<string, unknown>) => {
    await api("/api/command", { action: "publication.protect", pageId: state?.startPageId, ...patch });
    await load();
  };
  const published = !!state?.published;
  const url = state?.token ? `${clientPublicBase()}/share/${state.token}` : "";
  const settings = state?.settings;
  const editable = !!state?.editable;
  const [now] = useState(() => Date.now());
  const expiresAt = settings?.expiresAt ?? null;
  const expiry = expiresAt ? (expiresAt <= now ? t("abgelaufen", "expired") : formatExpiry(expiresAt)) : t("Nie", "Never");
  const switchRow = (key: string, label: string, checked: boolean, onClick: () => void, hint?: string) => (
    <div className="sh-opt">
      <span className="sh-opt-label">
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
      {!state && (
        <LoadState size="sm" error={failed} onRetry={() => void load()}>
          <ListSkeleton rows={3} />
        </LoadState>
      )}
      {state && (
        <div className="sh-root" data-published={published || undefined}>
          <div className="sh-publish">
            <span className="sh-publish-icon" aria-hidden>
              <Globe />
            </span>
            <span className="sh-who">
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
                void publish({ enabled: !published });
              }}
            >
              <span />
            </button>
          </div>
          {state.encrypted && (
            <p className="sh-publish-reason" role="note">
              {t("Verschlüsselte Bereiche lassen sich nicht veröffentlichen.", "Encrypted spaces can't be published.")}
            </p>
          )}
          {!state.editable && (
            <p className="sh-publish-reason" role="note">
              {t("Zum Veröffentlichen brauchst du Bearbeitungsrechte im Bereich.", "Publishing needs edit rights in the space.")}
            </p>
          )}
          {!published && editable && <PublicSharingNote status={sharing} />}
          {state.pages.length > 0 && !state.encrypted && (
            <div className="sh-opt">
              <span className="sh-opt-label">
                <span id={`${id}-start`}>{t("Startseite", "Start page")}</span>
                <Hint text={t("Die Seite, die der Link öffnet. Die anderen Seiten stehen in der Seitenleiste.", "The page the link opens. The other pages are in the side bar.")} />
              </span>
              <Select
                aria-labelledby={`${id}-start`}
                value={start}
                disabled={!editable || busy}
                onChange={(e) => {
                  setStart(e.target.value);
                  if (published) void publish({ enabled: true, startPageId: e.target.value });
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
            <p className="sh-publish-reason" role="alert">
              {t("Die Startseite liegt nicht mehr in diesem Bereich. Wähle eine neue, damit die Veröffentlichung wieder erreichbar ist.", "The start page is no longer in this space. Choose a new one to make the publication reachable again.")}
            </p>
          )}
          {published && settings && (
            <>
              <div className="sh-url">
                <input readOnly aria-label={t("Öffentlicher Link", "Public link")} value={url} onFocus={(e) => e.target.select()} />
                <CopyButton className="button compact" value={url} />
                <a className="icon-button" href={url} target="_blank" rel="noopener noreferrer" aria-label={t("Veröffentlichte Seite öffnen", "Open the published page")}>
                  <ArrowSquareOut aria-hidden />
                </a>
              </div>
              <div className="sh-opts">
                {switchRow(
                  "sidebar",
                  t("Seitenleiste mit allen veröffentlichten Seiten", "Side bar with all published pages"),
                  settings.sidebar,
                  () => void publish({ enabled: true, sidebar: !settings.sidebar }),
                  t("Ab zwei Seiten: links der Baum der Seiten mit Suche, auf dem Handy über die Menütaste.", "From two pages on: the tree of pages with search on the left, on phones behind the menu button."),
                )}
                {switchRow(
                  "copy",
                  t("Besucher dürfen eine Kopie in ihren Arbeitsbereich übernehmen", "Visitors may copy it into their workspace"),
                  settings.allowCopy,
                  () => void publish({ enabled: true, allowCopy: !settings.allowCopy }),
                )}
                {switchRow(
                  "link-icon",
                  t("Pfeil ↗ hinter Links zeigen", "Show ↗ arrow after links"),
                  settings.externalLinkIcon,
                  () => void publish({ enabled: true, externalLinkIcon: !settings.externalLinkIcon }),
                )}
                <PublicationLook appearance={settings.appearance} editable={editable && !busy} onChange={(appearance) => void publish({ enabled: true, appearance })} />
                {(
                  [
                    ["password", t("Passwort", "Password"), settings.password ? t("Festgelegt", "Set||state") : t("Ohne", "None||password")],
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
                          id={`${id}-${key}-value`}
                          aria-labelledby={`${id}-${key} ${id}-${key}-value`}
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
              <p className="sh-note sh-web-note">
                {settings.count === 1 ? t("1 Seite veröffentlicht.", "1 page published.") : t(`${settings.count} Seiten veröffentlicht.`, `${settings.count} pages published.`)}{" "}
                {t("Kommentare und Mitgliederangaben bleiben privat.", "Comments and member details stay private.")}
              </p>
            </>
          )}
          <div className="sh-footer">
            <button type="button" className="button compact primary" onClick={onClose}>
              {t("Fertig", "Done")}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
