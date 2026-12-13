// TXT lookups for verifying custom domains (modules/publishing/custom-domains.ts), behind a
// small wrapper so tests can answer without a network.
import { z } from "zod";
import { resolveTxt } from "node:dns/promises";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { e2eBuild } from "@/modules/platform/e2e-build";

type TxtResolver = (name: string) => Promise<string[][]>;
const system: TxtResolver = (name) => resolveTxt(name);
let current: TxtResolver = system;

export function setTxtResolver(next: TxtResolver | null) {
  current = next || system;
}

// The browser specs' server (scripts/e2e-server.mjs) never asks real DNS:
// the answers come from <data dir>.dns.json ({ name: [[chunk, …], …] }),
// which a spec writes (domain-wizard.spec.ts). `e2eBuild` is the constant
// false in every other build, so this is not even code there.
function e2eAnswers(name: string): string[][] | null {
  if (!e2eBuild || process.env.FLOWPLAN_E2E_DEMO !== "1" || !process.env.FLOWPLAN_DATA_DIR) return null;
  const file = resolve(/* turbopackIgnore: true */ `${process.env.FLOWPLAN_DATA_DIR}.dns.json`);
  try {
    if (!existsSync(file)) return [];
    const answers: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!z.util.isObject(answers)) return [];
    return z.array(z.array(z.string())).parse(answers[name] ?? []);
  } catch {
    return [];
  }
}

// The TXT records of a name, each joined from its chunks; none when the name
// does not exist.
export async function txtRecords(name: string): Promise<string[]> {
  const e2e = e2eAnswers(name);
  if (e2e) return e2e.map((chunks) => chunks.join(""));
  try {
    return (await current(name)).map((chunks) => chunks.join(""));
  } catch (error) {
    const code = z.util.isObject(error) ? error.code : undefined;
    if (code === "ENOTFOUND" || code === "ENODATA" || code === "NXDOMAIN") return [];
    throw error;
  }
}
