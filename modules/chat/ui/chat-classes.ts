// Classes the chat's files share (Tailwind unit U4+; the rules of the old
// chat.css, presence.css and people-picker.css they replace are recorded in
// .claude/skills/sync-upstream/rewrites.json).
import { cn } from "@/modules/ui/cn";

// A person's status emoji beside a name; `chat-status-emoji` is a hook of tests/browser.
export const STATUS_EMOJI = cn("chat-status-emoji flex-none text-xs leading-none");
// A picture with the presence dot at its lower end (PresenceDot's className: AVATAR_DOT).
export const AVATAR_PRESENCE = cn("chat-avatar-presence relative inline-flex flex-none overflow-visible");
export const AVATAR_DOT = cn("absolute -inset-e-0.5 -bottom-0.5 shadow-presence-ring");
// A conversation's icon in the sidebar and the overview.
export const NAV_ICON = cn("inline-flex w-4.5 flex-none overflow-visible items-center justify-center text-muted-foreground");
// A channel's own emoji there.
export const NAV_EMOJI = cn("text-base leading-none");
