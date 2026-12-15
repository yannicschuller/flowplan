import { StrictMode, startTransition } from "react"
import { hydrateRoot } from "react-dom/client"
import { CatchBoundary } from "@tanstack/react-router"
import { StartClient } from "@tanstack/react-start/client"
import GlobalError from "@/app/global-error"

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
