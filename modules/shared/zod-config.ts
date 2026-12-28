// Zod tries out `new Function` to compile its checks. The page's policy has
// no 'unsafe-eval' (proxy.ts), so it never works, but Firefox reports the
// attempt on every page: off, through the object all copies of Zod share
// (its config()). A script of the document, because it has to run before the
// first schema is built.
export const ZOD_CONFIG_SCRIPT = "(globalThis.__zod_globalConfig??={}).jitless=true"
