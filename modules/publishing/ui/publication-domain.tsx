"use client";
// The custom domain and look of a publication (modules/publishing/custom-domains.ts): the
// owner enters a host name, sets the TXT record shown here (the only proof
// accepted), verifies, and picks logo, accent colour, favicon and footer
// text. In the share dialog's "Web" tab: the domain as one row that unfolds,
// the look folded away under "Aussehen".
import { useT } from "@/modules/i18n/ui/i18n";
import { publishingError, usePublishingAction } from "./publishing-action";
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { useId, useState } from "react";
import { CaretRight, Copy, MagicWand } from "@phosphor-icons/react";
import { api } from "@/modules/ui/ui/ui";
import dynamic from "@/modules/ui/ui/lazy-view";
// The setup wizard loads when it opens.
const DomainWizard = dynamic(() => import("./domain-wizard").then((m) => ({ default: m.DomainWizard })), { ssr: false });

type Theme = { logo?: string; favicon?: string; accent?: string; footer?: string; hideBranding?: boolean };
type DomainState = {
  enabled: boolean;
  appHost?: string;
  domain: {
    host: string;
    verified: boolean;
    checkedAt: number | null;
    lastError: string | null;
    record: { type: string; name: string; value: string };
  } | null;
  theme: Theme;
};
type DomainRequest =
  | { pageId: string; action?: "domain.remove" }
  | { pageId: string; action: "domain.add"; host: string }
  | { pageId: string; action: "publication.theme"; theme: Theme };
const DEFAULT_ACCENT = "#3b3fd8";

