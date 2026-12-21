"use client";
// Settings → Über Flowplan: the running version, the licence (AGPL-3.0) with
// the source of what runs here, links to website, docs, community and bug
// reports, and the terms for switchers (#1374). The source shown is decided on
// the server (modules/instance/about.ts): FLOWPLAN_SOURCE_URL.
import { formatDateTime } from "@/modules/ui/clock";
import type { ReactNode } from "react";
import { ArrowCircleUp, ArrowSquareOut, Megaphone } from "@phosphor-icons/react";
import { openWhatsNew } from "@/modules/instance/update-notes-client";
import { DISCORD_URL, ISSUES_URL, LICENSE_URL } from "@/modules/instance/about";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { docsLanguage } from "@/modules/i18n/i18n";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { StatusBadge } from "@/modules/ui/ui/form-primitives";
import { useUserSettings } from "../user-context";
import { DiagnosticsCopy } from "../diagnostics-copy";
import { MigrationTermsButton } from "@/modules/onboarding/ui/migration-terms";

function External({ href, children, label }: { href: string; children: ReactNode; label?: string }) {
  const t = useT();
  return (
    <a className="about-link inline-flex items-center gap-fixed-6 min-w-[0] min-h-fixed-32 [font-weight:500]" href={href} target="_blank" rel="noopener" aria-label={label ? `${label} (${t("öffnet in neuem Tab", "opens in a new tab")})` : undefined}>
      <span>{children}</span>
      <ArrowSquareOut size={14} aria-hidden />
    </a>
  );
}

// "https://github.com/a/b" → "github.com/a/b"
const shortUrl = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

