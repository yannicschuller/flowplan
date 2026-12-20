"use client";
// Administration → Instanz → Einstellungen exportieren / importieren (#447):
// the instance settings file (modules/admin-console/settings-file.ts) – instance, AI and
// limits in one JSON file without secrets. Export, paste or open a file,
// "Prüfen" lists every change and every error, "Übernehmen" applies them
// all at once. Built like the limits file (./limits-file.tsx) and shares
// its wording of the limits' changes and errors.
import { z } from "zod";
import { QUOTA_PERIODS, QUOTA_SCOPES } from "@/modules/shared/quota-shared";
import { USER_LIMIT_FIELDS } from "@/modules/shared/user-limit-types";
import { useAdminAction } from "./parts";
import { confirmAsk } from "@/modules/ui/ui/confirm-dialog";
import { useState } from "react";
import { DownloadSimple, UploadSimple } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { useAdminData } from "../admin-context";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import type { SecretPath, SettingsChange, SettingsImportResult, SettingsIssue } from "@/modules/admin-console/settings-file";
import { changeText, issueText } from "./limits-file";

type T = ReturnType<typeof useT>;
const textValue = z.string();
type SettingChange = Exclude<SettingsChange, { section: "limits" }>;

// A value of the file in plain words.
function valueText(t: T, v: SettingChange["before"]): string {
  if (v === null || v === undefined) return t("nicht festgelegt", "not set");
  if (v === true || v === false) return v ? t("an", "on||switch") : t("aus", "off");
  if (Number.isFinite(v) || Number.isNaN(v) || v === Infinity || v === -Infinity) return Number(v).toLocaleString(LOCALE_TAG);
  const text = textValue.safeParse(v);
  if (text.success) return text.data === "" ? t("leer", "empty") : t(`„${text.data}“`, `“${text.data}”`);
  if (z.util.isObject(v) && (v.set === true || v.set === false) && Object.keys(v).length === 1) return v.set ? t("gesetzt", "set") : t("nicht gesetzt", "not set");
  const json = JSON.stringify(v);
  return json.length > 160 ? `${json.slice(0, 157)}…` : json;
}
export function settingsChangeText(t: T, c: SettingsChange): string {
  if (c.section === "limits") return t(`Grenzen: ${changeText(t, c.change)}`, `Limits: ${changeText(t, c.change)}`);
  if (c.before === null && c.after !== null) return t(`${c.path}: neu, ${valueText(t, c.after)}`, `${c.path}: new, ${valueText(t, c.after)}`);
  if (c.after === null && (z.util.isObject(c.before) || Array.isArray(c.before))) return t(`${c.path}: entfernt (war ${valueText(t, c.before)})`, `${c.path}: removed (was ${valueText(t, c.before)})`);
  return `${c.path}: ${valueText(t, c.before)} → ${valueText(t, c.after)}`;
}
function secretText(t: T, path: SecretPath): string {
  switch (path) {
    case "ai.apiKey":
      return t("API-Schlüssel des KI-Anbieters (Einstellungen → Instanz → KI)", "API key of the AI provider (Settings → Instance → AI)");
    case "instance.sftpBackup.password":
      return t("Passwort des SFTP-Ziels (Speicher & Sicherung)", "Password of the SFTP target (Storage & backup)");
    case "instance.sftpBackup.privateKey":
      return t("Privater Schlüssel des SFTP-Ziels (Speicher & Sicherung)", "Private key of the SFTP target (Storage & backup)");
    case "instance.sftpBackup.passphrase":
      return t("Passphrase des SFTP-Schlüssels (Speicher & Sicherung)", "Passphrase of the SFTP key (Storage & backup)");
  }
}
export function settingsIssueText(t: T, e: SettingsIssue): string {
  const where = e.path || t("Datei", "file");
  const list = e.allowed?.length ? e.allowed.join(", ") : t("keine", "none");
  switch (e.code) {
    case "secret_value":
      return t(
        `${where}: hier darf kein Geheimnis stehen – nur {"set": true} oder {"set": false}. Trag es auf der Instanz selbst ein.`,
        `${where}: no secret may be here – only {"set": true} or {"set": false}. Enter it on the instance itself.`,
      );
    case "rejected":
      return t(`${where}: abgelehnt – ${e.message ?? ""}`, `${where}: refused – ${e.message ?? ""}`);
    case "limits_file":
      return t(
        "Das ist eine Datei mit Grenzen – importiere sie unter Grenzen & Aufbewahrung → Export / Import, oder nimm sie hier als „limits“ in eine Einstellungsdatei auf.",
        "This is a limits file – import it under Limits & retention → Export / import, or put it into a settings file here as “limits”.",
      );
    case "too_large":
      return t("Die Datei ist zu groß (höchstens 1 MB).", "The file is too large (at most 1 MB).");
    case "too_small":
      return t(`${where}: zu klein (mindestens ${(e.min ?? 0).toLocaleString(LOCALE_TAG)})`, `${where}: too small (at least ${(e.min ?? 0).toLocaleString(LOCALE_TAG)})`);
    case "invalid":
      return e.allowed?.length ? t(`${where}: ungültig – erlaubt: ${list}`, `${where}: invalid – allowed: ${list}`) : issueText(t, e);
    case "needs_secret":
      return t(
        `${where}: nicht übernommen – auf dieser Instanz fehlt das Geheimnis für die Anmeldung (${e.value}). Richte das SFTP-Ziel unter Speicher & Sicherung ein.`,
        `${where}: not taken over – this instance lacks the secret to sign in (${e.value}). Set up the SFTP target under Storage & backup.`,
      );
    default:
      return issueText(t, e);
  }
}

