// Flowlet bundles (#1318, modules/flowlets/flowlets.ts): a ZIP with flowplan-plugin.json
// ("manifestVersion": 2) and the files its frame loads. Read in memory and
// trusting nothing: yauzl refuses absolute and "../" names, and every name
// is checked again against BUNDLE_PATH (no "..", no hidden or odd names,
// at most eight folders deep); only known file types; limits for the ZIP,
// the number of files, each file and everything unpacked (zip bombs end
// at the budget). Nothing is ever written to disk by name – files are kept
// by the version's hash and served from memory (modules/flowlets/flowlets.ts).
import { readZip } from "@/modules/instance/read-zip";
import { HttpError } from "@/modules/platform/http-error";
import { MANIFEST_FILE } from "@/modules/shared/plugin-protocol";
import { flowletManifestSchema, type FlowletManifest } from "@/modules/shared/flowlet-manifest";
import { BUNDLE_LIMITS, bundleHash, checkBundle } from "./flowlet-rules";

// The rules themselves, shared with the CLI.
export * from "./flowlet-rules";

export type Bundle = { manifest: FlowletManifest; files: Map<string, Buffer>; hash: string; size: number };

export function parseFlowletManifest(json: Parameters<typeof flowletManifestSchema.safeParse>[0]): FlowletManifest {
  const parsed = flowletManifestSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new HttpError(400, `Das Manifest ist ungültig: ${[...(issue?.path || [])].join(".") || "manifest"}`);
  }
  return parsed.data;
}

export async function readBundle(zip: Buffer): Promise<Bundle> {
  if (zip.length > BUNDLE_LIMITS.zipBytes) throw new HttpError(413, "Das Flowlet-Paket darf höchstens 5 MB groß sein.");
  const raw = await readZip(zip, { foreign: true, maxEntries: BUNDLE_LIMITS.files, budget: { left: BUNDLE_LIMITS.unpackedBytes } }).catch((e) => {
    if (e instanceof HttpError && e.status === 413) throw new HttpError(413, "Das entpackte Flowlet-Paket ist größer als 10 MB.");
    throw e;
  });
  // One folder around everything (as "Compress" makes it): taken away.
  const names = [...raw.keys()];
  const top = names.length && names.every((n) => n.includes("/")) ? names[0].split("/")[0] + "/" : "";
  const prefix = top && names.every((n) => n.startsWith(top)) && !raw.has(MANIFEST_FILE) ? top : "";
  const files = new Map<string, Buffer>();
  for (const [name, bytes] of raw) {
    const path = name.slice(prefix.length);
    if (files.has(path)) throw new HttpError(400, "ZIP enthält unbekannte, doppelte oder verschlüsselte Einträge.");
    files.set(path, bytes);
  }
  return checkedBundle(files);
}

// The files of a bundle, checked: names, types, sizes and the manifest with
// its entry pages. The one check for every source – a ZIP above, the editor
// (modules/flowlets/flowlet-drafts.ts) and the AI (modules/ai/flowlet-builder.ts) – with the
// rules the CLI applies too (modules/flowlets/flowlet-rules.ts): the first problem is the
// answer.
export function checkedBundle(files: Map<string, Buffer>): Bundle {
  const { problems, manifest, size } = checkBundle(files);
  if (problems.length || !manifest) throw new HttpError(problems[0]?.status ?? 400, problems[0]?.message ?? "Ungültiges Manifest.");
  return { manifest, files: new Map(files), hash: bundleHash(files), size };
}
