// Whether an AI provider's address is on this server or in its own network:
// localhost, a private address or a name without a public domain (compose
// service names). One rule for what the server says (lib/ai/resolve.ts, which
// reads IP addresses with lib/safe-fetch.ts) and for the provider form in the
// browser. Pure; tests/ai-local-provider.test.ts holds both together.
export const localName = (host: string) =>
  host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan") || !host.includes(".");

export function localProviderUrl(url: string) {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host.startsWith("[")) return /^\[(::1?\]|f[cd]|fe[89ab])/.test(host);
  // URL writes every IPv4 address with four decimal parts.
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (!v4) return localName(host);
  const [a, b] = [Number(v4[1]), Number(v4[2])];
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
