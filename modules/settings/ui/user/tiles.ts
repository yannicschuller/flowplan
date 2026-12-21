// The tiles of the settings' landing page: what the bootstrap already says
// about each section. Sections without a summary show their description.
import { LANGUAGES } from "@/modules/i18n/i18n";
import { kindsFor, notificationDefaults } from "@/modules/platform/notification-kinds";
import type { Bootstrap } from "@/modules/shared/types";
import type { ThemeChoice } from "@/modules/appearance/theme";
import type { QuotaStatus } from "@/modules/shared/quota-shared";
import { aiSummary, storageSummary } from "@/modules/admin/limits-summary";
import type { TileBar, TileSummary } from "../shell";

type T = (de: string, en: string) => string;

// Speicher & KI: storage and the AI quota as bars, where the storage comes
// from as the line. No AI on the instance, or switched off in Funktionen
// (#1374): no AI bar.
export function usageTile(boot: Bootstrap, quota: QuotaStatus | null, t: T, tag: string, aiShown = true): TileSummary {
  const bars: TileBar[] = [];
  const storage = boot.myLimits ? storageSummary(boot.myLimits, t, tag) : null;
  if (storage) bars.push({ label: t("Speicher", "Storage"), text: storage.text, share: storage.share });
  const ai = boot.user.demo || !aiShown ? null : aiSummary(boot.ai, quota, t, tag);
  if (ai && ai.state !== "none") bars.push({ label: t("KI", "AI"), text: ai.text, share: ai.share });
  return { line: storage?.source, bars };
}

export function userTiles(boot: Bootstrap, theme: ThemeChoice, t: T, quota: QuotaStatus | null = null, tag = "de-DE", aiShown = true) {
  const managed = boot.managedSpaces?.length ?? 0;
  const members = boot.members.length;
  const guests = boot.members.filter((m) => m.guest).length;
  const owner = boot.workspace.role === "owner";
  const privateSpaces = (boot.managedSpaces || []).filter((s) => s.visibility === "private").length;
  const roleName = owner ? t("Eigentümer", "Owner") : boot.workspace.role === "viewer" ? t("Ansehen", "View||role") : t("Bearbeiten", "Edit");
  // Notifications: how many kinds differ from the defaults, and the digest.
  const prefs = boot.notificationPrefs;
  const custom = prefs ? kindsFor(!!boot.user.isAdmin).filter((k) => prefs[k] && (["inbox", "push", "email", "messenger"] as const).some((c) => prefs[k][c] !== notificationDefaults[k][c])).length : 0;
  const webhookOwner = owner && !boot.user.demo;
  return {
    usage: usageTile(boot, quota, t, tag, aiShown),
    account: {
      line: boot.user.email,
      badge: boot.localAccount ? t("E-Mail-Konto", "E-mail account") : boot.ldapAccount ? "LDAP" : "SSO",
    },
    notifications: {
      line: [
        custom ? (custom === 1 ? t("1 Art angepasst", "1 kind customised") : t(`${custom} Arten angepasst`, `${custom} kinds customised`)) : t("Standard", "Defaults"),
        boot.weeklyDigest?.enabled ? t("Wochenzusammenfassung an", "Weekly digest on") : "",
      ]
        .filter(Boolean)
        .join(" · "),
    },
    webhooks: webhookOwner ? {} : { line: t("Nur für Eigentümer des Arbeitsbereichs", "Only for owners of the workspace") },
    appearance: {
      line: [
        boot.language ? LANGUAGES[boot.language].name : t("Sprache automatisch", "Language automatic"),
        theme === "dark" ? t("Dunkel", "Dark") : theme === "light" ? t("Hell", "Light") : t("Design wie das Gerät", "Theme follows device"),
      ].join(" · "),
    },
    // The workspace group (work package B): what the bootstrap knows.
    workspace: { line: boot.workspace.name, badge: roleName },
    members: {
      line: [members === 1 ? t("1 Mitglied", "1 member") : t(`${members} Mitglieder`, `${members} members`), guests ? (guests === 1 ? t("davon 1 Gast", "1 of them a guest") : t(`davon ${guests} Gäste`, `${guests} of them guests`)) : ""].filter(Boolean).join(" · "),
    },
    groups: owner ? {} : { line: t("Verwaltet ein Eigentümer", "Managed by an owner"), badge: t("Nur Eigentümer", "Owners only"), tone: "off" },
    spaces: managed
      ? {
          line: [managed === 1 ? t("1 Bereich, den du verwaltest", "1 space you manage") : t(`${managed} Bereiche, die du verwaltest`, `${managed} spaces you manage`), privateSpaces ? t(`${privateSpaces} privat`, `${privateSpaces} private`) : ""].filter(Boolean).join(" · "),
        }
      : { line: t("Keine Bereiche mit Verwaltungsrechten", "No spaces you can manage") },
    data: { line: boot.workspace.role === "viewer" ? t("Export, Papierkorb – Import nur mit Bearbeitungsrechten", "Export, trash – import needs edit rights") : t("Import, Export, Sicherungen, Papierkorb", "Import, export, backups, trash") },
    // Version and licence (modules/instance/about.ts).
    about: { line: [boot.instance?.about?.version ? `K-Note ${boot.instance.about.version}` : "", "AGPL-3.0"].filter(Boolean).join(" · ") },
  } satisfies Record<string, TileSummary>;
}
