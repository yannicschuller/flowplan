"use client";
// The calm notice once storage or the personal AI quota reaches 80 % and
// again at 100 % (modules/admin/limits-summary.ts limitNotices): above the page, with
// "Speicher & KI ansehen" and, when the instance has one, "Mehr Speicher
// oder KI?". Closed is closed – per account and device (localStorage, like
// the maintenance banner): storage until the usage drops below the level
// and rises again, AI until the next period.
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { ArrowSquareOut, Gauge, X } from "@phosphor-icons/react";
import type { Bootstrap } from "@/modules/shared/types";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import {
  USAGE_LINK,
  afterLine,
  aiPeriodKey,
  aiSummary,
  dismissNotice,
  limitNotices,
  parseNoticeMemory,
  periodPhrase,
  quotaPossible,
  storageSummary,
  type NoticeInput,
  type NoticeKind,
  type NoticeMemory,
} from "@/modules/admin/limits-summary";
import { resetText, useAiQuota } from "./ai-quota";
import { useModuleShown } from "@/modules/feature-modules/feature-modules-client";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { BANNER, BANNERS, BANNER_CLOSE, BANNER_ICONS, BANNER_LINK, BANNER_TEXT } from "./admin-parts";

const memoryKey = (userId: string) => `flowplan-limit-notices:${userId}`;
function readMemory(userId: string): NoticeMemory {
  try {
    return parseNoticeMemory(localStorage.getItem(memoryKey(userId)));
  } catch {
    return {};
  }
}
function writeMemory(userId: string, memory: NoticeMemory) {
  try {
    if (Object.keys(memory).length) localStorage.setItem(memoryKey(userId), JSON.stringify(memory));
    else localStorage.removeItem(memoryKey(userId));
  } catch {}
}

function noticeMemory(userId: string) {
  let memory: NoticeMemory | null = null;
  let lastKeptJson: string;
  const listeners = new Set<() => void>();
  return {
    get: () => memory,
    subscribe(listener: () => void, input: NoticeInput) {
      listeners.add(listener);
      if (!memory) {
        memory = readMemory(userId);
        lastKeptJson = JSON.stringify(memory);
      }
      const kept = limitNotices(input, memory).memory;
      const next = JSON.stringify(kept);
      if (next !== lastKeptJson && next !== JSON.stringify(memory)) writeMemory(userId, kept);
      lastKeptJson = next;
      return () => { listeners.delete(listener); };
    },
    dismiss(next: NoticeMemory) {
      writeMemory(userId, next);
      memory = next;
      lastKeptJson = JSON.stringify(next);
      for (const listener of listeners) listener();
    },
  };
}

export function LimitsNotice({ boot }: { boot: Bootstrap }) {
  const t = useT();
  // The AI switched off in Funktionen (#1374): no notice about its quota.
  const aiShown = useModuleShown("ai");
  const possible = aiShown && quotaPossible(boot.ai, !!boot.user.demo);
  const quota = useAiQuota(possible);
  const userId = boot.user.id;
  const store = useMemo(() => noticeMemory(userId), [userId]);
  const storage = boot.myLimits ? storageSummary(boot.myLimits, t, LOCALE_TAG) : null;
  const ai = aiSummary(boot.ai, quota, t, LOCALE_TAG);
  const loading = possible && !quota;
  const periodKey = aiShown && ai.period ? aiPeriodKey(ai.period) : null;
  const input = useMemo<NoticeInput>(() => ({
    storage: storage?.level || 0,
    ai: loading ? undefined : periodKey === null ? null : { level: ai.level, key: periodKey },
  }), [storage?.level, loading, periodKey, ai.level]);
  const subscribe = useCallback((listener: () => void) => store.subscribe(listener, input), [store, input]);
  const memory = useSyncExternalStore(subscribe, store.get, () => null);
  const { show } = limitNotices(input, memory || {});
  if (!memory || !show.length) return null;
  const close = (kind: NoticeKind) => store.dismiss(dismissNotice(input, memory, kind));
  const more = boot.myLimits?.moreUrl || null;
  const text = (kind: NoticeKind) => {
    if (kind === "storage")
      return storage!.level === 100
        ? t(`Dein Speicher ist voll (${storage!.text}).`, `Your storage is full (${storage!.text}).`)
        : t(`Dein Speicher ist fast voll (${storage!.text}).`, `Your storage is nearly full (${storage!.text}).`);
    const when = periodPhrase(ai.period!.period, t);
    if (ai.level === 100)
      return quota?.after && !afterLine(quota, t, LOCALE_TAG)!.spent
        ? quota.after.limit !== null
          ? t(`Dein KI-Kontingent für ${when} ist aufgebraucht – ${afterLine(quota, t, LOCALE_TAG)!.text}.`, `Your AI quota for ${when} is used up – ${afterLine(quota, t, LOCALE_TAG)!.text}.`)
          : t(`Dein KI-Kontingent für ${when} ist aufgebraucht – es geht mit ${quota.after.model} weiter.`, `Your AI quota for ${when} is used up – AI goes on with ${quota.after.model}.`)
        : t(`Dein KI-Kontingent für ${when} ist aufgebraucht – wieder ab ${resetText(ai.period!, quota!.timeZone)}.`, `Your AI quota for ${when} is used up – available again from ${resetText(ai.period!, quota!.timeZone)}.`);
    return t(`Du hast den Großteil deines KI-Kontingents für ${when} verbraucht (${ai.text}).`, `You have used most of your AI quota for ${when} (${ai.text}).`);
  };
  return (
    <div className={BANNERS}>
      {show.map((kind) => (
        <div key={kind} className={cn(BANNER, "limits-notice")} role="status" data-kind={kind}>
          <Gauge size={16} aria-hidden className={BANNER_ICONS.info} />
          <span className={BANNER_TEXT}>{text(kind)}</span>
          <a className={BANNER_LINK} href={USAGE_LINK} onClick={() => close(kind)}>
            {t("Speicher & KI ansehen", "View storage & AI")}
          </a>
          {more && (
            <a className={BANNER_LINK} href={more} target="_blank" rel="noopener noreferrer">
              {t("Mehr Speicher oder KI?", "More storage or AI?")}
              <ArrowSquareOut size={13} aria-hidden />
            </a>
          )}
          <button type="button" className={BANNER_CLOSE} aria-label={t("Hinweis schließen", "Close notice")} title={t("Schließen", "Close")} onClick={() => close(kind)}>
            <X size={14} aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}
