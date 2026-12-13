// Recognising an Anytype space export by the names in its ZIP (#1063);
// client-safe, so the import assistant (modules/import-export/import-wizard.ts) and the
// importer (modules/import-export/importers/anytype.ts) share it. "Any-Block" writes one
// snapshot per object into objects/, types/, relations/, relationsOptions/,
// templates/ and filesObjects/ (anytype-heart core/block/export/export.go):
// `<id>.pb.json` in its JSON form, `<id>.pb` in its protobuf form. Older
// versions (before anytype-heart 0.36, October 2024) wrote the snapshots
// without folders, `<id>.pb.json` and `index.pb.json` at the top (#1088);
// `.pb.json` is Anytype's own, so a snapshot is any such entry outside
// files/ (where a person's own attachment could be called so). The newer
// AnyBlock 2.0 bundle has an index.json beside `<id>.anyblock.json` files.
const SNAPSHOT_DIRS = "objects|types|relations|relationsOptions|templates|filesObjects";
export const ANYTYPE_JSON_SNAPSHOT = /^(?!(?:.*\/)?files\/)(?:.*\/)?[^/]+\.pb\.json$/;
export const ANYTYPE_PB_SNAPSHOT = new RegExp(`(^|/)(${SNAPSHOT_DIRS})/[^/]+\\.pb$`);
export const ANYBLOCK_V2 = /\.anyblock\.json$/i;
export const isAnytypeNames = (names: readonly string[]) =>
  names.some((n) => ANYTYPE_JSON_SNAPSHOT.test(n) || ANYTYPE_PB_SNAPSHOT.test(n)) ||
  (names.some((n) => ANYBLOCK_V2.test(n)) && names.some((n) => /(^|\/)index\.json$/.test(n)));
