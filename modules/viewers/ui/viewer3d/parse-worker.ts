// Reads a 3D file in a Web Worker so the page stays responsive (#384): STL
// and OBJ with three.js's loaders, STEP and IGES with OpenCascade
// (occt-import-js, WebAssembly, LGPL-2.1), which triangulates the exact
// surfaces in millimetres. The WebAssembly file (about 7 MB) is fetched
// from Flowplan's own origin (app/occt) only when the first STEP or IGES
// file is opened. glTF/GLB and 3MF are read on the page (their loaders need
// the DOM for textures and XML); see load.ts.
import type { Occt } from "occt-import-js";
import type { BufferGeometry, Mesh, Object3D } from "three";
import { errorText } from "@/modules/platform/error-message";
import { transferables, type MeshData, type ParseJob, type ParseResult } from "./mesh-data";
import { answer } from "@/modules/viewers/model-load";

let occt: Promise<Occt> | null = null;
function cadReader(wasmUrl: string) {
  occt ??= import("occt-import-js")
    .then((module) => {
      const create = module.default ?? module;
      return create({ locateFile: (name: string) => (name.endsWith(".wasm") ? wasmUrl : name) });
    })
    .catch((error) => {
      occt = null;
      throw Object.assign(new Error(errorText(error)), { reader: true });
    });
  return occt;
}

function meshData(geometry: BufferGeometry, name: string): MeshData {
  const position = geometry.getAttribute("position").array;
  const normal = geometry.getAttribute("normal")?.array;
  const color = geometry.getAttribute("color")?.array;
  if (!(position instanceof Float32Array) || (normal && !(normal instanceof Float32Array)) || (color && !(color instanceof Float32Array))) {
    throw new Error("Expected floating-point mesh attributes.");
  }
  return { name, position, normal, color };
}

function isMesh(child: Object3D): child is Mesh {
  return "isMesh" in child && !!child.isMesh;
}

async function parse(job: ParseJob): Promise<MeshData[]> {
  if (job.format === "stl") {
    const { STLLoader } = await import("three/examples/jsm/loaders/STLLoader.js");
    const geometry = new STLLoader().parse(job.buffer);
    return [meshData(geometry, "")];
  }
  if (job.format === "obj") {
    const { OBJLoader } = await import("three/examples/jsm/loaders/OBJLoader.js");
    const group = new OBJLoader().parse(new TextDecoder().decode(job.buffer));
    const meshes: MeshData[] = [];
    group.traverse((child) => {
      if (isMesh(child)) meshes.push(meshData(child.geometry, child.name || ""));
    });
    return meshes;
  }
  if (job.format === "step" || job.format === "iges") {
    const reader = await cadReader(job.wasmUrl);
    const result = reader.ReadFile(job.format, new Uint8Array(job.buffer), {
      linearUnit: "millimeter",
      linearDeflectionType: "bounding_box_ratio",
      linearDeflection: 0.001,
      angularDeflection: 0.5,
    });
    if (!result.success) throw new Error("The CAD file could not be read.");
    return result.meshes.map((mesh) => ({
      name: mesh.name || "",
      position: Float32Array.from(mesh.attributes.position.array),
      normal: mesh.attributes.normal ? Float32Array.from(mesh.attributes.normal.array) : undefined,
      index: mesh.index ? Uint32Array.from(mesh.index.array) : undefined,
      rgb: mesh.color,
    }));
  }
  throw new Error(`Not read in the worker: ${job.format}`);
}

self.addEventListener("message", (event: MessageEvent<ParseJob>) => {
  parse(event.data).then(
    (meshes) => {
      const filled = meshes.filter((mesh) => mesh.position.length >= 9);
      if (!filled.length) answer<ParseResult>({ ok: false, error: "empty", message: "No surfaces." });
      else answer<ParseResult>({ ok: true, meshes: filled }, transferables(filled));
    },
    (error) => answer<ParseResult>({ ok: false, error: error instanceof Error && "reader" in error && error.reader ? "reader" : "parse", message: errorText(error) }),
  );
});
