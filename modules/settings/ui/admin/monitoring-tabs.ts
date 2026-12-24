// Administration → Überwachung: its five tabs and which tab each anchor of
// the page belongs to. Every tab has its own address
// (#settings/instance/monitoring/<tab>); the old addresses of single cards
// (#settings/instance/monitoring/errors, …/server, …/chat-calls …) open the
// tab with that card and scroll to it. Plain data – tests/monitoring-tabs.test.ts.

import { isOneOf } from "@/modules/shared/is-one-of";

export const MONITORING_TABS = ["overview", "usage", "security", "comms", "operations"] as const;
export type MonitoringTab = (typeof MONITORING_TABS)[number];

// The cards (their element ids) of each tab.
export const TAB_ANCHORS = {
  overview: ["health", "kpis", "recommendations", "recent", "actions"],
  usage: ["traffic", "people", "signins", "ai", "storage"],
  security: ["errors", "upstream", "refused", "restarts", "events"],
  comms: ["chat-calls"],
  operations: ["server", "system", "litestream", "queues", "workers", "deliveries", "instance", "warnings", "alerts", "metrics", "metrics-clear"],
} satisfies Record<MonitoringTab, readonly string[]>;

// The tab an anchor opens: a tab's own name, a card of it, else the overview.
export function tabOfAnchor(anchor: string | null | undefined): MonitoringTab {
  if (!anchor) return "overview";
  if (isOneOf(MONITORING_TABS, anchor)) return anchor;
  for (const tab of MONITORING_TABS) if (TAB_ANCHORS[tab].includes(anchor)) return tab;
  return "overview";
}

// The card an anchor points to inside its tab (null: the tab itself).
export const cardOfAnchor = (anchor: string | null | undefined) => (anchor && !isOneOf(MONITORING_TABS, anchor) ? anchor : null);
