import { test } from "node:test"
import assert from "node:assert/strict"
import postcss from "postcss"
import config from "../postcss.config.mjs"

test("Vite PostCSS wraps an old sheet into @layer legacy after Tailwind", async () => {
  const names = postcss(config.plugins).plugins.map((plugin) => ("postcssPlugin" in plugin ? plugin.postcssPlugin : undefined))
  assert.ok(names.includes("tailwindcss"))
  assert.equal(names.at(-1), "flowplan-legacy-layer")
  const out = await postcss(config.plugins).process(".a { color: red }", { from: "/x/modules/home/ui/home.css" })
  assert.match(out.css, /@layer legacy \{/)
})
