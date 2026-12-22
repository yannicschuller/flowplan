// A record's calls, meetings, notes and attached mails (record_entries,
// modules/databases/record-entries.ts) go to the trash with it and come back with it
// (modules/databases/row-trash.ts), so deleting the record for good deletes them too.
// A file of its own: modules/databases/record-entries.ts needs the record's rights.
import { all, run } from "@/modules/platform/db";

type TrashedEntry = { id: string; kind: string; at: number; text: string; mail: string | null; user_id: string | null; created_at: number; updated_at: number };
export type TrashedEntries = TrashedEntry[];

export async function takeRecordEntries(rowId: string): Promise<TrashedEntries> {
  const entries = await all<TrashedEntry>("SELECT id,kind,at,text,mail,user_id,created_at,updated_at FROM record_entries WHERE row_id=? ORDER BY at", rowId);
  await run("DELETE FROM record_entries WHERE row_id=?", rowId);
  return entries.map((e) => ({ ...e, at: Number(e.at), created_at: Number(e.created_at), updated_at: Number(e.updated_at) }));
}

export async function returnRecordEntries(pageId: string, rowId: string, entries: TrashedEntries | undefined) {
  for (const e of entries || [])
    await run(
      // Without the person when the account was deleted meanwhile.
      "INSERT INTO record_entries(id,page_id,row_id,kind,at,text,mail,user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,(SELECT id FROM users WHERE id=?),?,?) ON CONFLICT DO NOTHING",
      String(e.id),
      pageId,
      rowId,
      String(e.kind),
      Number(e.at) || 0,
      String(e.text ?? ""),
      e.mail ?? null,
      e.user_id ?? null,
      Number(e.created_at) || Date.now(),
      Number(e.updated_at) || Date.now(),
    );
}
