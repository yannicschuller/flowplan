// Values the database computes, cut verbatim out of modules/import-export/markdown-export.ts
// (which re-exports it) so that the AI's record lists (modules/ai/content.ts) read it without
// loading the Markdown export: exported, but not read back on import.
export const computedTypes = ["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "time", "sla", "last_contact", "next_step"];
