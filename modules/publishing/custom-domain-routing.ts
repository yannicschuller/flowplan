// Which requests a custom domain answers (proxy.ts). A verified domain shows
// exactly one publication: its pages, the publication's own read endpoints,
// the files the pages need and the build's static assets – never the app,
// the rest of the API or sign-in. Pure, so tests check it without a server.
export const CUSTOM_HOST_HEADER = "x-flowplan-custom-host";

export type HostState =
  | { status: "none" }
  // Added, not verified yet (only a DNS TXT record verifies): nothing is
  // served – least of all the verification token, which would let whoever
  // added the host prove control over it to themselves.
  | { status: "pending" }
  // Verified, but the publication ended (or has a password).
  | { status: "gone" }
  | { status: "verified"; token: string };

export type HostRoute =
  | { kind: "rewrite"; path: string }
  | { kind: "redirect"; path: string }
  | { kind: "next" }
  | { kind: "notFound" };

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
// Build output and public assets every page needs, and the pictures of a
// branding (#1127: the workspace's logo and icon on its publication).
const ASSET = /^\/(assets\/|fonts\/|icons\/|pdfjs\/|typst\/)|^\/(fonts\.css|icon\.svg|favicon\.ico)$|^\/api\/branding\/[\w-]{1,64}\/[\w-]{1,32}$/;

export function customHostRoute(state: HostState, pathname: string, method: string): HostRoute {
  if (state.status === "none") return { kind: "next" };
  const read = method === "GET" || method === "HEAD";
  if (state.status !== "verified" || !read) return { kind: "notFound" };
  const token = state.token.replace(/[^\w-]/g, "");
  if (!token) return { kind: "notFound" };
  if (ASSET.test(pathname) && !pathname.includes("..")) return { kind: "next" };
  if (pathname === "/") return { kind: "rewrite", path: `/share/${token}` };
  if (pathname === "/robots.txt") return { kind: "rewrite", path: "/api/domains/robots" };
  if (pathname === "/sitemap.xml") return { kind: "rewrite", path: "/api/domains/sitemap" };
  const page = new RegExp(`^/(${ID})$`, "i").exec(pathname);
  if (page) return { kind: "rewrite", path: `/share/${token}/${page[1]}` };
  // Old links inside the publication: to the short address.
  if (pathname === `/share/${token}`) return { kind: "redirect", path: "/" };
  const shared = new RegExp(`^/share/${token}/(${ID})$`, "i").exec(pathname);
  if (shared) return { kind: "redirect", path: `/${shared[1]}` };
  // The publication's own read endpoints (files, faces of the look, preview images, live updates, the
  // side bar's search, plugin blocks); unlocking a password is not one of them.
  const api = new RegExp(`^/api/share/${token}(/(files/${ID}|fonts/${ID}|share-image/${ID}|live|search|plugins/${ID}))?$`, "i").exec(pathname);
  if (api) return { kind: "next" };
  return { kind: "notFound" };
}

// The Content Security Policy on a custom domain: as strict as the app's,
// and the pages may not be framed anywhere.
export function customHostPolicy(policy: string) {
  return policy.replace(/frame-ancestors [^;]+/, "frame-ancestors 'none'");
}

// The proxy sends /share/<public token>/… to SSR while the browser keeps
// the publication's short address. Hydration must match that same route.
export const PUBLICATION_META = "flowplan-publication";

export function publicationToken(headers: Headers, internalPath: string | null) {
  if (!headers.has(CUSTOM_HOST_HEADER)) return;
  return /^\/share\/([\w-]+)(?:\/[^/]+)?$/.exec(internalPath ?? "")?.[1];
}

export function publicationRewrite(token: string | undefined) {
  if (!token || !/^[\w-]+$/.test(token)) return;
  const state = { status: "verified" as const, token };
  return {
    input({ url }: { url: URL }) {
      const route = customHostRoute(state, url.pathname, "GET");
      if (route.kind === "rewrite" && route.path.startsWith("/share/")) url.pathname = route.path;
      return url;
    },
    output({ url }: { url: URL }) {
      const route = customHostRoute(state, url.pathname, "GET");
      if (route.kind === "redirect") url.pathname = route.path;
      return url;
    },
  };
}
