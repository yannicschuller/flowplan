// Several saved AI providers (#1912): a person's own and the instance's.
// Exactly one is active and stays where it always was (ai_user_settings,
// ai_instance; lib/ai/settings.ts), in the same shape: every feature, the
// settings file, the environment variables and an older version know only
// that one. The others wait in ai_saved_providers; switching swaps the two
// in one transaction.
//
// Each has its own sealed key. A waiting key is sealed for its owner, its
// entry and its kind and address: moved to another entry or beside another
// address it does not open, so it can only ever reach the address it was
// entered for. Views only say whether there is a key.
import { z } from "zod";
import { HttpError } from "../auth";
import { all, audit, id as newId, run } from "../db";
import { requireAdmin } from "../permissions";
import type { Identity } from "../types";
import { AI_DEFAULTS, AI_REASON_TEXT } from "./features";
import { keyHint, openSecret, sealSecret } from "./secrets";
import {
  activeRev,
  AI_PROVIDER_CHANGED,
  aiProviderName,
  aiProviderSchema,
  apiKeySchema,
  assertSettingsCaller,
  envKeyFor,
  INSTANCE_KEY_AAD,
  instanceAi,
  instanceAiSettings,
  lockAiProviders,
  MAX_AI_PROVIDERS,
  normalizeUrl,
  providerRev,
  sameEndpoint,
  savedCount,
  saveInstanceRow,
  saveUserRow,
  tooManyProviders,
  userAi,
  userAiKeyAad,
  type AiKey,
  type AiProviderSettings,
} from "./settings";
import { checkAiUrl } from "./transport";

export type ProviderScope = "instance" | "user";
type Row = { id: string; user_id: string | null; name: string; provider: string; key_cipher: string | null; key_hint: string };
const COLUMNS = "id,user_id,name,provider,key_cipher,key_hint";

const savedAad = (userId: string | null, entry: string, p: { kind: AiProviderSettings["kind"]; baseUrl: string }) => `ai-key:saved:${userId ?? "instance"}:${entry}:${p.kind}:${normalizeUrl(p.kind, p.baseUrl)}`;
const parse = (row: Row): AiProviderSettings | null => {
  try {
    return aiProviderSchema.parse(JSON.parse(row.provider));
  } catch {
    return null;
  }
};
const rows = async (userId: string | null) =>
  userId === null ? await all<Row>(`SELECT ${COLUMNS} FROM ai_saved_providers WHERE user_id IS NULL ORDER BY created_at,id`) : await all<Row>(`SELECT ${COLUMNS} FROM ai_saved_providers WHERE user_id=? ORDER BY created_at,id`, userId);
// Only among the owner's own: somebody else's id reads as not there.
const find = async (userId: string | null, id: string) => (await rows(userId)).find((r) => r.id === id);

function keyOf(row: Row, provider: AiProviderSettings): AiKey {
  if (row.key_cipher) {
    try {
      return { key: openSecret(row.key_cipher, savedAad(row.user_id, row.id, provider)), source: "stored", unreadable: false };
    } catch {
      return { key: "", source: "stored", unreadable: true };
    }
  }
  const key = row.user_id === null ? envKeyFor(provider) : "";
  return { key, source: key ? "env" : null, unreadable: false };
}
// For "Modelle abrufen" in the form of a saved provider (lib/ai/resolve.ts).
export async function savedProviderKey(userId: string | null, id: string) {
  const row = await find(userId, id);
  const provider = row && parse(row);
  return row && provider ? { provider, key: keyOf(row, provider) } : null;
}

// What the settings show: the active one's id, name and state, and the
// others – never a key.
export async function savedProvidersView(userId: string | null) {
  const { row, settings } = userId === null ? await instanceAi() : await userAi(userId);
  return {
    max: MAX_AI_PROVIDERS,
    active: { id: row?.provider_id ?? null, name: settings.provider ? (row?.provider_name ?? "") : "", rev: activeRev(row, settings.provider) },
    others: (await rows(userId)).flatMap((r) => {
      const provider = parse(r);
      if (!provider) return [];
      const key = keyOf(r, provider);
      return [{ id: r.id, name: r.name, provider, key: { stored: !!r.key_cipher, hint: r.key_cipher ? r.key_hint : "", fromEnv: key.source === "env", unreadable: key.unreadable }, rev: providerRev(r.id, r.name, provider, r.key_cipher) }];
    }),
  };
}

