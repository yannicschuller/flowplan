// MCP protocol revisions (#1230). Two eras on the one endpoint:
// - initialize-based ("legacy"): 2025-11-25 and earlier. A client opens with
//   `initialize`; Flowplan keeps no session, every request stands alone.
// - stateless ("modern"): 2026-07-28. No `initialize`; every request carries
//   its version and client capabilities in `params._meta`, results carry
//   `resultType`, HTTP headers mirror method and name and must match the body.
// Authentication is the same for both: the personal API token on every
// request (app/api/mcp/handler.ts), checked before any of this.

import { z } from "zod";
import { storedObject } from "@/modules/shared/stored-object";

// Versions a client can ask for in `initialize`, newest first.
export const MCP_INITIALIZE_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
// Versions served statelessly, per request.
export const MCP_STATELESS_VERSIONS = ["2026-07-28"];
// Everything Flowplan speaks (server/discover, UnsupportedProtocolVersion).
export const MCP_SUPPORTED_VERSIONS = [...MCP_STATELESS_VERSIONS, ...MCP_INITIALIZE_VERSIONS];

export const META_PROTOCOL_VERSION = "io.modelcontextprotocol/protocolVersion";
export const META_CLIENT_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
export const META_SERVER_INFO = "io.modelcontextprotocol/serverInfo";

// Error codes of 2026-07-28 (basic/index "Error Codes"); only used for that
// revision, older ones keep their codes.
export const HEADER_MISMATCH = -32020;
export const UNSUPPORTED_PROTOCOL_VERSION = -32022;

// Methods whose `Mcp-Name` header mirrors params.name or params.uri.
const NAMED = new Map<string, "name" | "uri">([
  ["tools/call", "name"],
  ["prompts/get", "name"],
  ["resources/read", "uri"],
]);

// Caching hints of 2026-07-28 (server/utilities/caching). Lists that depend
// on the token (its scope, the person's favourites, the instructions with
// their name) are private; the prompt and template lists are the same for
// everyone.
export const CACHE_HINTS = new Map<string, { ttlMs: number; cacheScope: "public" | "private" }>([
  ["server/discover", { ttlMs: 3_600_000, cacheScope: "private" }],
  ["tools/list", { ttlMs: 300_000, cacheScope: "private" }],
  ["prompts/list", { ttlMs: 3_600_000, cacheScope: "public" }],
  ["resources/templates/list", { ttlMs: 3_600_000, cacheScope: "public" }],
  ["resources/list", { ttlMs: 60_000, cacheScope: "private" }],
  ["resources/read", { ttlMs: 0, cacheScope: "private" }],
]);

// The request's params as far as the protocol reads them.
type Params = { name?: unknown; uri?: unknown; _meta?: unknown };
const metaText = z.string();

// The version a request asks to be served statelessly with: the one in its
// `_meta`, else a stateless version in the MCP-Protocol-Version header (then
// the `_meta` is missing and the request is refused). `initialize` always
// opens the initialize-based era. null: served as before.
export function statelessVersion(method: string, params: Params, headers?: Headers): string | null {
  if (method === "initialize") return null;
  const asked = storedObject.safeParse(params._meta).data?.[META_PROTOCOL_VERSION];
  if (asked !== undefined) {
    const version = String(asked);
    // An initialize-based version in `_meta` is served as that revision.
    return MCP_INITIALIZE_VERSIONS.includes(version) ? null : version;
  }
  const header = headers?.get("mcp-protocol-version");
  return header && MCP_STATELESS_VERSIONS.includes(header) ? header : null;
}

// Header values may be Base64 in the sentinel form `=?base64?…?=`.
function decodeHeader(value: string) {
  const m = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/.exec(value);
  return m ? Buffer.from(m[1], "base64").toString("utf8") : value;
}
// RFC 9110 field values: visible ASCII, space, tab.
const VALID_HEADER = /^[\t\x20-\x7e]*$/;

export type ProtocolError = { code: number; message: string; data?: unknown; status: number };

// Checks a stateless request before it runs: a supported version, the
// required `_meta` fields and, on HTTP, the mirrored headers.
export function checkStatelessRequest(version: string, method: string, params: Params, headers?: Headers): ProtocolError | null {
  if (!MCP_STATELESS_VERSIONS.includes(version))
    return {
      status: 400,
      code: UNSUPPORTED_PROTOCOL_VERSION,
      message: "Unsupported protocol version",
      data: { supported: MCP_SUPPORTED_VERSIONS, requested: version },
    };
  const meta = storedObject.safeParse(params._meta).data;
  if (!meta || !metaText.safeParse(meta[META_PROTOCOL_VERSION]).success || !storedObject.safeParse(meta[META_CLIENT_CAPABILITIES]).success)
    return { status: 400, code: -32602, message: `Invalid params: _meta must carry ${META_PROTOCOL_VERSION} and ${META_CLIENT_CAPABILITIES}.` };
  if (!headers) return null;
  const mismatch = (message: string): ProtocolError => ({ status: 400, code: HEADER_MISMATCH, message: `Header mismatch: ${message}` });
  const protocol = headers.get("mcp-protocol-version");
  if (protocol === null) return mismatch("MCP-Protocol-Version header is missing");
  if (protocol !== version) return mismatch("MCP-Protocol-Version header does not match the body");
  const sentMethod = headers.get("mcp-method");
  if (sentMethod === null) return mismatch("Mcp-Method header is missing");
  if (sentMethod !== method) return mismatch("Mcp-Method header does not match the body");
  const field = NAMED.get(method);
  if (field) {
    const sentName = headers.get("mcp-name");
    if (sentName === null) return mismatch("Mcp-Name header is missing");
    if (!VALID_HEADER.test(sentName)) return mismatch("Mcp-Name header contains invalid characters");
    if (decodeHeader(sentName) !== String(params[field] ?? "")) return mismatch(`Mcp-Name header does not match params.${field}`);
  }
  return null;
}

// The 2025-06-18 and 2025-11-25 transports: an invalid or unsupported
// MCP-Protocol-Version header is refused with 400 (not on `initialize`,
// where the version is negotiated in the body), with the error 2026-07-28
// defines for it so that a newer client can pick a version.
export function unsupportedHeader(method: string, headers?: Headers): ProtocolError | null {
  const header = headers?.get("mcp-protocol-version");
  if (!header || method === "initialize" || MCP_SUPPORTED_VERSIONS.includes(header)) return null;
  return {
    status: 400,
    code: UNSUPPORTED_PROTOCOL_VERSION,
    message: "Unsupported protocol version",
    data: { supported: MCP_SUPPORTED_VERSIONS, requested: header.slice(0, 64) },
  };
}
