import { createFileRoute } from "@tanstack/react-router"
import { ShareScreen } from "@/modules/displays/ui/share-screen"
import { shareScreenPage } from "../share-screen"

export const Route = createFileRoute("/share-screen/")({ ...shareScreenPage, component: () => <ShareScreen initial="" /> })
