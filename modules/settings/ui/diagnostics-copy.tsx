"use client";
// "Für Bug-Report kopieren" (#630): the installation details in one line –
// the backend part from the server (modules/admin/diagnostics.ts, the instance details
// only for administrators), the frontend part read here in the browser
// (modules/admin/diagnostics-text.ts) – shown read-only and copied with one click.
// Settings → Über Flowplan passes the backend part from the boot data;
// without it (Administration → Name & Version) it is fetched once.
import { useSettingsResource } from "./panel-resource";
import { useState, useSyncExternalStore } from "react";
import { Copy } from "@phosphor-icons/react";
import { clientDiagnostics, currentClientHints, diagnosticsText, type BackendDiagnostics } from "@/modules/admin/diagnostics-text";
import { CopyButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingRow } from "@/modules/settings-kit/ui/settings-ui";

const noSubscribe = () => () => {};
let clientCache: ReturnType<typeof clientDiagnostics> | null = null;
const readClient = () => (clientCache ??= clientDiagnostics(currentClientHints()));

export function DiagnosticsCopy({ backend, anchor }: { backend?: BackendDiagnostics | null; anchor?: string }) {
  const t = useT();
  const { query } = useSettingsResource<BackendDiagnostics>("/api/diagnostics", { enabled: !backend });
  const [refused, setRefused] = useState("");
  const client = useSyncExternalStore(noSubscribe, readClient, () => null);
  const data = backend ?? query.data;
  const text = data && client ? diagnosticsText(data, client) : "";
  const copyText = () => {
    setRefused("");
    return text;
  };
  return (
    <SettingRow
      anchor={anchor}
      wide
      label={t("Für Bug-Report kopieren", "Copy for bug report")}
      description={
        data?.scope === "admin"
          ? t(
              "Version, Build, Node.js, Installationsart, Datenbank, Speicher und Betriebsart dieser Instanz und dein Gerät – zum Einfügen in einen Bug-Report. Ohne Namen, Adressen oder Hosts.",
              "Version, build, Node.js, install method, database, storage and mode of this instance, and your device – to paste into a bug report. No names, addresses or hosts.",
            )
          : t(
              "Version und Build dieser Instanz und dein Gerät – zum Einfügen in einen Bug-Report. Ohne Namen, Adressen oder Hosts.",
              "Version and build of this instance, and your device – to paste into a bug report. No names, addresses or hosts.",
            )
      }
    >
      <div className="about-diagnostics flex flex-col gap-fixed-8 w-full min-w-[0]">
        <code className="about-diagnostics-text block p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-10)] [background:var(--bg)] text-foreground whitespace-pre-wrap wrap-anywhere [user-select:all]" data-testid="diagnostics-text" aria-label={t("Installationsdetails", "Installation details")}>
          {text || t("Wird geladen …", "Loading …")}
        </code>
        <div className="about-diagnostics-actions flex flex-wrap items-center gap-[theme(--spacing-fixed-6)_theme(--spacing-fixed-12)]">
          {/* Refused (an old web view, a denied permission): the text is
              selected, so ⌘C / Ctrl+C or the system's menu copies it. */}
          <CopyButton className="button" icon={<Copy size={16} aria-hidden="true" />} value={copyText} disabled={!text} onRefused={setRefused}>
            {t("Für Bug-Report kopieren", "Copy for bug report")}
          </CopyButton>
          <span role="status" className="about-diagnostics-status text-muted-foreground [font-size:var(--text-md)]">
            {refused}
          </span>
        </div>
      </div>
    </SettingRow>
  );
}
