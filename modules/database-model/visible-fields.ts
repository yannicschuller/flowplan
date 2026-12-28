import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { guestTagOptions } from "@/modules/record-access/guest-tags";
import { withoutHiddenPoints } from "./database-settings-schema";
import { readablePickerFilters } from "./relation-default-filter-server";
import type { DatabaseSettings } from "@/modules/shared/database-settings-schema";
import type { Field, Identity, Page } from "@/modules/shared/types";

// The properties a person sees, in order.
// Guests see as options of tag-backed properties only the tags used in the
// records they see (modules/databases/tag-fields.ts). In a file of their own
// (modules/record-access/field-access.ts, modules/record-access/guest-tags.ts
// import nothing from here), so field-access need not load the guest tags.
export async function visibleFields(user: Identity, page: Page, fields: Field[]) {
  const hidden = await hiddenFieldsFor(user, page, fields);
  // Filters of relation pickers (#1709): without conditions on properties of
  // the linked database that this person does not see.
  return await readablePickerFilters(user, await guestTagOptions(user, page, hidden.size ? fields.filter((f) => !hidden.has(f.id)) : fields));
}
export async function readableDatabase<D extends { fields: Field[]; settings?: DatabaseSettings }>(user: Identity, page: Page, d: D): Promise<D> {
  const settings = d.settings && withoutHiddenPoints(d.settings, await hiddenFieldsFor(user, page, d.fields));
  return { ...d, ...(settings && { settings }), fields: await visibleFields(user, page, d.fields) };
}
