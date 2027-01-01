"use client";
// Administration → Markdown- & Git-Export: chosen pages as Markdown with
// every backup, the Git export of spaces and the deprecated instance Git
// export.
import { useT } from "../../i18n";
import { MarkdownExportSettings } from "../../markdown-export-settings";
import { useAdminData } from "../admin-context";
import { AdminPending } from "../shell";
import { AdminStatus, FixLink, type StatusItem } from "./parts";
import { ago } from "./format";

export default function ExportSection() {
  const t = useT();
  const { data, load, onError } = useAdminData();
  if (!data) return <AdminPending />;
  const m = data.markdownExport;
  const last = m.runs.reduce<(typeof m.runs)[number] | null>((a, r) => (!a || r.at > a.at ? r : a), null);
  const items: StatusItem[] = [
    m.pages.length
      ? {
          tone: "ok",
          label: m.pages.length === 1 ? t("1 Seite bei jeder Sicherung", "1 page with every backup") : t(`${m.pages.length} Seiten bei jeder Sicherung`, `${m.pages.length} pages with every backup`),
        }
      : { tone: "off", label: t("Markdown-Export aus", "Markdown export off") },
  ];
  // Switched off, the last run is only information – its error no longer
  // counts (#73).
  if (last && !m.pages.length)
    items.push({ tone: "off", label: t(`Letzter Export ${ago(last.at, t)}`, `Last export ${ago(last.at, t)}`) });
  else if (last)
    items.push(
      last.error
        ? {
            tone: "error",
            label: t("Letzter Export fehlgeschlagen", "Last export failed"),
          }
        : {
            tone: "ok",
            label: t(`Letzter Export ${ago(last.at, t)}`, `Last export ${ago(last.at, t)}`),
          },
    );
  items.push(
    data.spaceGitExport.enabled
      ? {
          tone: data.spaceGitExport.failing.length ? "error" : "ok",
          label: t("Git-Export der Bereiche an", "Git export of spaces on"),
        }
      : {
          tone: "off",
          label: t("Git-Export der Bereiche aus", "Git export of spaces off"),
        },
  );
  return (
    <>
      <AdminStatus items={items} action={!data.backup.enabled ? <FixLink href="#settings/instance/storage/backup">{t("Geplante Sicherung einschalten", "Turn on the scheduled backup")}</FixLink> : undefined}>
        {data.backup.enabled
          ? t("Der Export läuft mit jeder geplanten Sicherung.", "The export runs with every scheduled backup.")
          : t("Die geplante Sicherung ist aus – ohne sie entsteht kein Export.", "The scheduled backup is off – without it there is no export.")}
      </AdminStatus>
      <MarkdownExportSettings status={m} spaceGit={data.spaceGitExport} onChange={load} onError={onError} />
    </>
  );
}
