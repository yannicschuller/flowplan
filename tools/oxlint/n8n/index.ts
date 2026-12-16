import { eslintCompatPlugin } from "@oxlint/plugins"

import { communityCredentialRules } from "./rules/community-credentials.ts"
import { communityNodeRules } from "./rules/community-nodes.ts"
import { communityRuntimeRules } from "./rules/community-runtime.ts"
import { credentialClassRules } from "./rules/credential-class.ts"
import { nodeClassDescriptionRules } from "./rules/node-class-description.ts"
import { nodeExecuteBlockRules } from "./rules/node-execute-block.ts"
import { nodeFileRules } from "./rules/node-files.ts"
import { nodeParamDefaultRules } from "./rules/node-param-default.ts"
import { nodeParamDescriptionRules } from "./rules/node-param-description.ts"
import { nodeParamDisplayNameRules } from "./rules/node-param-display-name.ts"
import { nodeParamMiscRules } from "./rules/node-param-misc.ts"
import { nodeParamOptionRules } from "./rules/node-param-options.ts"

const n8nPlugin = eslintCompatPlugin({
  meta: { name: "n8n" },
  rules: {
    ...credentialClassRules,
    ...nodeClassDescriptionRules,
    ...nodeExecuteBlockRules,
    ...nodeFileRules,
    ...nodeParamDefaultRules,
    ...nodeParamDescriptionRules,
    ...nodeParamDisplayNameRules,
    ...nodeParamMiscRules,
    ...nodeParamOptionRules,
    ...communityCredentialRules,
    ...communityNodeRules,
    ...communityRuntimeRules,
  },
})

export default n8nPlugin
