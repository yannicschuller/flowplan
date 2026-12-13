// AI suggestion for quick capture (the desktop app's capture window): from
// the text, which database it belongs in, a title and property values –
// shown as chips to accept or ignore, never applied by themselves.
//
// Two ways, decided here per person:
//   - the instance's AI ("KI-Aktionen" / "AI actions": proposals that are
//     only applied after confirming): POST /api/ai/capture/suggest;
//   - Apple's on-device model on a Mac (the desktop app's helper,
//     device-ai.js): the server builds the prompt (POST …/suggest with
//     device: true), the Mac answers it, and the answer is checked here
//     (POST /api/ai/capture/check) – the text never reaches the server's AI.
// Off when an administrator or the person switched AI (or AI actions) off.
// Only the names of databases and properties the AI may read are sent,
// never their content; "Für KI gesperrt" databases are left out.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { and, eq, sql } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import type { Identity, Page } from "@/modules/shared/types";
import { captureTargetList } from "@/modules/document-model/readable-pages";
import { findMember, type CaptureMember, type CaptureProperty } from "@/modules/database-model/capture-parse";
import { aiMayRead } from "./access";
import { aiJson } from "./json";
import { deviceGate, resolveAi } from "./resolve";
import { requireAi } from "./run";
import { featureAllowed, instanceAiSettings, userAiSettings } from "./settings";

export const SUGGEST_LIMITS = { text: 4000, databases: 25, deviceDatabases: 8, options: 20, properties: 12 } as const;

// Which way a suggestion can be made for this person, or null.
export async function captureSuggestMode(user: Identity): Promise<{ server: boolean; device: boolean; prefer: "server" | "device" } | null> {
  const server = (await resolveAi(user, "actions")).ok;
  const own = await userAiSettings(user.id);
  const device = !(await deviceGate(user, "write")) && featureAllowed(await instanceAiSettings(), "actions") && own.features.actions !== false;
  if (!server && !device) return null;
  return { server, device, prefer: device && (own.device !== "fallback" || !server) ? "device" : "server" };
}

type Candidate = { id: string; name: string; workspaceId: string; properties: CaptureProperty[] };
// Lazy: modules/capture/desktop-capture imports this file for
// captureSuggestMode; only a suggestion needs the capture properties.
async function propertiesOf(user: Identity, page: Page) {
  const { captureProperties } = await import("@/modules/databases/capture-properties");
  return await captureProperties(user, page);
}
// Databases of workspaces where this AI may run for the person: the switch
// "no AI for guests" (and every other workspace rule) is checked for each
// candidate's workspace, not only the first one's.
async function candidates(user: Identity, max: number, via: "server" | "device", only?: string[]): Promise<Candidate[]> {
  const list: Candidate[] = [];
  const gate = new Map<string, boolean>();
  const allowed = async (workspaceId: string) => {
    if (!gate.has(workspaceId))
      gate.set(workspaceId, via === "server" ? (await resolveAi(user, "actions", { workspaceId })).ok : !(await deviceGate(user, "write", { workspaceId })));
    return gate.get(workspaceId)!;
  };
  for (const t of await captureTargetList(user)) {
    if (t.kind !== "database" || (only && !only.includes(t.id)) || !(await aiMayRead(user, t.id))) continue;
    // Raw: the whole page row, read as a Page for propertiesOf().
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", t.id);
    if (!page || !(await allowed(page.workspace_id))) continue;
    const properties = (await propertiesOf(user, page)).filter((p) => p.type !== "files").slice(0, SUGGEST_LIMITS.properties);
    list.push({ id: t.id, name: t.name, workspaceId: page.workspace_id, properties: properties.map((p) => ({ ...p, options: p.options?.slice(0, SUGGEST_LIMITS.options) })) });
    if (list.length >= max) break;
  }
  return list;
}

const SYSTEM = [
  "Du ordnest eine schnell erfasste Notiz ein. Wähle aus dem Katalog die passendste Datenbank,",
  "einen kurzen Titel (höchstens 80 Zeichen, in der Sprache der Notiz) und Werte für Eigenschaften,",
  "die die Notiz eindeutig nennt. Nur Eigenschaften und Optionen aus dem Katalog; Daten als YYYY-MM-DD;",
  "Personen mit ihrem Namen. Antworte nur mit JSON:",
  '{"targetId":"<id>","title":"…","fields":[{"name":"<Eigenschaft>","value":"<Wert>"}]}',
].join(" ");
const suggestionText = z.string().max(300);
const fieldValue = z.union([suggestionText, z.array(suggestionText).max(20), z.number(), z.boolean(), z.null()]);
// The device model answers fields as a list (its schemas need named properties).
const answerSchema = z.object({
  targetId: z.string().max(100),
  title: z.string().max(300).default(""),
  fields: z
    .union([z.record(z.string().max(200), fieldValue), z.array(z.object({ name: z.string().max(200), value: fieldValue })).max(30).transform((list) => Object.fromEntries(list.map((f) => [f.name, f.value])))])
    .default({}),
});
export const suggestInput = z.object({
  text: z.string().trim().min(3).max(SUGGEST_LIMITS.text),
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  // The databases to choose from (the capture window's list); all when absent.
  targets: z.array(z.uuid()).max(50).optional(),
  device: z.boolean().default(false),
});

function catalogPrompt(list: Candidate[], text: string, today: string) {
  const catalog = list.map((c) => ({ id: c.id, name: c.name, properties: c.properties.map((p) => ({ name: p.name, type: p.type, ...(!!p.options && { options: p.options }) })) }));
  return `Heute ist ${today}.\nKatalog (JSON):\n${JSON.stringify(catalog)}\n\nNotiz:\n<notiz>\n${text}\n</notiz>`;
}

