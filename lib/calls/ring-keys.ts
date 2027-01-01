// The keys for an incoming call: callAccept and callDecline of the keymap
// (lib/keymap.ts). They do something only while a call rings. The card that
// shows it (components/calls/call-host.tsx) says here how it is answered,
// for as long as it is there; whoever hears one of the keys asks here: the
// card itself, the workspace's handler (key sequences, keys without a
// modifier) and the apps' key commands.
import type { ShortcutAction } from "../keymap";

type RingAction = "callAccept" | "callDecline";
type Answer = (accept: boolean) => void;
let ringing: Answer | null = null;

const isRingAction = (action: ShortcutAction): action is RingAction => action === "callAccept" || action === "callDecline";

// The card rings from now on, until the returned function is called.
export function holdRing(answer: Answer) {
  ringing = answer;
  return () => {
    if (ringing === answer) ringing = null;
  };
}
// One of the two keys while nothing rings: it stays what it is elsewhere.
export const idleRingAction = (action: ShortcutAction) => isRingAction(action) && !ringing;
// Answers the call that rings; false when the action is another one or
// nothing rings.
export function answerRing(action: ShortcutAction): boolean {
  if (!ringing || !isRingAction(action)) return false;
  ringing(action === "callAccept");
  return true;
}
