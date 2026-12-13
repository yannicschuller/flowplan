// occt-import-js ships no types. Only the API used by the worker is declared.
declare module "occt-import-js" {
  type OcctMesh = {
    name?: string;
    color?: [number, number, number];
    attributes: { position: { array: ArrayLike<number> }; normal?: { array: ArrayLike<number> } };
    index?: { array: ArrayLike<number> };
  };
  type Triangulation = {
    linearUnit?: "millimeter" | "centimeter" | "meter" | "inch" | "foot";
    linearDeflectionType?: "bounding_box_ratio" | "absolute_value";
    linearDeflection?: number;
    angularDeflection?: number;
  };
  export type Occt = {
    ReadFile(format: string, content: Uint8Array, params: Triangulation | null): { success: false } | { success: true; meshes: OcctMesh[] };
  };
  const create: (options?: { locateFile?: (name: string, prefix: string) => string }) => Promise<Occt>;
  export default create;
}
