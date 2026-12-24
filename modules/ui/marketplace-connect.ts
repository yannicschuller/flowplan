// Submitting to the marketplace straight from the publish dialog (#1542;
// contract: flowplan-marketplace README "Direct submission"), as functions
// the dialog and the tests share. Client-safe.
//
//   Connecting once: Flowplan opens <marketplace>/connect; that window posts
//   {type: "flowplan-connect-ready"}; Flowplan answers {type:
//   "flowplan-connect-request", state}; the person signs in there and allows
//   the origin the browser reported for this window; the window posts {type:
//   "flowplan-connect-grant", state, token, …} to that origin only, and
//   Flowplan says {type: "flowplan-connect-done", state}.
//
//   Submitting: the browser sends the package with that token, without
//   cookies. The token stays in this browser, per account of this instance;
//   the Flowplan server never sees it and never contacts the marketplace.
import { z } from "zod";
import type { JsonValue } from "@/modules/shared/json-value";
import type { PublishFields } from "@/modules/shared/marketplace-handover";
import { publishMeta } from "@/modules/shared/marketplace-handover";

export const connectAddress = (origin: string) => `${origin}/connect`;
export const CONNECT_WINDOW = "popup,width=520,height=760";

const connectReady = z.object({ type: z.literal("flowplan-connect-ready") });
export const isConnectReady = (data: Parameters<typeof connectReady.safeParse>[0]) => connectReady.safeParse(data).success;
export const connectRequest = (state: string) => ({ type: "flowplan-connect-request", state });
export const connectDone = (state: string) => ({ type: "flowplan-connect-done", state });
// 32 random bytes; getRandomValues also exists on plain http in a private network.
export function newState() {
  let binary = "";
  for (const byte of crypto.getRandomValues(new Uint8Array(32))) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export type Grant = { origin: string; token: string; expiresAt: number; name: string };
export type ConnectAnswer = { type: "grant"; grant: Grant } | { type: "refused"; reason: "origin" | "declined" };
const TOKEN = /^mpg_[A-Za-z0-9_-]{20,100}$/;

const grantFields = z.object({
  origin: z.string(),
  token: z.string().regex(TOKEN),
  expiresAt: z.number(),
  name: z.string().transform((name) => name.slice(0, 80)),
}) satisfies z.ZodType<Grant>;
const parseGrant = grantFields.nullable().catch(null).parse;
const connectAnswer = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("flowplan-connect-refused"), state: z.string(), reason: z.literal("origin").optional().catch(undefined) }),
    z.object({ type: z.literal("flowplan-connect-grant"), state: z.string(), token: z.string(), expiresAt: z.number(), account: z.object({ name: z.string() }) }),
  ])
  .nullable()
  .catch(null);
// The answer of the connect window (its origin and window were checked with
// trustedSource): only with the state of this very request.
export function parseConnectAnswer(data: Parameters<typeof connectAnswer.parse>[0], state: string, origin: string): ConnectAnswer | null {
  const message = connectAnswer.parse(data);
  if (!message || !state || message.state !== state) return null;
  if (message.type === "flowplan-connect-refused") return { type: "refused", reason: message.reason ?? "declined" };
  const grant = parseGrant({ origin, token: message.token, expiresAt: message.expiresAt, name: message.account.name });
  return grant && { type: "grant", grant };
}

/* ---------- The grant in this browser ---------- */

