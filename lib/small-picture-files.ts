// Where the small versions of uploaded pictures lie (lib/small-pictures.ts):
// <data>/tmp/small-pictures/<first two letters>/<content key>-<edge>.webp,
// shared by the processes of a host. Backups, mirrors and moves copy the
// database and the uploads, never <data>/tmp; what is missing is drawn
// again. Apart from the drawing, so the clean-up of deleted files
// (lib/db.ts) needs no more than this.
import { unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { SMALL_EDGES, type SmallEdge } from "./small-picture-address";

export const smallPicturesDir = () => resolve(/*turbopackIgnore: true*/ process.env.FLOWPLAN_DATA_DIR || "./data", "tmp", "small-pictures");
export const smallPicturePath = (key: string, edge: SmallEdge) => resolve(smallPicturesDir(), key.slice(0, 2), `${key}-${edge}.webp`);
// The content key of a name in the folder, or null (a part of a write).
export const smallPictureKey = (name: string) => /^([A-Za-z0-9_-]{1,100})-\d+\.webp$/.exec(name)?.[1] ?? null;

// The content is deleted: what was made from it goes with it.
export function dropSmallPictures(key: string) {
  for (const edge of SMALL_EDGES)
    try {
      unlinkSync(smallPicturePath(key, edge));
    } catch {
      /* there was none */
    }
}