const side = z.object({
  actions: z.number().nullable(), limit: z.number().nullable(), period: z.enum(QUOTA_PERIODS), exempt: z.boolean(),
  after: z.string().nullable(), afterLimit: z.number().nullish(), otherPeriods: z.boolean(),
}).nullable();
const target = { target: z.string(), name: z.string() };
const settingValue = z.union([z.number(), z.string()]).nullable();
const limitValue = z.union([settingValue, z.boolean()]);
const limitsChange = z.discriminatedUnion("area", [
  z.object({ area: z.literal("setting"), field: z.enum(["defaultUserStorageMb", "maxUploadMb", "defaultUserWorkspaces", "moreLimitsUrl", "unit"]), before: settingValue, after: settingValue }),
  z.object({ area: z.literal("limits"), ...target, field: z.enum([...USER_LIMIT_FIELDS, "storageMode"]), before: limitValue, after: limitValue }),
  z.object({ area: z.literal("limitsRemoved"), ...target }),
  z.object({ area: z.literal("quota"), ...target, scope: z.enum(QUOTA_SCOPES), before: side, after: side, unit: z.enum(["cost", "tokens"]), currency: z.string() }),
  z.object({
    area: z.literal("model"), ...target, before: z.string().nullable(), after: z.string().nullable(),
    beforeChoice: z.boolean().optional(), afterChoice: z.boolean().optional(), beforeSmallest: z.boolean().optional(), afterSmallest: z.boolean().optional(),
  }),
]);
const issue = z.object({
  path: z.string(), code: z.string(), allowed: z.array(z.string()).optional(), max: z.number().optional(),
  min: z.number().optional(), value: z.string().optional(), message: z.string().optional(),
});
const importResult = z.object({
  ok: z.boolean(), applied: z.boolean().optional(), errorCount: z.number().optional(),
  errors: z.array(issue).default([]), notes: z.array(issue),
  secrets: z.array(z.enum(["instance.sftpBackup.password", "instance.sftpBackup.privateKey", "instance.sftpBackup.passphrase", "ai.apiKey"])),
  changes: z.array(z.union([
    z.object({ section: z.literal("limits"), change: limitsChange }),
    z.object({ section: z.enum(["instance", "ai"]).default("instance"), path: z.string(), before: z.unknown(), after: z.unknown() }),
  ])),
}) satisfies z.ZodType<Partial<SettingsImportResult>>;

