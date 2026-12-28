import { NEW_TIMELINE } from "./database-timeline";
import { newGallery } from "@/modules/shared/database-gallery";
import type { View } from "@/modules/shared/types";

// "Darstellung" in a view's settings (#1818): another layout for a view that
// exists. Everything the layouts share stays (filters, sorting, grouping,
// visible properties and their order), and so does what only the old layout
// uses, so changing back finds it again. A layout the view has not had yet
// starts like a new view of it. The name follows only while it is still the
// old layout's own name.
export function viewTypePatch(view: View, type: View["type"], names: { old: readonly string[]; next: string }): Partial<View> {
  return {
    type,
    ...(names.old.includes(view.name) && { name: names.next }),
    ...(type === "timeline" && !view.timeline && { timeline: NEW_TIMELINE }),
    ...(type === "gallery" && !view.gallery && { gallery: newGallery }),
  };
}