const PREFIX = "flowplan-marketplace-grant:";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
function browserStore(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
// The grant of this account for the configured marketplace; one that ran out
// or belongs to another marketplace is removed.
export function readGrant(userId: string, origin: string, at = Date.now(), store = browserStore()): Grant | null {
  try {
    const raw = store?.getItem(PREFIX + userId);
    if (!raw) return null;
    const grant = parseGrant(JSON.parse(raw));
    if (grant && grant.origin === origin && grant.expiresAt > at) return grant;
    store!.removeItem(PREFIX + userId);
  } catch {}
  return null;
}
// False when the browser keeps nothing (the grant then lasts for this dialog).
export function saveGrant(userId: string, grant: Grant, store = browserStore()) {
  try {
    store?.setItem(PREFIX + userId, JSON.stringify(grant));
    return !!store;
  } catch {
    return false;
  }
}
export function forgetGrant(userId: string, store = browserStore()) {
  try {
    store?.removeItem(PREFIX + userId);
  } catch {}
}
// Signing out on this device (modules/auth/ui/sign-out.ts): no grant of any
// account stays, and the marketplace drops them too when it can be reached.
export function forgetAllGrants(store = browserStore(), revoke: (grant: Grant) => void = revokeGrant) {
  try {
    if (!store) return;
    const keys = Array.from({ length: store.length }, (_, i) => store.key(i)).filter((k): k is string => !!k?.startsWith(PREFIX));
    for (const key of keys) {
      const raw = store.getItem(key);
      store.removeItem(key);
      try {
        const grant = parseGrant(JSON.parse(raw || "null"));
        if (grant) revoke(grant);
      } catch {}
    }
  } catch {}
}

/* ---------- Requests to the marketplace ---------- */

// Never with cookies, and the address of the open page stays here (the
// browser names only this instance's origin).
const request = (grant: Grant | null, init: RequestInit = {}): RequestInit => ({
  ...init,
  credentials: "omit",
  cache: "no-store",
  referrerPolicy: "no-referrer",
  redirect: "error",
  ...(grant && { headers: { Authorization: `Bearer ${grant.token}` } }),
});
export function revokeGrant(grant: Grant) {
  fetch(`${grant.origin}/api/direct/grant`, request(grant, { method: "DELETE", keepalive: true })).catch(() => console.warn("The marketplace could not be told to drop the connection"));
}
const directOffer = z.object({ submit: z.literal(1) });
// Does this marketplace take direct submissions? Older ones answer 404.
// Asked only once someone chooses "Verbinden": until then nothing tells the
// marketplace this instance's address.
export async function offersDirect(origin: string, fetcher: typeof fetch = fetch) {
  try {
    const response = await fetcher(`${origin}/api/direct`, request(null, { signal: AbortSignal.timeout(8_000) }));
    return response.ok && directOffer.safeParse(await response.json()).success;
  } catch {
    return false;
  }
}

export const LICENSES = ["CC-BY-4.0", "CC0-1.0", "MIT"] as const;
export type License = (typeof LICENSES)[number];
export const LICENSE_URLS = {
  "CC-BY-4.0": "https://creativecommons.org/licenses/by/4.0/",
  "CC0-1.0": "https://creativecommons.org/publicdomain/zero/1.0/",
  MIT: "https://opensource.org/license/mit",
} satisfies Record<License, string>;
// The form of the marketplace's submit page, filled from the dialog.
export function submissionMeta(fields: PublishFields, extra: { minVersion: string; license: License; rights: boolean }) {
  return {
    titleDe: fields.titleDe.trim(),
    titleEn: fields.titleEn.trim(),
    summaryDe: fields.summaryDe.trim(),
    summaryEn: fields.summaryEn.trim(),
    category: fields.category,
    tags: publishMeta(fields).tags,
    language: fields.language,
    ...extra,
  };
}

export type Finding = { level: "error" | "warning" | "info"; de: string; en: string; at?: string };
export type SubmitProblem = "disconnected" | "refused" | "form" | "too_large" | "rate_limited" | "unreachable" | "failed";
export type SubmitResult = { ok: true; url: string; findings: Finding[] } | { ok: false; problem: SubmitProblem; findings: Finding[] };

const finding = z
  .object({ level: z.enum(["error", "warning", "info"]), de: z.string(), en: z.string(), at: z.string().optional().catch(undefined) })
  .transform(({ at, ...found }): Finding => (at === undefined ? found : { ...found, at }));
// What cannot be read of the marketplace's answer is left out.
const submitAnswer = z
  .object({
    findings: z
      .array(finding.nullable().catch(null))
      .catch([])
      .transform((list) => list.filter((f) => f !== null).slice(0, 50)),
    versionId: z.string().optional().catch(undefined),
    error: z.string().optional().catch(undefined),
  })
  .catch({ findings: [] });
// Where the person sees the submission: built here, never an address from the answer.
export const submissionAddress = (origin: string, versionId: string) => `${origin}/me?sent=${encodeURIComponent(versionId)}#v-${encodeURIComponent(versionId)}`;

export function submitResult(origin: string, status: number, body: JsonValue): SubmitResult {
  const { findings, versionId, error } = submitAnswer.parse(body);
  if (status === 201 && versionId !== undefined) return { ok: true, url: submissionAddress(origin, versionId), findings };
  const problem: SubmitProblem =
    status === 401 ? "disconnected" : status === 413 ? "too_large" : status === 429 ? "rate_limited" : error === "package_invalid" ? "refused" : error === "invalid_form" ? "form" : "failed";
  return { ok: false, problem, findings };
}
// Is the grant still good? Asked before the package is built and sent, so an
// ended connection shows at once.
export async function grantProblem(grant: Grant, fetcher: typeof fetch = fetch): Promise<SubmitProblem | null> {
  try {
    const response = await fetcher(`${grant.origin}/api/direct/grant`, request(grant, { signal: AbortSignal.timeout(15_000) }));
    if (response.ok) return null;
    return response.status === 401 ? "disconnected" : response.status === 429 ? "rate_limited" : "failed";
  } catch {
    return "unreachable";
  }
}
// Null when the answer is no JSON (a proxy's error page): its status says enough.
async function answerOf(response: Response): Promise<JsonValue> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}
export async function submitDirect(grant: Grant, pkg: { name: string; bytes: ArrayBuffer }, meta: ReturnType<typeof submissionMeta>, fetcher: typeof fetch = fetch): Promise<SubmitResult> {
  const body = new FormData();
  body.set("meta", JSON.stringify(meta));
  body.set("package", new Blob([pkg.bytes], { type: "application/zip" }), pkg.name);
  try {
    const response = await fetcher(`${grant.origin}/api/direct/submissions`, request(grant, { method: "POST", body }));
    return submitResult(grant.origin, response.status, await answerOf(response));
  } catch {
    return { ok: false, problem: "unreachable", findings: [] };
  }
}
