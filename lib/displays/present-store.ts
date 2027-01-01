// Who presents on which display right now (#1479): the stored rows and
// whether one still counts. A leaf module; what is shown is in present.ts.
import { all, one, run } from "../db";
import { signalDisplay } from "./events";
import { ownPresenting, presentable, PRESENTER_MS } from "./store";

export type PresentationRow = { id: string; display_id: string; page_id: string; user_id: string; session_token: string; slide: number; started_at: number; seen_at: number; by_name: string; display_name: string };

// A presentation counts while its display is open for this presenter and paired,
// the session it was started from is signed in, the presenter is an active
// member of the display's workspace (no guest) and was heard of lately.
// Whether they may still read the page is asked when a slide is read.
const RUNNING = `SELECT p.*,u.name by_name,d.name display_name FROM display_presentations p
  JOIN displays d ON d.id=p.display_id AND ${presentable("p.user_id")} AND d.token_hash IS NOT NULL
  JOIN sessions s ON s.token=p.session_token AND s.user_id=p.user_id AND s.expires>?
  JOIN users u ON u.id=p.user_id AND u.disabled=0
  JOIN members m ON m.workspace_id=d.workspace_id AND m.user_id=p.user_id
  WHERE p.seen_at>? AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=d.workspace_id AND g.user_id=p.user_id)`;
const parse = (row: PresentationRow | undefined) => (row ? { ...row, slide: Number(row.slide), started_at: Number(row.started_at), seen_at: Number(row.seen_at) } : null);

export const presentationOn = async (displayId: string, now: number) => parse(await one<PresentationRow>(`${RUNNING} AND p.display_id=?`, await ownPresenting(), now, now - PRESENTER_MS, displayId));
export const presentationById = async (id: string, now: number) => parse(await one<PresentationRow>(`${RUNNING} AND p.id=?`, await ownPresenting(), now, now - PRESENTER_MS, id));
// What a person presents right now, on any display and from any device, the
// latest first.
export const presentationsOf = async (userId: string, now: number) =>
  (await all<PresentationRow>(`${RUNNING} AND p.user_id=? ORDER BY p.started_at DESC,p.id`, await ownPresenting(), now, now - PRESENTER_MS, userId)).map((row) => parse(row)!);

// The presenter's remote listens under this name (events.ts).
export const remoteChannel = (id: string) => `present:${id}`;

// Ends what runs on a display (or only `id`): the display reads its state
// again, the presenter's remote is told and its stream closes.
export async function endPresentations(displayId: string, id?: string) {
  for (const row of await all<{ id: string }>("SELECT id FROM display_presentations WHERE display_id=?", displayId)) {
    if (id && row.id !== id) continue;
    await run("DELETE FROM display_presentations WHERE id=?", row.id);
    signalDisplay(remoteChannel(row.id), "end");
  }
  signalDisplay(displayId, "state");
}
