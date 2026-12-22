"use client";
// The remote in a page of its own (/remote/<id>): the phone, or a window
// beside the presentation's page.
import { PresentRemote } from "./present-remote";

export function RemotePage({ id }: { id: string }) {
  return <PresentRemote id={id} onClose={() => location.assign("/")} />;
}
