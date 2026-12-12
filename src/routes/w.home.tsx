import { createFileRoute } from "@tanstack/react-router"
import { openWorkspaceLink } from "../workspace-link"

export const Route = createFileRoute("/w/home")({ beforeLoad: openWorkspaceLink, preload: false })
