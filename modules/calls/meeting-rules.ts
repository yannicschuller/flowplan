// What the server and the meetings' interface (modules/scheduling/ui) share of
// scheduled meetings (#953), pure: the limits of a meeting, its default
// reminder, the votes of a poll, the longest guest name and its address in
// the app (#meetings, #meeting/<id>, also written #meetings/<id>).
export const MEETING_LIMITS = { members: 100, emails: 50, slots: 20, title: 200, agenda: 5000 } as const;
export const MIN_DURATION_MIN = 5;
export const MAX_DURATION_MIN = 24 * 60;
// Minutes before; 0: no reminder.
export const DEFAULT_REMIND = 10;
export const VOTES = ["yes", "maybe", "no"] as const;
export type Vote = (typeof VOTES)[number];
export const GUEST_NAME_MAX = 60;

const MEETING_HASH = /^#?meetings?(?:\/([0-9a-f-]{36}))?$/i;
export const parseMeetingHash = (hash: string) => {
  const m = MEETING_HASH.exec(hash);
  return m ? { id: m[1] ?? null } : null;
};
export const meetingHash = (id?: string | null) => (id ? `#meeting/${id}` : "#meetings");
// "#meeting/<id>?join=1" (the desktop app 1.5.0's notifications and its
// meeting links): the meeting, and its call joined as with "Beitreten".
// The id in lower case, or null.
const MEETING_JOIN_HASH = /^#?meetings?\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\?join=1$/i;
export const parseMeetingJoinHash = (hash: string) => MEETING_JOIN_HASH.exec(hash)?.[1]?.toLowerCase() ?? null;
