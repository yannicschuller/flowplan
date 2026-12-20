"use client";
// The placeholder rendered with the server's start page: hidden unless the
// address names another place (<html data-route-pending>, modules/app-shell/route-pending.ts),
// then app/globals.css shows the one of that place's shape instead of the
// start page until the workspace has drawn it. A page shows the shape this
// tab saw it in last (<html data-route-shape>, modules/app-shell/page-skeleton.ts),
// otherwise a document's (app/page-loading.css picks it).
//
// The server cannot know the address's fragment, so its HTML holds every
// shape; once the app runs, only the one the head script marked stays (none
// on the start page) – a single placeholder, never several pages' frames
// side by side in the document. None of them is marked .page-skeleton (what
// specs and the UI gallery wait for): they are the server's guesses, and
// before the app runs every one of them is in the HTML.
import { useSyncExternalStore } from "react";
import { PageLoading, SettingsScreenLoading, UtilityListLoading } from "./page-skeleton";
import { PAGE_SKELETON_VARIANTS, type PageSkeletonVariant } from "@/modules/app-shell/page-skeleton";
import { ROUTE_PENDING_ATTRIBUTE, ROUTE_VARIANT_ATTRIBUTE } from "@/modules/app-shell/route-pending";

const ALL = "*";
const noSubscription = () => () => {};
// "page:database", "settings", "list", "" (nothing pending).
function marked() {
  const root = document.documentElement;
  const pending = root.getAttribute(ROUTE_PENDING_ATTRIBUTE) || "";
  return pending === "page" ? `page:${root.getAttribute(ROUTE_VARIANT_ATTRIBUTE) || "document"}` : pending;
}

export function RoutePendingPlaceholder() {
  const shown = useSyncExternalStore(noSubscription, marked, () => ALL);
  const page = (variant: PageSkeletonVariant) =>
    (shown === ALL || shown === `page:${variant}`) && (
      <div key={variant} className="route-pending-page" data-shape={variant}>
        <PageLoading variant={variant} marker={false} />
      </div>
    );
  return (
    <div className="route-pending">
      {PAGE_SKELETON_VARIANTS.map(page)}
      {(shown === ALL || shown === "settings") && (
        <div className="route-pending-settings">
          <SettingsScreenLoading marker={false} />
        </div>
      )}
      {(shown === ALL || shown === "list") && (
        <div className="route-pending-list">
          <UtilityListLoading marker={false} />
        </div>
      )}
    </div>
  );
}
