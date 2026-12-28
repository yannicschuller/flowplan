// A database as a saved template and in archives: properties, views, the
// records, two-way relations inside it, record templates and the form
// (modules/templates/page-templates.ts applies it; modules/import-export/archive.ts
// and the importers write it).
import { z } from "zod";
import { appearanceSchema } from "@/modules/ui/page-appearance";
import { relationPairSchema } from "@/modules/database-model/relation-sync";
import { formConfigSchema } from "@/modules/database-model/form-settings";
import { field, view } from "./database-schema";

export const savedRowTemplateSchema = z.object({
  name: z.string().min(1).max(500),
  cells: z.record(z.string(), z.unknown()),
  html: z.string().max(2_000_000),
  is_default: z.number().int().min(0).max(1),
});
export const savedDatabaseTemplateSchema = z.object({
  appearance: appearanceSchema.optional(),
  database: z.object({
    page_id: z.string().uuid().optional(),
    fields: z.array(field).min(1).max(80),
    views: z.array(view).min(1).max(30),
    // Of the database settings only the card mapping of a flashcard deck
    // travels (docs/specs/flashcards.md §8.4) – checked against the
    // properties when applied; learning states never do.
    // A vocabulary (#1799, modules/document-model/vocabulary.ts) stays one, too.
    settings: z.object({ study: z.unknown().optional(), vocabulary: z.unknown().optional() }).optional(),
    // The record layout (how records open, properties, sub-pages #449):
    // read leniently when applied (modules/database-model/record-layout.ts), so an older or
    // newer template never fails over it.
    recordLayout: z.unknown().optional(),
  }),
  rows: z
    .array(
      z.object({
        id: z.string().uuid(),
        cells: z.record(z.string(), z.unknown()),
        content: z.string().max(2_000_000).default(""),
        position: z.number().finite().default(0),
      }),
    )
    .max(5000)
    .default([]),
  relationPairs: z.array(relationPairSchema).max(40).default([]),
  rowTemplates: z.array(savedRowTemplateSchema).max(500).optional(),
  formConfig: formConfigSchema.optional(),
});
