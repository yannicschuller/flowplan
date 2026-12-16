import { z } from "zod";

// Sections of a record page's properties (#646): named groups, set per
// database in its record layout (database.recordLayout → sections, beside
// `order` and `hidden`, modules/database-model/record-layout.ts). Properties in no section stay
// at the top, unnamed, as before; the sections follow in their order, each
// with its properties in its own order. Deleting a section puts its
// properties back at the end of the top group. Forms, views and the rows'
// data know nothing of sections.
export const RECORD_SECTIONS_MAX = 30;

export const RECORD_SECTION_NAME_MAX = 80;

export const recordSectionIdPattern = /^[A-Za-z0-9_-]{1,40}$/;

// No control characters (line breaks, tabs …) in a heading.
export const controls = new RegExp(String.raw`[\u0000-\u001f\u007f]`);

export const recordSectionSchema = z.object({
  id: z.string().regex(recordSectionIdPattern),
  name: z
    .string()
    .trim()
    .min(1)
    .max(RECORD_SECTION_NAME_MAX)
    .refine((name) => !controls.test(name), "No control characters"),
  // The section's properties in its order: field ids without the title.
  fields: z.array(z.string().min(1).max(100)).max(500).default([]),
});

export const recordSectionsSchema = z
  .array(recordSectionSchema)
  .max(RECORD_SECTIONS_MAX)
  .superRefine((sections, ctx) => {
    const seen = new Set<string>();
    for (const [index, section] of sections.entries()) {
      if (seen.has(section.id)) ctx.addIssue({ code: "custom", path: [index, "id"], message: "Duplicate section id" });
      seen.add(section.id);
    }
  });
