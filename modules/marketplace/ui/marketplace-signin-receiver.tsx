"use client";
// The marketplace receiver on the sign-in page, loaded only when the page was
// opened for a hand-over (#marketplace-import): the sign-in page has a tight
// JavaScript budget (scripts/quality-check.mjs) and almost every visit there
// has nothing to do with the marketplace.
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, useState, type ComponentType } from "react";
import { IMPORT_HASH } from "@/modules/shared/marketplace-handover";
import type { MarketplaceClientConfig } from "@/modules/shared/marketplace-client-config";

const loadMarketplace = () => import("@/modules/editor-kit/ui/marketplace");

type Receiver = ComponentType<{ config: MarketplaceClientConfig | null }>;

export function MarketplaceSignInReceiver({ config }: { config: MarketplaceClientConfig | null }) {
  const [Receiver, setReceiver] = useState<Receiver | null>(null);
  const load = useCallback(() => {
    if (!config || !location.hash.startsWith(IMPORT_HASH)) return Promise.resolve(null);
    return loadMarketplace();
  }, [config]);
  useAbortableTask(load, {
    onSuccess: (module) => {
      if (module) setReceiver((): Receiver => module.MarketplaceReceiver);
    },
    onError: console.error,
  });
  return Receiver ? <Receiver config={config} /> : null;
}
