"use client";
// What is left of the AI quota (#382, modules/ai/quota.ts): the small note in
// the AI panels once less than the warning threshold is left, and the data
// for the bars under Settings → KI (modules/ai/ui/ai-quota-bars.tsx). Both read
// GET /api/ai/quota, remembered for a minute: opening panels costs one
// request at most.
import { displayDateTime } from "@/modules/shared/display-date";
import { formatDateTime } from "@/modules/ui/clock";
import { useQuery } from "@tanstack/react-query";
import { usePanelKey } from "@/modules/ui/ui/query-boundary";
import { Gauge } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { quotaAmount } from "@/modules/admin/limits-summary";
import { tightest, type QuotaPeriod, type QuotaPeriodState, type QuotaStatus } from "@/modules/shared/quota-shared";
import { cn } from "@/modules/ui/cn";

export type T = (de: string, en: string) => string;
const TTL = 60_000;
export function useAiQuota(enabled = true, refreshOnMount = false): QuotaStatus | null {
  const queryKey = usePanelKey(["ai-quota"]);
  const active = !!queryKey[1] && enabled;
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => api<QuotaStatus>("/api/ai/quota", undefined, {}, signal),
    enabled: active,
    staleTime: TTL,
    gcTime: TTL,
    retry: false,
    networkMode: "always",
    refetchOnMount: refreshOnMount ? "always" : true,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  return active && !query.isError ? query.data ?? null : null;
}

export const formatQuotaAmount = (n: number, s: Pick<QuotaStatus, "unit" | "currency">) => quotaAmount(n, s, LOCALE_TAG);
export const resetText = (p: QuotaPeriodState, zone: string) => {
  try {
    return displayDateTime(p.resetAt, zone);
  } catch {
    return formatDateTime(new Date(p.resetAt), LOCALE_TAG);
  }
};
// i18n-table: 1 – [German, English] pairs
export const PERIOD_NAMES = {
  day: ["Heute", "Today"],
  week: ["Diese Woche", "This week"],
  month: ["Diesen Monat", "This month"],
  year: ["Dieses Jahr", "This year"],
} as const satisfies Record<QuotaPeriod, readonly [string, string]>;
export const periodLabel = (p: QuotaPeriodState, t: T) => {
  const name = t(PERIOD_NAMES[p.period][0], PERIOD_NAMES[p.period][1]);
  return p.level === "instance" ? t(`${name} · ganze Instanz`, `${name} · whole instance`) : name;
};

// The note's look: a tinted line with the gauge; across the Ask panel under
// its header (a direct child of .ask-panel).
const QUOTA_NOTE =
  "mx-3 my-1.5 flex items-center gap-1.5 rounded-[0.5rem] bg-hover px-2.5 py-1.5 text-sm-plus text-secondary-text [&_svg]:flex-none [.ask-panel>&]:mx-0 [.ask-panel>&]:mt-3 [.ask-panel>&]:mb-0 [.ask-panel>&]:flex-none";

// The note in the AI panels: only once little or nothing is left.
export function AiQuotaNote() {
  const t = useT();
  const s = useAiQuota();
  if (!s?.applies || !s.low) return null;
  // With a model to go on with, only the instance's ceiling warns.
  // With a model to go on with, the instance's ceiling and the
  // continuation's own limit warn.
  const p = tightest(s.after ? [...s.periods.filter((x) => x.level === "instance"), ...s.after.periods] : s.periods);
  if (!p) return null;
  const name = t(PERIOD_NAMES[p.period][0], PERIOD_NAMES[p.period][1]);
  const left = p.limit > 0 ? Math.max(0, Math.round((p.left / p.limit) * 100)) : 0;
  return (
    <p className={cn("ai-quota-note", QUOTA_NOTE, p.used >= p.limit && "text-danger")} role="status">
      <Gauge size={14} aria-hidden="true" />
      <span>
        {p.used >= p.limit
          ? t(`KI-Kontingent aufgebraucht (${name}) – wieder ab ${resetText(p, s.timeZone)}.`, `AI quota used up (${name}) – available again from ${resetText(p, s.timeZone)}.`)
          : t(`Noch ${left} % des KI-Kontingents übrig (${name}).`, `${left} % of the AI quota left (${name}).`)}
      </span>
    </p>
  );
}
