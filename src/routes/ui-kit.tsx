import { createFileRoute } from "@tanstack/react-router"
import { createServerOnlyFn } from "@tanstack/react-start"
import { uiKitData } from "../server/auth-pages"
import { UiKitGallery } from "@/modules/ui/ui/ui-kit/gallery"

const readPage = createServerOnlyFn(uiKitData)
export const Route = createFileRoute("/ui-kit")({
  loader: () => readPage(),
  staleTime: Infinity,
  preload: false,
  component: UiKitGallery,
})