export function PublicationDomain({
  pageId,
  title,
  pages = 1,
  editable,
  password,
  onError,
}: {
  pageId: string;
  // The publication's title and number of pages (for the wizard).
  title?: string;
  pages?: number;
  editable: boolean;
  password: boolean;
  onError: (message: string) => void;
}) {
  const t = useT();
  const id = useId();
  const initial = usePanelQuery(["publication-domain", pageId], async (signal) => {
    try {
      return await api<DomainState>("/api/domains?page=" + encodeURIComponent(pageId), undefined, {}, signal);
    } catch (cause) {
      if (!signal.aborted) onError(publishingError(cause));
      throw cause;
    }
  });
  const { busy, begin, finish } = usePublishingAction(pageId);
  const [updated, setState] = useState<DomainState | null>(null),
    [host, setHost] = useState(""),
    [draft, setTheme] = useState<Theme | null>(null),
    [open, setOpen] = useState(false),
    // "Eigene Domain einrichten …" (modules/publishing/ui/domain-wizard.tsx).
    [wizard, setWizard] = useState(false);
  const state = updated ?? initial.data;
  if (!state) {
    if (!initial.isError) return null;
    return <button className="button" disabled={initial.isFetching} onClick={() => initial.refetch()}>{t("Erneut versuchen", "Try again")}</button>;
  }
  const theme = draft ?? state.theme;
  const run = async (url: string, body: DomainRequest) => {
    if (!editable) return;
    const signal = begin();
    if (!signal) return;
    try {
      const next = await api<DomainState>(url, body);
      if (signal.aborted) return;
      setState(next);
      if (body.action === "publication.theme") setTheme((latest) => latest === draft ? null : latest);
    } catch (e) {
      if (!signal.aborted) onError(publishingError(e, state.domain?.record.value ?? ""));
    } finally {
      finish(signal);
    }
  };
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      onError(t("Kopieren nicht möglich.", "Copying failed."));
    }
  };
  const field = (key: "logo" | "favicon" | "footer", label: string, placeholder: string) => (
    <label className="publication-theme-field gap-fixed-4">
      <span>{label}</span>
      <input
        disabled={!editable}
        value={theme[key] || ""}
        placeholder={placeholder}
        maxLength={key === "footer" ? 300 : 500}
        onChange={(e) => setTheme({ ...theme, [key]: e.target.value })}
      />
    </label>
  );
  const domain = state.domain;
  const accent = theme.accent || DEFAULT_ACCENT;
  return (
    <>
      {wizard && editable && (
        <DomainWizard
          pageId={pageId}
          title={title || t("Ohne Titel", "Untitled")}
          pages={pages}
          initial={state}
          onChange={(next) => setState({ ...state, ...next })}
          onClose={() => {
            setWizard(false);
            setOpen(true);
          }}
        />
      )}
      {state.enabled && (
        <div className="sh-opt-block">
          <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
            <span className="sh-opt-label min-w-[0]" id={`${id}-domain`}>
              {t("Eigene Domain", "Custom domain")}
            </span>
            <button
              type="button"
              className="sh-value inline-flex items-center gap-fixed-4 p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-6)] text-end wrap-anywhere"
              aria-expanded={open}
              aria-controls={`${id}-domain-panel`}
              aria-describedby={`${id}-domain`}
              onClick={() => setOpen(!open)}
            >
              {domain ? (
                <>
                  {domain.host}
                  {!domain.verified && <span className="sh-value-note [font-size:var(--text-sm)]">{t("· noch nicht bestätigt", "· not verified yet")}</span>}
                </>
              ) : (
                t("Keine", "None")
              )}
              <CaretRight className="sh-caret" aria-hidden />
            </button>
          </div>
          <div className="sh-opt-panel publication-domain" id={`${id}-domain-panel`} hidden={!open}>
            {password ? (
              <p className="muted">{t("Veröffentlichungen mit Passwort lassen sich nicht unter einer eigenen Domain zeigen.", "Publications with a password cannot be shown under a custom domain.")}</p>
            ) : domain ? (
              <>
                <p>
                  <strong>{domain.host}</strong>{" "}
                  <span className={domain.verified ? "domain-verified" : "muted"}>
                    {domain.verified ? t("· bestätigt", "· verified") : t("· noch nicht bestätigt", "· not verified yet")}
                  </span>
                </p>
                {!domain.verified && (
                  <>
                    <p className="muted">
                      {t(
                        "Erstelle diesen TXT-Eintrag bei deinem DNS-Anbieter und richte die Domain per CNAME oder A-Eintrag auf diese Instanz. Bestätigt wird die Domain nur über den TXT-Eintrag. Das Zertifikat besorgt der Reverse Proxy.",
                        "Create this TXT record at your DNS provider and point the domain to this instance with a CNAME or A record. Only the TXT record verifies the domain. The reverse proxy obtains the certificate.",
                      )}
                    </p>
                    <div className="domain-record flex flex-wrap items-center gap-fixed-6">
                      <code>{domain.record.type}</code>
                      <code>{domain.record.name}</code>
                      <code>{domain.record.value}</code>
                      <button className="icon-button" aria-label={t("Wert kopieren", "Copy value")} onClick={() => copy(domain.record.value)}>
                        <Copy size={14} />
                      </button>
                    </div>
                    {domain.lastError && <p className="form-error text-danger [font-size:var(--text-md)] wrap-anywhere">{domain.lastError}</p>}
                  </>
                )}
                {editable && (
                  <div className="domain-actions">
                    {!domain.verified && (
                      <button className="button compact primary" disabled={busy} onClick={() => run("/api/domains/verify", { pageId })}>
                        {busy ? t("Wird geprüft …", "Checking …") : t("Jetzt prüfen", "Check now")}
                      </button>
                    )}
                    <button className="button compact" disabled={busy} onClick={() => run("/api/command", { action: "domain.remove", pageId })}>
                      {t("Domain entfernen", "Remove domain")}
                    </button>
                  </div>
                )}
              </>
            ) : editable ? (
              <>
              <div className="domain-add">
                <input value={host} placeholder="docs.example.org" aria-label={t("Domain", "Domain")} onChange={(e) => setHost(e.target.value)} />
                <button
                  className="button compact"
                  disabled={busy || !host.trim()}
                  onClick={() => run("/api/command", { action: "domain.add", pageId, host: host.trim() })}
                >
                  {t("Domain hinzufügen", "Add domain")}
                </button>
              </div>
              <button type="button" className="button compact primary domain-wizard-open" disabled={busy} onClick={() => setWizard(true)}>
                <MagicWand size={14} aria-hidden /> {t("Eigene Domain einrichten …", "Set up a custom domain …")}
              </button>
              </>
            ) : (
              <p className="muted">{t("Keine eigene Domain.", "No custom domain.")}</p>
            )}
          </div>
        </div>
      )}
      <details className="sh-appearance [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)]">
        <summary>
          <CaretRight className="sh-caret" aria-hidden />
          <strong>{t("Aussehen", "Appearance")}</strong>
          <small>{t("Logo, Favicon, Akzentfarbe, Fußzeile", "Logo, favicon, accent colour, footer")}</small>
        </summary>
        <div className="sh-appearance-body">
          {field("logo", t("Logo (HTTPS-Adresse oder /api/files/…)", "Logo (HTTPS address or /api/files/…)"), "https://example.org/logo.svg")}
          {field("favicon", t("Favicon", "Favicon"), "https://example.org/favicon.png")}
          <div className="sh-grid-2 display-grid">
            <div className="field-group">
              <span id={`${id}-accent`}>{t("Akzentfarbe", "Accent colour")}</span>
              <span className="sh-color flex items-center gap-fixed-8 min-h-fixed-34">
                <input
                  type="color"
                  aria-labelledby={`${id}-accent`}
                  disabled={!editable}
                  value={accent}
                  onChange={(e) => setTheme({ ...theme, accent: e.target.value })}
                />
                <code>{accent}</code>
              </span>
            </div>
            {field("footer", t("Text in der Fußzeile", "Footer text"), t("z. B. © Muster GmbH", "e.g. © Example Ltd"))}
          </div>
          <div className="sh-opt relative flex items-center justify-between min-h-fixed-42 p-[theme(--spacing-fixed-4)_0]">
            <span className="sh-opt-label min-w-[0]" id={`${id}-branding`}>
              {t("„Mit K-Note veröffentlicht“ ausblenden", "Hide “Published with K-Note”")}
            </span>
            <button
              type="button"
              role="switch"
              className="switch"
              aria-checked={!!theme.hideBranding}
              aria-labelledby={`${id}-branding`}
              disabled={!editable}
              onClick={() => setTheme({ ...theme, hideBranding: !theme.hideBranding })}
            >
              <span />
            </button>
          </div>
          {editable && (
            <div className="sh-form-actions flex flex-wrap justify-end gap-fixed-8 mt-fixed-2">
              <button className="button compact" disabled={busy} onClick={() => run("/api/command", { action: "publication.theme", pageId, theme })}>
                {t("Aussehen speichern", "Save appearance")}
              </button>
            </div>
          )}
        </div>
      </details>
    </>
  );
}
