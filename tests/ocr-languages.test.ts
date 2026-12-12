import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ocr-languages-"));
process.env.FLOWPLAN_OCR_LANGS = "fra,eng";
const { ocrImage, ocrLanguages, stopOcr } = await import("../modules/files/ocr");
after(() => stopOcr());

test("FLOWPLAN_OCR_LANGS chooses the bundled languages", () => {
  // Without an argument: the setting of this test run.
  assert.deepEqual(ocrLanguages(), ["fra", "eng"]);
  assert.deepEqual(ocrLanguages(""), ["deu", "eng"]);
  assert.deepEqual(ocrLanguages("fra,eng"), ["fra", "eng"]);
  // Tesseract's own notation and spaces work too; order is kept.
  assert.deepEqual(ocrLanguages("fra+deu"), ["fra", "deu"]);
  assert.deepEqual(ocrLanguages(" FRA , deu ,fra "), ["fra", "deu"]);
  // Unknown codes are dropped: they would name files outside the bundle.
  assert.deepEqual(ocrLanguages("fra,../../etc,ita"), ["fra"]);
  assert.deepEqual(ocrLanguages("xyz"), ["deu", "eng"]);
  // Simplified Chinese is opt-in, in any position.
  assert.deepEqual(ocrLanguages("chi_sim,eng"), ["chi_sim", "eng"]);
  assert.deepEqual(ocrLanguages("deu+CHI_SIM"), ["deu", "chi_sim"]);
  assert.deepEqual(ocrLanguages("chi_sim"), ["chi_sim"]);
  // Only the bundled Simplified Chinese: Traditional has no data here.
  assert.deepEqual(ocrLanguages("chi_tra,chi"), ["deu", "eng"]);
});

test("French scans are recognised with their accents", async () => {
  // With the default German and English data this line comes out as
  // "Echéance rögl&e a Genéve".
  const text = await ocrImage(readFileSync("tests/fixtures/scan-fr.png"));
  assert.match(text, /Facture/);
  assert.match(text, /4711/);
  assert.match(text, /Échéance/);
  assert.match(text, /réglée/);
  assert.match(text, /Genève/);
});

// #1054: tesseract.js's own Node.js worker loads a core with the legacy
// engine whatever the OEM; Flowplan's worker script (modules/platform/workers/
// tesseract-worker.mjs) loads the LSTM core, the only one the standalone
// build ships (next.config.ts).
test("Tesseract's worker loads the LSTM core the build ships", async () => {
  const script = "../modules/platform/workers/tesseract-worker.mjs";
  const { coreName } = (await import(script)) as { coreName: (lstmOnly: boolean) => Promise<string> };
  const lstm: string = await coreName(true);
  assert.match(lstm, /^tesseract\.js-core\/tesseract-core(-relaxedsimd|-simd)?-lstm$/);
  assert.doesNotMatch(await coreName(false), /-lstm$/);
  const config = readFileSync(join(process.cwd(), "scripts/package-start.mjs"), "utf8");
  const shipped = lstm.replace(/^tesseract\.js-core\//, "");
  assert.ok(["","-simd","-relaxedsimd"].some(cpu=>config.replace("{,-simd,-relaxedsimd}",cpu).includes(`node_modules/tesseract.js-core/${shipped}.{js,wasm}`)), `${shipped} is in the build`);
  // Both places that start a Tesseract worker use it.
  for (const file of ["modules/files/ocr.ts", "modules/platform/workers/file-text-child.mjs"])
    assert.match(readFileSync(join(process.cwd(), file), "utf8"), /"(\.\/)?tesseract-worker\.mjs"/, file);
});
