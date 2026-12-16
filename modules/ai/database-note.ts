// Which databases an AI answer read its records from ("Daten aus: Server
// (12 Einträge)"): shared by the server (modules/ai/database-context.ts) and the
// browser (writing assistant, AI actions). No server imports.

import { z } from "zod";

export const databaseNote = z.object({ pageId: z.string(), title: z.string(), included: z.number(), total: z.number() });
export type DatabaseNote = z.infer<typeof databaseNote>;

// The writing assistant's answer carries the list in this header.
export const DATABASES_HEADER = "X-Flowplan-AI-Databases";

// Base64 of UTF-8 JSON (titles are not header-safe).
export function encodeDatabaseNotes(notes: DatabaseNote[]): string {
  const bytes = new TextEncoder().encode(JSON.stringify(notes));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function decodeDatabaseNotes(header: string | null | undefined): DatabaseNote[] {
  if (!header) return [];
  try {
    const bytes = Uint8Array.from(atob(header), (c) => c.charCodeAt(0));
    const list = JSON.parse(new TextDecoder().decode(bytes));
    if (!Array.isArray(list)) return [];
    const notes: DatabaseNote[] = [];
    for (const item of list) {
      const note = databaseNote.safeParse(item);
      if (!note.success) continue;
      notes.push({ ...note.data, title: note.data.title.slice(0, 200) });
      if (notes.length === 10) break;
    }
    return notes;
  } catch {
    return [];
  }
}
