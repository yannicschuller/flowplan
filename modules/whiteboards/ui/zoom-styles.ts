// The same zoom buttons render in the phone actions menu, where its own
// button styles apply. Only the reset width follows them into that menu.
export const ZOOM_DOCK =
  "wb-zoom absolute left-[calc(0.75rem+var(--wb-inset-left,0rem))] bottom-[calc(0.75rem+var(--wb-inset-bottom,0rem))] z-3 " +
  "flex items-center gap-0.5 p-1 rounded-md border border-border bg-background bg-position-[initial] shadow-raised text-sm " +
  "max-w-[calc(100%-1.5rem-var(--wb-inset-left,0rem)-var(--wb-inset-right,0rem))] overflow-x-auto overflow-y-hidden overscroll-x-contain scrollbar-none *:flex-none " +
  "[:where(&)>button]:p-1.75 [&>button]:rounded-control [&>button]:text-foreground " +
  "[&>.wb-actions-toggle[aria-expanded=true]]:bg-blue-light [&>.wb-actions-toggle[aria-expanded=true]]:bg-position-[initial] [&>.wb-actions-toggle[aria-expanded=true]]:text-primary";
export const ZOOM_RESET = "min-w-13";
export const ZOOM_SEPARATOR = "wb-sep";
export const ZOOM_PRESENT = "inline-flex items-center gap-1.5 px-2.5 text-md whitespace-nowrap [.wb-layout-menu_&>span]:hidden";
export const ZOOM_STATUS = "wb-status pr-2 pl-1 whitespace-nowrap";
