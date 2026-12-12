import tailwind from "@tailwindcss/postcss"
import legacyLayer from "flowplan-legacy-layer"

// Apply the same cascade order in Vite development and production builds.
export default { plugins: [tailwind(), legacyLayer()] }
