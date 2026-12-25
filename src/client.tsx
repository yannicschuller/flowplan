import { StrictMode, startTransition } from "react"
import { hydrateRoot } from "react-dom/client"
import { CatchBoundary } from "@tanstack/react-router"
import { StartClient } from "@tanstack/react-start/client"
import GlobalError from "@/app/global-error"
import { hideLayerState } from "@/modules/ui/layer-entry"

// Before the router listens to the tab's history: "back" to the step of an
// open sheet must not count as a navigation of the router (upstream's
// instrumentation-client.ts). popstate calls its listeners in the order they
// were added, so this has to come first.
window.addEventListener("popstate", hideLayerState)

// Keep recovery available even if the root document or locale provider fails.
startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode>
      <CatchBoundary
        getResetKey={() => location.href}
        errorComponent={({ error, reset }) => <GlobalError error={error} reset={reset} retry={() => location.reload()} browser={navigator} />}
      >
        <StartClient />
      </CatchBoundary>
    </StrictMode>,
  )
})
