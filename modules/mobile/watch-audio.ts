// The Apple Watch's voice notes on disk (#1471, docs/specs/watch.md): where
// they wait for their capture, their removal with an account, and the daily
// sweep. A leaf module on purpose: account deletion, account merge and the
// admin sweep import it dynamically, and importing modules/mobile/watch-actions.ts there
// pulled the whole command API (modules/api/api.ts) into each of those chunks.
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { all, one, run } from "@/modules/platform/db";

export const watchAudioDir = () => resolve(/* turbopackIgnore: true */ process.env.FLOWPLAN_DATA_DIR || "./data", "watch-audio");
export const watchAudioPath = (audioId: string) => resolve(watchAudioDir(), audioId);

// The files of a person's waiting voice notes (account deletion and merge
// remove the rows; the files go with them).
export async function removeWatchAudioOf(userId: string) {
  for (const a of await all<{ id: string }>("SELECT id FROM watch_audio WHERE user_id=?", userId)) rmSync(watchAudioPath(a.id), { force: true });
}

// Watches of the person, for the stale cleanup of the action log.
export async function sweepWatch(now = Date.now()) {
  await run("DELETE FROM watch_action_log WHERE created_at<=?", now - 7 * 86_400_000);
  const old = await all<{ id: string }>("SELECT id FROM watch_audio WHERE created_at<=?", now - 86_400_000);
  for (const a of old) {
    rmSync(watchAudioPath(a.id), { force: true });
    await run("DELETE FROM watch_audio WHERE id=?", a.id);
  }
  // Files without a row (a failed insert, an account removed meanwhile),
  // once they are older than a day.
  const dir = watchAudioDir();
  let orphans = 0;
  if (existsSync(dir))
    for (const name of readdirSync(dir)) {
      const path = watchAudioPath(name);
      try {
        if (statSync(path).mtimeMs > now - 86_400_000 || (await one("SELECT 1 FROM watch_audio WHERE id=?", name))) continue;
      } catch {
        continue;
      }
      rmSync(path, { force: true });
      orphans++;
    }
  return old.length + orphans;
}
