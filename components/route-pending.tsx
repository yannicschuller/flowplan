"use client";
// The placeholder rendered with the server's start page: hidden unless the
// address names another place (<html data-route-pending>, lib/route-pending.ts),
// then app/globals.css shows the one of that place's shape instead of the
// start page until the workspace has drawn it. A page shows the shape this
// tab saw it in last (<html data-route-shape>, lib/page-skeleton.ts),
// otherwise a document's (app/page-loading.css picks it).
import { PageLoading, SettingsScreenLoading, UtilityListLoading } from "./page-skeleton";
import type { PageSkeletonVariant } from "@/lib/page-skeleton";

const PAGE_SHAPES: PageSkeletonVariant[] = ["document", "database", "whiteboard", "canvas", "list"];

export function RoutePendingPlaceholder() {
  return (
    <div className="route-pending">
      {PAGE_SHAPES.map((variant) => (
        <div key={variant} className="route-pending-page" data-shape={variant}>
          <PageLoading variant={variant} />
        </div>
      ))}
      <div className="route-pending-settings">
        <SettingsScreenLoading />
      </div>
      <div className="route-pending-list">
        <UtilityListLoading />
      </div>
    </div>
  );
}
