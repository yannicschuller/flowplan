// Registers the host screens and their slots with modules/ui/host-slots.ts
// when this file loads (docs/architecture/modules.md, "Hosts and slots").
// Feature files that show a host inside themselves call loadHost(), and the
// hosts take what they need from the shell with slot(), so neither imports
// the other's layer. modules/app-shell/ui/workspace-app.tsx imports this file;
// every entry point that can show a host goes through it.
//
// The hosts stay lazy: only `() => import(…)` here, never a static import of
// a host, so each keeps its own async chunk.
import { lazy } from "react";
import { registerHosts, registerSlots } from "@/modules/ui/host-slots";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { useSoftKeyboard } from "@/modules/app-shell/ui/mobile-tab-bar";
import { undoFor } from "@/modules/app-shell/undo";
import type { Transfer } from "@/modules/folders/folder-client";

// The docked side panel (#392) loads with its first record.
const SidePanel = lazy(() => import("@/modules/settings-kit/ui/side-panel"));
// The chat of a conversation's call (modules/chat/ui/call-conversation-chat.tsx),
// which the call panel shows (modules/calls/ui/call-panel.tsx) without importing the chat.
const ConversationCallChat = lazy(() => import("@/modules/chat/ui/call-conversation-chat").then((m) => ({ default: m.ConversationCallChat })));
// "Send to a display" of the call panel (modules/calls/ui/call-panel.tsx): the displays are built on the calls.
const SendDisplay = lazy(() => loadView(() => import("@/modules/displays/ui/send-display")));
// The upload queue's question for names a folder already has
// (modules/files/ui/file-page-uploads.tsx, #1659).
const SameNamesDialog = lazy(() => loadView(() => import("@/modules/file-versions/ui/file-versions-dialog").then((m) => ({ default: m.SameNamesDialog }))));
// A booked meeting's question about the calendar, and handing it over
// (modules/scheduling/ui/meeting-view.tsx): the booking pages are built on the meetings.
const CalendarChanged = lazy(() => loadView(() => import("@/modules/appointments/ui/meeting-booking").then((m) => ({ default: m.CalendarChanged }))));
const HostChange = lazy(() => loadView(() => import("@/modules/appointments/ui/meeting-booking").then((m) => ({ default: m.HostChange }))));
// My tasks uses the chat's picker only when assigning a task or record.
const PeoplePicker = lazy(() => loadView(() => import("@/modules/chat/ui/people-picker").then((m) => ({ default: m.PeoplePicker }))));

// "Collect files" of a folder (modules/folders/ui/folder-view.tsx, #1661): the links are built on the folders.
const CollectDialog = lazy(() => loadView(() => import("@/modules/collect/ui/collect-dialog").then((m) => ({ default: m.CollectDialog }))));

// Files into or out of an encrypted folder (modules/folders/ui/folder-target-dialog.tsx,
// #1662): the encrypted folders are built on the folders.
const transferFiles = async (transfer: Transfer) => (await import("@/modules/encrypted-folders/ui/encrypted-files")).transferFiles(transfer);

declare module "@/modules/ui/host-slots" {
  interface Hosts {
    editor: typeof import("@/modules/screens/ui/editor");
    databaseView: typeof import("@/modules/screens/ui/database-view");
  }
  interface Slots {
    SidePanel: typeof SidePanel;
    // The editor's: whether the on-screen keyboard is open (the hook itself).
    useSoftKeyboard: typeof useSoftKeyboard;
    // The inbox sorter's: what takes an applied command back (the shell's undo).
    undoFor: typeof undoFor;
    // The call panel's: the chat of a call in a channel or direct conversation.
    ConversationCallChat: typeof ConversationCallChat;
    // The call panel's: the dialog that sends the call to a room or a display.
    SendDisplay: typeof SendDisplay;
    PeoplePicker: typeof PeoplePicker;
    // The upload queue's: a new version, both, or none of files with a name that is there.
    SameNamesDialog: typeof SameNamesDialog;
    // The meeting screen's: what happens to a booking whose calendar event changed.
    CalendarChanged: typeof CalendarChanged;
    // The meeting screen's: a team's booking goes to another member.
    HostChange: typeof HostChange;
    // The folder view's: the links that collect files into it.
    CollectDialog: typeof CollectDialog;
    // The target dialog's: decrypts and encrypts files on this device.
    transferFiles: typeof transferFiles;
  }
}

registerHosts({
  editor: () => import("@/modules/screens/ui/editor"),
  databaseView: () => import("@/modules/screens/ui/database-view"),
});

registerSlots({ SidePanel, useSoftKeyboard, undoFor, ConversationCallChat, SendDisplay, PeoplePicker, SameNamesDialog, CalendarChanged, HostChange, CollectDialog, transferFiles });
