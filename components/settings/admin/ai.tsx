"use client";
// Administration → KI in three tabs (lib/settings-tabs.ts):
//   Anbieter & Zugriff     provider, who may use AI and which features exist
//   Kontingente & Preise   the quotas (#382) and the prices for the cost estimate
//   Nutzung                the usage of a period and the statistics of AI use
import { SECTION_TABS } from "@/lib/settings-tabs";
import { AdminAi } from "../../ai-settings";
import { useT } from "../../i18n";
import { useAdmin } from "../admin-context";
import { SettingsTabs } from "../settings-tabs";
import { AiQuotasSection } from "./ai-quotas";
import { AiStatisticsSection } from "./ai-statistics";

export default function AdminAiSection() {
  const t = useT();
  const { load, onError } = useAdmin();
  // AdminAi loads its own data; a change also refreshes /api/admin (the AI
  // switches in the user list depend on it).
  return (
    <SettingsTabs
      def={SECTION_TABS.ai}
      label={t("Bereiche der KI-Einstellungen", "Parts of the AI settings")}
      names={{
        provider: t("Anbieter & Zugriff", "Provider & access"),
        "quotas-prices": t("Kontingente & Preise", "Quotas & prices"),
        usage: t("Nutzung", "Usage||ai"),
      }}
    >
      {(tab) =>
        tab === "quotas-prices" ? (
          <>
            <AiQuotasSection part="limits" />
            <AdminAi part="prices" onError={onError} onChange={load} />
          </>
        ) : tab === "usage" ? (
          <>
            <AiQuotasSection part="usage" />
            <AiStatisticsSection />
          </>
        ) : (
          <AdminAi onError={onError} onChange={load} />
        )
      }
    </SettingsTabs>
  );
}
