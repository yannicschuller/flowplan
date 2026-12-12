import { createFileRoute } from "@tanstack/react-router"
import { openWorkspaceLink } from "../workspace-link"

export const Route = createFileRoute("/w/settings/$")({ beforeLoad: openWorkspaceLink, preload: false })