// Who changes whose list: administrators the instance's, everyone their own.
async function ownerOf(user: Identity, scope: ProviderScope) {
  assertSettingsCaller(user);
  if (scope === "instance") requireAdmin(user);
  const userId = scope === "instance" ? null : user.id;
  await lockAiProviders(userId);
  return userId;
}
async function requireAllowed(userId: string | null, provider: AiProviderSettings) {
  if (userId !== null && !(await instanceAiSettings()).userProviders) throw new HttpError(403, "Eigene KI-Anbieter sind auf dieser Instanz nicht erlaubt.");
  // As for the active one: own providers only at public https addresses.
  if (userId !== null) checkAiUrl(provider.baseUrl || AI_DEFAULTS[provider.kind].baseUrl, false);
  else if (provider.baseUrl) checkAiUrl(provider.baseUrl, true);
}
const activeId = async (userId: string | null) => (userId === null ? await instanceAi() : await userAi(userId)).row?.provider_id ?? null;
// The entry as the page showed it, else: changed, made active or deleted meanwhile.
async function requireEntry(userId: string | null, id: string, rev: string | undefined) {
  const row = await find(userId, id);
  if (!row) throw (await activeId(userId)) === id ? new HttpError(409, AI_PROVIDER_CHANGED) : new HttpError(404, "Nicht gefunden.");
  const provider = parse(row);
  if (rev !== undefined && rev !== providerRev(row.id, row.name, provider, row.key_cipher)) throw new HttpError(409, AI_PROVIDER_CHANGED);
  return { row, provider };
}
const auditAction = (userId: string | null) => (userId === null ? "admin.aiProvider" : "ai.provider");
const log = async (user: Identity, userId: string | null, detail: Record<string, unknown>) => await audit(user.id, auditAction(userId), userId ?? "instance", JSON.stringify(detail));

const saveInput = z.object({
  id: z.string().max(100).optional(),
  rev: z.string().max(40).optional(),
  name: aiProviderName.default(""),
  provider: aiProviderSchema,
  // A new key, null to remove it, absent to keep it.
  apiKey: apiKeySchema.nullable().optional(),
});
// Adds a provider that waits, or changes one that waits.
export async function saveSavedProvider(user: Identity, scope: ProviderScope, raw: unknown) {
  const userId = await ownerOf(user, scope);
  const b = saveInput.parse(raw);
  await requireAllowed(userId, b.provider);
  const old = b.id ? await requireEntry(userId, b.id, b.rev) : null;
  if (!old) {
    const active = (userId === null ? await instanceAi() : await userAi(userId)).settings.provider;
    if ((await savedCount(userId)) + (active ? 1 : 0) >= MAX_AI_PROVIDERS) throw tooManyProviders();
  }
  const id = old?.row.id ?? newId();
  let cipher = old?.row.key_cipher ?? null,
    hint = old?.row.key_hint ?? "";
  // Another kind or address: the stored key is gone.
  const moved = !!cipher && !(old?.provider && sameEndpoint(old.provider, b.provider));
  if (moved || b.apiKey === null) {
    cipher = null;
    hint = "";
  }
  if (typeof b.apiKey === "string") {
    cipher = sealSecret(b.apiKey, savedAad(userId, id, b.provider));
    hint = keyHint(b.apiKey);
  }
  await put({ id, user_id: userId, name: b.name, provider: JSON.stringify(b.provider), key_cipher: cipher, key_hint: hint });
  await log(user, userId, { saved: old ? "changed" : "added", provider: b.provider.kind, key: typeof b.apiKey === "string" ? "replaced" : moved || b.apiKey === null ? "removed" : "kept" });
  return { ok: true, id };
}
async function put(r: Row) {
  const now = Date.now();
  await run(
    "INSERT INTO ai_saved_providers(id,user_id,name,provider,key_cipher,key_hint,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,provider=excluded.provider,key_cipher=excluded.key_cipher,key_hint=excluded.key_hint,updated_at=excluded.updated_at",
    r.id,
    r.user_id,
    r.name,
    r.provider,
    r.key_cipher,
    r.key_hint,
    now,
    now,
  );
}

