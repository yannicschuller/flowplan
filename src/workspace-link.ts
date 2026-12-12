import { notFound, redirect, type ParsedLocation } from "@tanstack/react-router"
import { workspaceFragment } from "@/modules/ui/workspace-path"

// Replace rather than push, so Back never lands on a forwarding entry.
// Only validated identifiers travel through the URL. No private page data
// is loaded before the workspace has checked the session.
export function openWorkspaceLink({ location }: { location: ParsedLocation }) {
  const hash = workspaceFragment(location.pathname, location.searchStr)
  if (!hash) throw notFound()
  throw redirect({ href: "/" + hash, replace: true, statusCode: 307 })
}
