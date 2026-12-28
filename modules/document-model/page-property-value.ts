import { z } from "zod";
import { and, eq, sql as q } from "drizzle-orm";
import { HttpError } from "@/modules/platform/http-error";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { validDateValue } from "@/modules/shared/date-values";
import { foldName } from "@/modules/shared/fold-name";
import { readNumber } from "@/modules/shared/read-number";
import { isComputedProperty, MAX_OPTIONS, MAX_TEXT_VALUE, type PageMeta, type PagePropertyDef } from "./page-properties";

type StoredPropertyValue = string | number | true | string[] | null;
const propertyString = z.string();
const propertyNumber = z.number();
const propertyText = z.union([propertyString, propertyNumber, z.nan(), z.literal([Infinity, -Infinity])]);
const propertyOptions = z.array(propertyString).max(MAX_OPTIONS);

// A value for a definition as stored, or null for "no value" (removed).
export async function parsePropertyValue(def: PagePropertyDef, value: PageMeta["values"][string], workspaceId: string): Promise<StoredPropertyValue> {
  if (isComputedProperty(def.type)) throw new HttpError(400, `${def.name}: Diese Eigenschaft wird automatisch gesetzt.`);
  if (value === null || value === undefined || value === "") return null;
  const bad = (): never => {
    throw new HttpError(400, `${def.name}: Ungültiger Wert.`);
  };
  switch (def.type) {
    case "number": {
      const text = propertyString.safeParse(value).data;
      const number = propertyNumber.safeParse(text?.trim() ? readNumber(text) : value);
      return number.success ? number.data : bad();
    }
    case "checkbox":
      if (value !== true && value !== false) return bad();
      return value ? true : null;
    case "date":
      if (!validDateValue(value)) return bad();
      return value;
    case "select": {
      const text = propertyString.safeParse(value);
      if (!text.success) return bad();
      const option = def.options.find((o) => foldName(o) === foldName(text.data));
      if (!option) throw new HttpError(400, `${def.name}: Unbekannte Auswahl.`);
      return option;
    }
    case "multiselect": {
      const list = propertyOptions.safeParse(Array.isArray(value) ? value : [value]);
      if (!list.success) return bad();
      const chosen = new Set<string>();
      for (const item of list.data) {
        const option = def.options.find((o) => foldName(o) === foldName(item));
        if (option === undefined) throw new HttpError(400, `${def.name}: Unbekannte Auswahl.`);
        chosen.add(option);
      }
      return chosen.size ? [...chosen] : null;
    }
    case "person": {
      const text = propertyString.safeParse(value);
      if (!text.success) return bad();
      if (!(await orm.select({ one: q`1` }).from(membersTable).where(and(eq(membersTable.workspace_id, workspaceId), eq(membersTable.user_id, text.data))).limit(1)).length)
        throw new HttpError(400, `${def.name}: Mitglied fehlt.`);
      return text.data;
    }
    default: {
      const parsed = propertyText.safeParse(value);
      if (!parsed.success) return bad();
      const text = String(parsed.data).replace(/(?![\t\n\x7f])(?=\p{ASCII})\p{Cc}/gu, "").trim();
      if (text.length > MAX_TEXT_VALUE) throw new HttpError(400, `${def.name}: Höchstens 2000 Zeichen.`);
      return text || null;
    }
  }
}
