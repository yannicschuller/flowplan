"use client";
// The hint where a link or route leads to a building block that is hidden
// for this person or switched off in this workspace (#836,
// components/hidden-feature-hint-body.tsx). The page header shows it on
// every page, so only this check is in the shell; the hint itself loads
// when a block is actually off.
import dynamic from "next/dynamic";
import { loadView } from "./view-fallback";
import type { FeatureModule } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";

const HintBody = dynamic(() => loadView(() => import("./hidden-feature-hint-body"), { quiet: true }), { ssr: false });

export function HiddenFeatureHint({ module, className, owner }: { module: FeatureModule | undefined; className?: string; owner?: boolean }) {
  const hidden = useHiddenModules();
  if (!module || !hidden.includes(module)) return null;
  return <HintBody module={module} className={className} owner={owner} />;
}
