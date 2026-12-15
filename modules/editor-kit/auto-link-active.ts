// The automatic link rules of the open workspace (#202) in the browser, set
// by the app from the bootstrap and read by the editors' plugin
// (modules/editor-kit/auto-link-plugin.ts). Apart from the plugin, so the workspace sets
// them without loading TipTap.
import { compileRules, type CompiledRule } from "./auto-link";
import type { AutoLinkRule } from "@/modules/shared/types";

// Compiled once per rule set.
type CompiledRuleSet = { key: string; rules: CompiledRule[] };
let current: CompiledRuleSet = { key: "[]", rules: [] };
export function setAutoLinkRules(rules: readonly AutoLinkRule[] | null | undefined) {
  const key = JSON.stringify(rules || []);
  if (key !== current.key) current = { key, rules: compileRules(rules) };
}
export const workspaceAutoLinkRules = () => current.rules;
