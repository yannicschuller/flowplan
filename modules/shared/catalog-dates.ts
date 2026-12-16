// The relative dates of the template catalog's example records ("@+3" =
// in three days). Its own module so the client can resolve them (a
// database made offline, modules/offline/offline-local-database.ts) without pulling
// the whole catalog (modules/templates/template-catalog.ts) into the workspace shell.
import { z } from "zod";
import type { Row } from "@/modules/shared/record-types";

// "@+3" → date in three days (YYYY-MM-DD), relative to `today`.
export function resolveCatalogDates(cells: Row["cells"], today = new Date()) {
  return Object.fromEntries(
    Object.entries(cells).map(([key, value]) => {
      const match = /^@([+-]\d+)$/.exec(z.string().safeParse(value).data ?? "");
      if (!match) return [key, value];
      const date = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() + Number(match[1])));
      return [key, date.toISOString().slice(0, 10)];
    }),
  );
}
