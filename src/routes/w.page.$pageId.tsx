import { createFileRoute } from "@tanstack/react-router"
import { openWorkspaceLink } from "../workspace-link"

export const Route = createFileRoute("/w/page/$pageId")({ beforeLoad: openWorkspaceLink, preload: false })