export function SettingsFile() {
  const t = useT();
  const { mutate, onError, load } = useAdminData();
  const [text, setText] = useState("");
  const [checked, setChecked] = useState<{ text: string; result: z.infer<typeof importResult> } | null>(null);
  const [applied, setApplied] = useState<z.infer<typeof importResult> | null>(null);
  const [busy, busyRun] = useAdminAction(onError);
  const exportFile = () =>
    busyRun(async () => {
      const file = await mutate({ action: "admin.settingsExport" });
      const json = JSON.stringify(file, null, 2);
      setText(json);
      setChecked(null);
      setApplied(null);
      const url = URL.createObjectURL(new Blob([json + "\n"], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      const host = window.location.host.replace(/[^A-Za-z0-9.-]+/g, "-") || "instance";
      a.download = `flowplan-settings-${host}-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  const check = () =>
    busyRun(async () => {
      setApplied(null);
      setChecked(null);
      const result = importResult.parse(await mutate({ action: "admin.settingsImport", file: text, dryRun: true }));
      setChecked({ text, result });
    });
  const apply = () => {
    if (!checked || checked.text !== text || !checked.result.ok) return;
    const n = checked.result.changes.length;
    return busyRun(async () => {
      if (!(await confirmAsk(t(`${n} Änderungen jetzt übernehmen? Alle oder keine werden gespeichert.`, `Apply ${n} changes now? All or none are saved.`), t("Übernehmen", "Apply")))) return;
      const result = importResult.parse(await mutate({ action: "admin.settingsImport", file: text, dryRun: false }));
      if (!result.ok) {
        setChecked({ text, result });
        return;
      }
      setApplied(result);
      setChecked(null);
      await load();
    });
  };
  const current = checked && checked.text === text ? checked.result : null;
  return (
    <SettingGroup
      id="settings-file"
      title={t("Einstellungen exportieren / importieren", "Export / import settings")}
      description={t(
        "Die Einstellungen der Instanz, der KI und die Grenzen als eine JSON-Datei – um sie auf eine andere Instanz zu übertragen, aufzubewahren oder nach einem Fehler wiederherzustellen. Passwörter und Schlüssel stehen nie darin, nur ob einer gesetzt ist. Anmeldung & SSO, Arbeitsbereiche und Konten gehören nicht dazu. „Prüfen“ zeigt jede Änderung, ohne etwas zu speichern; „Übernehmen“ speichert alle auf einmal. Was nicht in der Datei steht, bleibt, wie es ist.",
        "The instance's settings, the AI settings and the limits as one JSON file – to move them to another instance, keep them or restore them after a mistake. Passwords and keys are never in it, only whether one is set. Sign-in & SSO, workspaces and accounts are not part of it. “Check” shows every change without saving anything; “Apply” saves all of them at once. What is not in the file stays as it is.",
      )}
    >
      <div className="setting-row wide limits-file">
        <div className="limits-file-actions flex flex-wrap items-center gap-fixed-8">
          <button type="button" className="button" disabled={busy} onClick={exportFile}>
            <DownloadSimple size={16} aria-hidden />
            {t("Exportieren", "Export")}
          </button>
          <label className={`button file-label${busy ? " disabled" : ""}`}>
            <UploadSimple size={16} aria-hidden />
            {t("Datei öffnen", "Open file")}
            <input
              type="file"
              accept=".json,application/json"
              hidden
              aria-label={t("Datei mit Einstellungen öffnen", "Open a file with settings")}
              disabled={busy}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                return busyRun(async () => {
                  setText(await file.text());
                  setChecked(null);
                  setApplied(null);
                });
              }}
            />
          </label>
        </div>
        <label className="limits-file-label display-grid gap-fixed-4">
          {t("Einstellungsdatei (JSON)", "Settings file (JSON)")}
          <textarea
            className="limits-file-text w-full min-h-fixed-180 [font-family:var(--font-mono)]"
            rows={12}
            spellCheck={false}
            autoComplete="off"
            readOnly={busy}
            value={text}
            placeholder={'{ "format": "flowplan-settings", "version": 1, "instance": { … }, "ai": { … }, "limits": { … } }'}
            onChange={(e) => {
              setText(e.currentTarget.value);
              setChecked(null);
              setApplied(null);
            }}
          />
        </label>
        <div className="limits-file-actions flex flex-wrap items-center gap-fixed-8">
          <button type="button" className="button" disabled={busy || !text.trim()} onClick={check}>
            {t("Prüfen", "Check")}
          </button>
          <button type="button" className="button primary" disabled={busy || !current?.ok || !current.changes.length} onClick={apply}>
            {t("Übernehmen", "Apply")}
          </button>
        </div>
        {current && (
          <div className="limits-file-result" role="status" aria-label={t("Ergebnis der Prüfung", "Result of the check")}>
            {!current.ok ? (
              <>
                <p className="limits-file-head m-[0] [font-weight:600]" data-tone="error">
                  {t(`Die Datei enthält ${current.errorCount} Fehler – nichts wird geändert:`, `The file has ${current.errorCount} error(s) – nothing will be changed:`)}
                </p>
                <ul className="limits-file-list m-[theme(--spacing-fixed-4)_0_0] pl-fixed-20 [font-size:var(--text-md)] wrap-anywhere">
                  {current.errors.map((e, i) => (
                    <li key={i}>{settingsIssueText(t, e)}</li>
                  ))}
                </ul>
              </>
            ) : current.changes.length ? (
              <>
                <p className="limits-file-head m-[0] [font-weight:600]">{t(`${current.changes.length} Änderungen:`, `${current.changes.length} changes:`)}</p>
                <ul className="limits-file-list m-[theme(--spacing-fixed-4)_0_0] pl-fixed-20 [font-size:var(--text-md)] wrap-anywhere">
                  {current.changes.map((c, i) => (
                    <li key={i}>{settingsChangeText(t, c)}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="limits-file-head m-[0] [font-weight:600]">{t("Keine Änderungen – alles ist schon so eingestellt.", "No changes – everything is already set this way.")}</p>
            )}
            {current.secrets.length > 0 && (
              <>
                <p className="limits-file-head m-[0] [font-weight:600]">{t("Noch einzutragen (stehen nie in der Datei):", "Still to enter (never in the file):")}</p>
                <ul className="limits-file-list m-[theme(--spacing-fixed-4)_0_0] pl-fixed-20 [font-size:var(--text-md)] wrap-anywhere" aria-label={t("Noch einzutragen", "Still to enter")}>
                  {current.secrets.map((s) => (
                    <li key={s}>{secretText(t, s)}</li>
                  ))}
                </ul>
              </>
            )}
            {current.notes.length > 0 && (
              <ul className="limits-file-list m-[theme(--spacing-fixed-4)_0_0] pl-fixed-20 [font-size:var(--text-md)] wrap-anywhere limits-file-notes text-muted-foreground">
                {current.notes.map((e, i) => (
                  <li key={i}>{settingsIssueText(t, e)}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {applied && (
          <p className="limits-file-head m-[0] [font-weight:600]" role="status" data-tone="ok">
            {applied.applied ? t(`${applied.changes.length} Änderungen übernommen.`, `${applied.changes.length} changes applied.`) : t("Keine Änderungen.", "No changes.")}
          </p>
        )}
      </div>
    </SettingGroup>
  );
}
