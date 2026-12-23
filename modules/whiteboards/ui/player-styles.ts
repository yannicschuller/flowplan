// The prototype player over the whole window. Upstream's `.wb-player` names
// this and the video's frame, so each inherited the other's rules: the video
// covered its dialog's title and close button.
export const PLAYER_FRAME =
  "position-fixed inset-0 z-1000 flex w-full flex-col overflow-hidden bg-black text-wb-player-ink [outline:none] " +
  "pt-[var(--safe-top,0rem)] pr-[var(--safe-right,0rem)] pb-[var(--safe-bottom,0rem)] pl-[var(--safe-left,0rem)]";
// The video of a table cell, inside its dialog.
export const VIDEO_FRAME = "aspect-video w-full overflow-hidden rounded-md bg-black";