export default function AboutSection() {
  const t = useT();
  const locale = useLocale();
  const { boot } = useUserSettings();
  const about = boot.instance?.about;
  const docsUrl = `https://docs.flowplan.org/${docsLanguage(locale)}`;
  const source = about?.sourceUrl || "https://github.com/anhdd-kuro/knote";
  const channel = about?.channel === "beta" ? t("Beta", "Beta") : about?.channel === "release" ? t("Release", "Release") : "";
  return (
    <>
      <SettingGroup id="version" title={t("Version", "Version")}>
        <SettingRow
          label={t("Laufende Version", "Running version")}
          description={about?.builtAt ? t(`Gebaut am ${formatDateTime(new Date(about.builtAt), LOCALE_TAG)}`, `Built on ${formatDateTime(new Date(about.builtAt), LOCALE_TAG)}`) : undefined}
        >
          <span className="about-version flex flex-wrap items-center gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-10)]">
            <strong>{about?.version ? `K-Note ${about.version}` : t("Version unbekannt", "Version unknown")}</strong>
            {channel && (
              <StatusBadge tone={about?.channel === "beta" ? "warn" : "ok"} title={about?.channel === "beta" ? t("Vorabversion (Docker-Tag :beta)", "Pre-release (Docker tag :beta)") : t("Veröffentlichte Version", "Published release")}>
                {channel}
              </StatusBadge>
            )}
            {about?.commit &&
              (about.commitUrl ? (
                <a href={about.commitUrl} target="_blank" rel="noopener" title={t(`Commit ${about.commit} auf GitHub ansehen`, `View commit ${about.commit} on GitHub`)}>
                  <code>{about.commit.slice(0, 7)}</code>
                </a>
              ) : (
                <code title={t(`Commit ${about.commit}`, `Commit ${about.commit}`)}>{about.commit.slice(0, 7)}</code>
              ))}
          </span>
        </SettingRow>
        {/* "Für Bug-Report kopieren" (#630): installation details in one line. */}
        <DiagnosticsCopy anchor="bug-report" backend={about?.diagnostics} />
        {/* "Was ist neu" (#223): the release notes bundled with this version. */}
        <SettingRow anchor="whats-new" label={t("Was ist neu", "What’s new")} description={t("Die Versionshinweise der letzten Versionen.", "The release notes of the latest versions.")}>
          <button type="button" className="button" onClick={openWhatsNew}>
            <Megaphone size={16} aria-hidden="true" />
            {t("Was ist neu anzeigen", "Show what’s new")}
          </button>
        </SettingRow>
        {about?.update && (
          <div className="callout about-update flex-wrap" role="status">
            <ArrowCircleUp size={18} aria-hidden />
            <span>{t(`K-Note ${about.update.latest} ist verfügbar.`, `K-Note ${about.update.latest} is available.`)}</span>
            <a href="#settings/instance/general">{t("Zur Instanz", "Go to the instance")}</a>
          </div>
        )}
      </SettingGroup>
      <SettingGroup id="licence" title={t("Lizenz & Quellcode", "Licence & source code")}>
        <SettingRow
          // A non-breaking hyphen: "AGPL-3.0" stays on one line on phones.
          label={t("K-Note ist freie Software unter der GNU AGPL‑3.0", "K-Note is free software under the GNU AGPL‑3.0")}
          description={t(
            "Du darfst K-Note nutzen, verändern und weitergeben. Wer eine veränderte Fassung für andere betreibt, stellt ihnen deren Quellcode bereit.",
            "You may use, change and share K-Note. Whoever runs a changed version for others offers them its source code.",
          )}
        >
          <External href={LICENSE_URL} label={t("Lizenztext", "Licence text")}>
            {t("Lizenztext", "Licence text")}
          </External>
        </SettingRow>
        <SettingRow
          anchor="source"
          label={t("Quellcode", "Source code")}
          description={about?.customSource ? t("Der Quellcode des Codes, der auf dieser Instanz läuft.", "The source of the code running on this instance.") : t("Der Quellcode von K-Note auf GitHub.", "K-Note’s source code on GitHub.")}
        >
          <External href={source} label={t("Quellcode", "Source code")}>
            <span className="about-url">{shortUrl(source)}</span>
          </External>
        </SettingRow>
        <p className="about-copyright m-[0] p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-22)_theme(--spacing-fixed-14)] [border-top:theme(--spacing-fixed-1)_solid_var(--border)] text-muted-foreground [font-size:var(--text-md)]">{t("© Yannic Schuller und Mitwirkende", "© Yannic Schuller and contributors")}</p>
      </SettingGroup>
      <SettingGroup id="links" title={t("Links", "Links")}>
        <SettingRow label={t("Website", "Website")} description={t("Was K-Note ist und kann.", "What K-Note is and does.")}>
          <External href="https://flowplan.org" label={t("Website", "Website")}>
            flowplan.org
          </External>
        </SettingRow>
        <SettingRow label={t("Dokumentation", "Documentation")} description={t("Anleitungen für jede Funktion.", "Guides for every feature.")}>
          <External href={docsUrl} label={t("Dokumentation", "Documentation")}>
            docs.flowplan.org
          </External>
        </SettingRow>
        {/* The introduction's term table again (#1374). */}
        <SettingRow
          anchor="glossary"
          label={t("Begriffe für Umsteiger", "Terms for switchers")}
          description={t(
            "Was du aus Notion, AFFiNE, Obsidian und anderen Werkzeugen kennst – und wie es in K-Note heißt.",
            "What you know from Notion, AFFiNE, Obsidian and other tools – and what it is called in K-Note.",
          )}
        >
          <MigrationTermsButton />
        </SettingRow>
        <SettingRow label={t("Community", "Community")} description={t("Fragen stellen und Ideen teilen auf Discord.", "Ask questions and share ideas on Discord.")}>
          <External href={DISCORD_URL} label="Discord">
            Discord
          </External>
        </SettingRow>
        <SettingRow
          anchor="bug"
          label={t("Fehler melden", "Report a bug")}
          description={t("Auf GitHub – füg am besten die Zeile von „Für Bug-Report kopieren“ oben ein.", "On GitHub – ideally with the line from “Copy for bug report” above.")}
        >
          <External href={ISSUES_URL} label={t("Fehler melden", "Report a bug")}>
            {t("GitHub Issues", "GitHub issues")}
          </External>
        </SettingRow>
      </SettingGroup>
    </>
  );
}