// The model's answer as checked chips: a known database, a title, and only
// values that fit the property (an option it has, a real day, a member).
export async function checkSuggestion(list: Candidate[], members: (workspaceId: string) => (CaptureMember[]) | Promise<CaptureMember[]>, raw: Parameters<typeof answerSchema.parse>[0]) {
  const answer = answerSchema.parse(raw);
  const target = list.find((c) => c.id === answer.targetId) || null;
  const title = answer.title.replace(/\s+/g, " ").trim().slice(0, 120);
  const fields: { id: string; name: string; value: unknown; label: string }[] = [];
  if (target)
    for (const [name, value] of Object.entries(answer.fields)) {
      const p = target.properties.find((f) => f.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase() || f.id === name);
      if (!p || value === null || value === "") continue;
      const text = suggestionText.safeParse(value).data;
      const option = (v: z.infer<typeof fieldValue>) => p.options?.find((o) => o.toLocaleLowerCase() === String(v).trim().toLocaleLowerCase());
      if (p.type === "date" && text !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(text.slice(0, 10))) {
        const day = text.slice(0, 10);
        if (new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day) fields.push({ id: p.id, name: p.name, value: day, label: day });
      } else if (p.type === "select" && option(value)) fields.push({ id: p.id, name: p.name, value: option(value), label: option(value)! });
      else if (p.type === "multiselect") {
        const values = (Array.isArray(value) ? value : String(value).split(",")).map(option).filter((v): v is string => !!v);
        if (values.length) fields.push({ id: p.id, name: p.name, value: [...new Set(values)], label: [...new Set(values)].join(", ") });
      } else if (p.type === "person") {
        const member = findMember(await members(target.workspaceId), String(value));
        if (member) fields.push({ id: p.id, name: p.name, value: member.id, label: member.name || member.email });
      } else if (p.type === "url" && text !== undefined && /^https?:\/\/\S+$/i.test(text.trim())) fields.push({ id: p.id, name: p.name, value: text.trim(), label: text.trim() });
    }
  return { suggestion: { targetId: target?.id || null, targetName: target?.name || null, title, fields } };
}
const membersOf = async (workspaceId: string): Promise<CaptureMember[]> =>
  await orm
    .select({ id: usersTable.id, name: usersTable.name, email: usersTable.email })
    .from(membersTable)
    .innerJoin(usersTable, eq(usersTable.id, membersTable.user_id))
    .where(and(eq(membersTable.workspace_id, workspaceId), sql`coalesce(${usersTable.disabled}, 0) = 0`))
    .limit(500);

// The server's AI answers – or, with device: true, the prompt for the Mac.
export async function suggestCapture(user: Identity, raw: Parameters<typeof suggestInput.parse>[0], signal?: AbortSignal) {
  const input = suggestInput.parse(raw);
  const mode = await captureSuggestMode(user);
  if (!mode) throw new HttpError(403, ct("KI ist ausgeschaltet.", "AI is switched off."));
  if (input.device) {
    if (!mode.device) throw new HttpError(403, ct("KI auf dem Gerät ist ausgeschaltet.", "On-device AI is switched off."));
    const list = await candidates(user, SUGGEST_LIMITS.deviceDatabases, "device", input.targets);
    if (!list.length) throw new HttpError(409, ct("Keine Datenbank, in die erfasst werden kann.", "No database to capture into."));
    return {
      device: {
        instructions: SYSTEM,
        prompt: catalogPrompt(list, input.text.slice(0, 2000), input.today),
        schema: {
          type: "object",
          properties: {
            targetId: { type: "string", enum: list.map((c) => c.id) },
            title: { type: "string" },
            fields: { type: "array", maxItems: 8, items: { type: "object", properties: { name: { type: "string" }, value: { type: "string" } }, required: ["name", "value"] } },
          },
          required: ["targetId", "title", "fields"],
        },
        temperature: 0.2,
        maxTokens: 400,
      },
    };
  }
  if (!mode.server) throw new HttpError(403, ct("KI ist ausgeschaltet.", "AI is switched off."));
  const list = await candidates(user, SUGGEST_LIMITS.databases, "server", input.targets);
  if (!list.length) throw new HttpError(409, ct("Keine Datenbank, in die erfasst werden kann.", "No database to capture into."));
  await requireAi(user, "actions", { workspaceId: list[0].workspaceId });
  const answer = await aiJson(user, "actions", { system: SYSTEM, messages: [{ role: "user", content: catalogPrompt(list, input.text, input.today) }], maxTokens: 600 }, answerSchema, {
    workspaceId: list[0].workspaceId,
    signal,
  });
  return await checkSuggestion(list, membersOf, answer);
}

// The Mac's answer to the device prompt, checked like the server's.
const deviceSuggestionInput = z.object({ answer: z.unknown(), targets: z.array(z.uuid()).max(50).optional() });
export async function checkDeviceSuggestion(user: Identity, raw: Parameters<typeof deviceSuggestionInput.parse>[0]) {
  const input = deviceSuggestionInput.parse(raw);
  const mode = await captureSuggestMode(user);
  if (!mode?.device) throw new HttpError(403, ct("KI auf dem Gerät ist ausgeschaltet.", "On-device AI is switched off."));
  const list = await candidates(user, SUGGEST_LIMITS.deviceDatabases, "device", input.targets);
  return await checkSuggestion(list, membersOf, input.answer);
}
