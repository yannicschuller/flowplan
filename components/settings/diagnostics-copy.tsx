"use client";
// "Für Bug-Report kopieren" (#630): the installation details in one line –
// the backend part from the server (lib/diagnostics.ts, the instance details
// only for administrators), the frontend part read here in the browser
// (lib/diagnostics-text.ts) – shown read-only and copied with one click.
// Settings → Über Flowplan passes the backend part from the boot data;
// without it (Administration → Name & Version) it is fetched once.
import { useEffect, useState, useSyncExternalStore } from "react";
import { Copy } from "@phosphor-icons/react";
import { clientDiagnostics, currentClientHints, diagnosticsText, type BackendDiagnostics } from "@/lib/diagnostics-text";
import { CopyButton } from "../confirm-button";
import { useT } from "../i18n";
import { SettingRow } from "../settings-ui";

const noSubscribe = () => () => {};
let clientCache: ReturnType<typeof clientDiagnostics> | null = null;
const readClient = () => (clientCache ??= clientDiagnostics(currentClientHints()));

export function DiagnosticsCopy({ backend, anchor }: { backend?: BackendDiagnostics | null; anchor?: string }) {
  const t = useT();
  const [fetched, setFetched] = useState<BackendDiagnostics | null>(null);
  const [refused, setRefused] = useState("");
  const client = useSyncExternalStore(noSubscribe, readClient, () => null);
  const data = backend ?? fetched;
  useEffect(() => {
    if (backend) return;
    let gone = false;
    fetch("/api/diagnostics", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<BackendDiagnostics>) : null))
      .then((d) => !gone && d && setFetched(d))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [backend]);
  const text = data && client ? diagnosticsText(data, client) : "";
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
      <div className="about-diagnostics">
        <code className="about-diagnostics-text" data-testid="diagnostics-text" aria-label={t("Installationsdetails", "Installation details")}>
          {text || t("Wird geladen …", "Loading …")}
        </code>
        <div className="about-diagnostics-actions">
          {/* Refused (an old web view, a denied permission): the text is
              selected, so ⌘C / Ctrl+C or the system's menu copies it. */}
          <CopyButton className="button" icon={<Copy size={16} aria-hidden="true" />} value={text} disabled={!text} onRefused={setRefused}>
            {t("Für Bug-Report kopieren", "Copy for bug report")}
          </CopyButton>
          <span role="status" className="about-diagnostics-status">
            {refused}
          </span>
        </div>
      </div>
    </SettingRow>
  );
}