const entryInput = z.object({ id: z.string().min(1).max(100), rev: z.string().max(40).optional() });
// Makes a waiting provider the active one; the one before it waits. A
// request that is running keeps the provider it started with (its
// configuration was read at the start). For a person it also says that they
// want their own provider.
export async function switchProvider(user: Identity, scope: ProviderScope, raw: unknown) {
  const userId = await ownerOf(user, scope);
  const b = entryInput.parse(raw);
  const { row: target, provider } = await requireEntry(userId, b.id, b.rev);
  if (!provider) throw new HttpError(409, AI_REASON_TEXT["no-provider"][0]);
  await requireAllowed(userId, provider);
  const key = keyOf(target, provider);
  if (key.unreadable) throw new HttpError(409, AI_REASON_TEXT["key-unreadable"][0]);
  if (!key.key && AI_DEFAULTS[provider.kind].keyRequired) throw new HttpError(409, "Für diesen KI-Anbieter fehlt der API-Schlüssel. Bearbeite ihn zuerst.");
  const activeAad = userId === null ? INSTANCE_KEY_AAD : userAiKeyAad(userId);
  const active = userId === null ? await instanceAi() : await userAi(userId);
  const before = active.settings.provider;
  await run("DELETE FROM ai_saved_providers WHERE id=?", target.id);
  if (before) {
    const id = active.row?.provider_id ?? newId();
    // An unreadable key stays unreadable: shown as such, to be replaced.
    const cipher = active.row?.key_cipher && !active.key.unreadable ? sealSecret(openSecret(active.row.key_cipher, activeAad), savedAad(userId, id, before)) : (active.row?.key_cipher ?? null);
    await put({ id, user_id: userId, name: active.row?.provider_name ?? "", provider: JSON.stringify(before), key_cipher: cipher, key_hint: active.row?.key_hint ?? "" });
  }
  const cipher = key.source === "stored" ? sealSecret(key.key, activeAad) : null;
  const entry = { id: target.id, name: target.name };
  // Only the provider changes: whatever else follows a default or the
  // environment goes on following it.
  let config: Record<string, unknown> = {};
  try {
    config = JSON.parse(active.row?.config || "{}");
  } catch {}
  const hint = cipher ? target.key_hint : "";
  if (userId === null) await saveInstanceRow({ ...config, provider }, cipher, hint, entry);
  else await saveUserRow(userId, { ...config, provider, source: "user" }, cipher, hint, entry);
  await log(user, userId, { active: provider.kind, before: before?.kind ?? null });
  return { ok: true };
}

// The active one cannot be deleted while others wait: nothing else would
// take its place by itself. Also with own providers switched off.
export async function deleteSavedProvider(user: Identity, scope: ProviderScope, raw: unknown) {
  const userId = await ownerOf(user, scope);
  const b = entryInput.parse(raw);
  if ((await activeId(userId)) === b.id) throw new HttpError(409, "Dieser KI-Anbieter wird gerade verwendet. Wechsle zuerst zu einem anderen.");
  const { row, provider } = await requireEntry(userId, b.id, b.rev);
  await run("DELETE FROM ai_saved_providers WHERE id=?", row.id);
  await log(user, userId, { saved: "deleted", provider: provider?.kind ?? null });
  return { ok: true };
}

// lib/account-merge.ts: the source's providers move to the target, their
// keys sealed anew. Without AI settings of its own the target takes over the
// source's; else the source's active one joins the target's list. What does
// not fit in the list is left out, a key that does not open is dropped.
export async function mergeAiProviders(from: string, to: string) {
  const source = await userAi(from);
  const target = await userAi(to);
  const waiting = await rows(from);
  const reseal = (cipher: string | null, before: string, after: string) => {
    try {
      return cipher ? sealSecret(openSecret(cipher, before), after) : null;
    } catch {
      return null;
    }
  };
  let room = MAX_AI_PROVIDERS - (await savedCount(to));
  const add = async (r: Row, provider: AiProviderSettings, aad: string) => {
    if (room <= 0) return;
    room--;
    const id = newId();
    const cipher = reseal(r.key_cipher, aad, savedAad(to, id, provider));
    await put({ ...r, id, user_id: to, provider: JSON.stringify(provider), key_cipher: cipher, key_hint: cipher ? r.key_hint : "" });
  };
  if (source.row && !target.row) {
    if (source.settings.provider) room--;
    const cipher = reseal(source.row.key_cipher, userAiKeyAad(from), userAiKeyAad(to));
    await run("UPDATE ai_user_settings SET user_id=?,key_cipher=?,key_hint=? WHERE user_id=?", to, cipher, cipher ? source.row.key_hint : "", from);
  } else {
    if (target.settings.provider) room--;
    const p = source.settings.provider;
    if (source.row && p) await add({ id: "", user_id: from, name: source.row.provider_name, provider: "", key_cipher: source.row.key_cipher, key_hint: source.row.key_hint }, p, userAiKeyAad(from));
  }
  for (const r of waiting) {
    const p = parse(r);
    if (p) await add(r, p, savedAad(from, r.id, p));
  }
  await run("DELETE FROM ai_saved_providers WHERE user_id=?", from);
  await run("DELETE FROM ai_user_settings WHERE user_id=?", from);
}
