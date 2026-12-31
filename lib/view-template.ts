// The record template "New" uses in a view (#2004): the view's own default,
// else the database's, else none. A view that names a deleted template
// counts as one without.
import type { View } from "./types";

export type RecordTemplate = { id: string; name: string; is_default: number };

/** The view's own default template, while it exists. */
export const ownTemplate = (view: Pick<View, "template">, templates: readonly RecordTemplate[] = []) => (view.template ? templates.find((t) => t.id === view.template) : undefined);

/** The template a new record of the view starts from. */
export const viewTemplate = (view: Pick<View, "template">, templates: readonly RecordTemplate[] = []) => ownTemplate(view, templates) ?? templates.find((t) => t.is_default);

/** From this many templates on, the list has a search field. */
export const TEMPLATE_SEARCH_MIN = 8;
