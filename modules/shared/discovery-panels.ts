import { z } from "zod";
import { storedObject } from "@/modules/shared/stored-object";

// The panels below pages and records (#191, #1015): "Verwandte Seiten"
// (related), "Verlinkt von" with the record backlinks "Verknüpft von" /
// "Verlinkt von" (backlinks) and "Nicht verlinkte Erwähnungen" (mentions).
// Each has its own switch; turned off, a panel is neither shown nor loaded.
//
// Who decides, per panel (resolveDiscoveryPanels):
//   1. the person's own choice – Settings → Darstellung & Sprache, kept per
//      account (users.discovery_panels, JSON, NULL: none), so it applies on
//      every device;
//   2. without one, the workspace's default – Settings → Arbeitsbereich →
//      Allgemein, set by its owners (workspaces.discovery_panels, JSON,
//      NULL: all on);
//   3. otherwise on.
// Until 0.14.1 the switch was one, kept per device in localStorage
// (LEGACY_HIDDEN_KEY); an "off" there is taken over once as the account's
// choice for all three (modules/document-model/discovery-panels-prefs.ts).
//
// Plain data and pure functions: the browser and the server
// (modules/document-model/discovery-panels-server.ts) read it alike.
export const DISCOVERY_PANELS = ["related", "backlinks", "mentions"] as const;
export type DiscoveryPanel = (typeof DISCOVERY_PANELS)[number];
export type DiscoveryPanels = { [Panel in DiscoveryPanel]: boolean };
export const ALL_PANELS_ON: DiscoveryPanels = { related: true, backlinks: true, mentions: true };
export const ALL_PANELS_OFF: DiscoveryPanels = { related: false, backlinks: false, mentions: false };
export const LEGACY_HIDDEN_KEY = "flowplan.discovery-panels-hidden";

// What the commands accept: all three, each a boolean.
export const discoveryPanelsSchema = z.object({ related: z.boolean(), backlinks: z.boolean(), mentions: z.boolean() }).strict();

// A stored value read leniently: a JSON string or an object; only real
// booleans count, anything else (NULL, broken JSON, unknown keys) is left
// out – that panel then follows the next level.
export function panelChoiceOf(value: z.JSONType | undefined): Partial<DiscoveryPanels> | null {
  let data = value;
  const text = z.string().safeParse(data);
  if (text.success) {
    try {
      data = JSON.parse(text.data);
    } catch {
      return null;
    }
  }
  const stored = storedObject.safeParse(data).data;
  if (!stored) return null;
  const out: Partial<DiscoveryPanels> = {};
  for (const panel of DISCOVERY_PANELS) {
    const v = z.boolean().safeParse(stored[panel]).data;
    if (v !== undefined) out[panel] = v;
  }
  return Object.keys(out).length ? out : null;
}

// Per panel: the person's choice, else the workspace's default, else on.
export function resolveDiscoveryPanels(own: Partial<DiscoveryPanels> | null | undefined, workspace: Partial<DiscoveryPanels> | null | undefined): DiscoveryPanels {
  const out = { ...ALL_PANELS_ON };
  for (const panel of DISCOVERY_PANELS) out[panel] = own?.[panel] ?? workspace?.[panel] ?? true;
  return out;
}

export const samePanels = (a: DiscoveryPanels, b: DiscoveryPanels) => DISCOVERY_PANELS.every((p) => a[p] === b[p]);
export const allPanelsOn = (panels: DiscoveryPanels) => DISCOVERY_PANELS.every((p) => panels[p]);

// What the bootstrap carries (discoveryPanels): what applies, the person's
// own choice (null: none) and the workspace's default.
export type DiscoveryPanelsBoot = { shown: DiscoveryPanels; own: Partial<DiscoveryPanels> | null; workspace: DiscoveryPanels };
export function discoveryPanelsBootOf(own: z.JSONType | undefined, workspace: z.JSONType | undefined): DiscoveryPanelsBoot {
  const o = panelChoiceOf(own);
  const w = resolveDiscoveryPanels(null, panelChoiceOf(workspace));
  return { shown: resolveDiscoveryPanels(o, w), own: o, workspace: w };
}
