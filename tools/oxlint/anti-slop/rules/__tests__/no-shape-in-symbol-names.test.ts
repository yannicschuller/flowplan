import { RuleTester } from "oxlint/plugins-dev"

import { noForbiddenTermInSymbolNamesRule } from "../no-shape-in-symbol-names.ts"

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } })
const error = { messageId: "forbiddenSymbolName" }

tester.run("anti-slop/no-shape-in-symbol-names", noForbiddenTermInSymbolNamesRule, {
  valid: [
    'const label = "shape"',
    'const view = <Icon title="Shape" />',
    "const keys = schema.shape",
    "const field = schema.shape.name",
    'const qr = <svg shapeRendering="crispEdges" />',
    'import { Shapes } from "lucide-react"\nconst icon = <Shapes size={18} />\nconst same = Shapes',
  ],
  invalid: [
    { code: "const keys = schema[shape]", errors: [error] },
    { code: "const view = <Icon shapeKind={1} />", errors: [error] },
    { code: 'import { Shapes } from "@/modules/icons"', errors: [error] },
    { code: 'import { Shapes as ShapesIcon } from "lucide-react"', errors: [error, error] },
    { code: 'import { Shapes } from "lucide-react"\nconst shapes = Shapes', errors: [error] },
    { code: "class RecordView { #shape = 1; read() { return this.#shape } }", errors: [error, error] },
    { code: "const reSHAPEd = 1", errors: [error] },
    { code: "type ResponseShape = string", errors: [error] },
    { code: "class RecordView { #shape = 1 }", errors: [error] },
    { code: "const view = <ShapeIcon />", errors: [error] },
    { code: 'import { shapeKinds } from "./model"', errors: [error] },
    { code: "const data = { shape }", errors: [error] },
    { code: 'import { shape as otherShape } from "./model"', errors: [error, error] },
  ],
})
