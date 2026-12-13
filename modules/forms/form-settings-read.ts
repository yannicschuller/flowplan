// The stored form settings of a database page, read on their own: saving
// a survey (modules/forms/survey-server.ts) needs only this read, not the
// whole form handling (modules/forms/forms.ts, which re-exports it).
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { formsTable } from "@/modules/platform/db-schema/forms";
import { formConfigSchema, type FormConfig } from "@/modules/database-model/form-settings";

export async function formSettings(pageId: string): Promise<FormSettings | null> {
  const [raw] = await orm.select().from(formsTable).where(eq(formsTable.page_id, pageId)).limit(1);
  if (!raw) return null;
  return {
    ...raw,
    token: raw.token!,
    enabled: raw.enabled!,
    internal: raw.internal!,
    anonymous: raw.anonymous!,
    config: formConfigSchema.parse(JSON.parse(raw.config)),
  };
}
// A database's form as stored, with its settings read.
export type FormSettings = {
  token: string;
  enabled: number;
  internal: number;
  anonymous: number;
  config: FormConfig;
};
