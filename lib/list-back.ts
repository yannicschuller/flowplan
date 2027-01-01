// Back on phones from an open mail and an open meeting: the top bar's one arrow
// leads to the list they are opened from (components/list-back.ts), also when
// a link opened them. Pure, for tests/list-back.test.ts.
import type { Step } from "./history-nav";
import { mailHash, parseMailHash } from "./mail-app/route";

// The kind of place: an open mail or meeting ("item") or the list of them.
function placeOf(hash: string): { screen: "mail" | "meetings"; item: boolean; list: string } | null {
  if (hash === "meetings") return { screen: "meetings", item: false, list: hash };
  if (hash.startsWith("meeting/")) return { screen: "meetings", item: true, list: "meetings" };
  const mail = parseMailHash(hash);
  return mail ? { screen: "mail", item: !!mail.uid, list: mailHash({ account: mail.account, folder: mail.folder }) } : null;
}

// Where back leads from `current` (without "#"), null where the arrow goes
// through the history as everywhere else. `back`: the steps before, the
// nearest first. Past the other mails read since, to the list one came from
// (a hit of the search in another folder too); without one, the list takes
// the place of what is open, so the arrow there does not lead back to it.
export function listBackTarget(current: string | null, back: readonly Step[]): { hash: string; step: Step | null } | null {
  const here = current ? placeOf(current) : null;
  if (!here?.item) return null;
  const before = back.find((step) => !(placeOf(step.hash)?.screen === here.screen && placeOf(step.hash)?.item));
  return before && placeOf(before.hash)?.screen === here.screen ? { hash: before.hash, step: before } : { hash: here.list, step: null };
}
