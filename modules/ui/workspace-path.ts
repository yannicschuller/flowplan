import { pageLocationHash, parsePageLocation } from "./page-location"

// New links are readable before all clients and rollback builds can emit them.
// Use the same parser for a deep link, a cached offline shell and a legacy link.
export function workspaceFragment(pathname: string, search: string): string | null {
  const page = /^\/w\/page\/([^/]+)$/.exec(pathname)
  if (page) {
    const params = new URLSearchParams(search)
    params.append("page", page[1])
    const target = parsePageLocation(params.toString())
    return target && pageLocationHash(target)
  }
  if (search) return null
  const fragment = pathname.slice(3)
  return workspaceSection(pathname) ? "#" + fragment : null
}

// Keep the same allowlist in public/sw.js for navigation before hydration.
// Setup codes, workspace switches and search text stay in fragments.
function workspaceSection(pathname: string) {
  if (
    /^\/w\/(?:home|inbox|tasks|graph|trash|media|tags|study|library|calendars|chat|meetings|search|new|capture|(?:admin|settings)(?:\/[a-z0-9-]{1,64}){0,3})$/.test(
      pathname,
    )
  )
    return true
  if (!pathname.startsWith("/w/")) return false
  const [section, ...ids] = pathname.slice(3).split("/")
  const depth = section === "library" ? 3 : section === "chat" ? 2 : /^(?:tags|collection|space|meetings?)$/.test(section) ? 1 : 0
  return ids.length > 0 && ids.length <= depth && ids.every((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id))
}
