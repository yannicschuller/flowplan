import type { Context, ESTree } from "@oxlint/plugins"

import type { Description } from "../shared/ast.ts"
import { description, hasStringValue, isNodeParameter, isOption, isReturnValue, loadOptionsMethod, paramType, stringProperty } from "../shared/ast.ts"
import {
  dynamicMultiOptions,
  dynamicOptions,
  ignoreSslIssuesDescription,
  limitParameter,
  lineBreakHtmlTag,
  miscasedId,
  miscasedJson,
  miscasedUrl,
  returnAllDescription,
  simplifyParameter,
  upsertDescription,
  validHtmlTag,
  weakDescriptions,
} from "../shared/constants.ts"
import { insertAfter, objectRule, removeField, replaceValue } from "../shared/rule.ts"
import { isMultiline } from "../shared/source.ts"

const byExtension = "Applicable by extension to `description` in option in options-type and multi-options-type node parameter."

type DescriptionCheck = (found: Description, node: ESTree.ObjectExpression, context: Context) => void

function isParamOrOption(node: ESTree.ObjectExpression) {
  return isNodeParameter(node) || isOption(node)
}

function isWeak(value: string) {
  return weakDescriptions.some((weak) => value.toLowerCase().includes(weak.toLowerCase()))
}

function descriptionRule(text: string, messages: Record<string, string>, scope: (node: ESTree.ObjectExpression) => boolean, check: DescriptionCheck, fixable = true) {
  return objectRule({ description: text, messages, fixable }, (node, context) => {
    if (!scope(node)) return
    const found = description(node)
    if (found) check(found, node, context)
  })
}

function missingDescriptionRule(
  text: string,
  messageId: string,
  expected: string,
  applies: (node: ESTree.ObjectExpression) => boolean,
  reportOn: "parameter" | "type",
) {
  return objectRule({ description: text, messages: { [messageId]: `Add description: '${expected}' [autofixable]` } }, (node, context) => {
    if (!isNodeParameter(node) || !applies(node) || description(node)) return
    const type = stringProperty(node, "type")
    if (!type) return
    insertAfter(context, messageId, reportOn === "type" ? type.node : node, type.node, `description: '${expected}',`)
  })
}

function wrongDescriptionRule(text: string, messageId: string, expected: string, applies: (node: ESTree.ObjectExpression) => boolean) {
  return descriptionRule(
    text,
    { [messageId]: `Replace with '${expected}' [autofixable]` },
    (node) => isNodeParameter(node) && applies(node),
    (found, _node, context) => {
      if (found.value !== expected) replaceValue(context, messageId, found, "description", expected)
    },
  )
}

function hasLoadOptionsMethod(node: ESTree.ObjectExpression) {
  return loadOptionsMethod(node) !== null
}

function standardDynamicRule(text: string, expected: string, applies: (node: ESTree.ObjectExpression) => boolean) {
  return descriptionRule(
    text,
    { useStandardDescription: `Use '${expected}' [autofixable]` },
    (node) => isNodeParameter(node) && applies(node) && hasLoadOptionsMethod(node),
    (found, _node, context) => {
      if (found.value.endsWith(expected) || found.value.endsWith(`${expected}.`)) return
      const sentences = found.value.split(". ").map((sentence) => (sentence.endsWith(".") ? sentence.slice(0, -1) : sentence))
      const fixed = sentences.length === 1 && sentences[0] === "" ? expected : `${[...sentences, expected].join(". ")}.`
      replaceValue(context, "useStandardDescription", found, "description", fixed)
    },
  )
}

function withoutTrivia(value: string) {
  return value.replace(/^The\s/g, "").replace(/\.$/, "")
}

export const nodeParamDescriptionRules = {
  "node-param-description-boolean-without-whether": descriptionRule(
    "`description` in a boolean node parameter must start with `Whether`.",
    { useWhether: "Start with 'Whether' [non-autofixable]" },
    (node) => isNodeParameter(node) && paramType.isBoolean(node) && !paramType.isSimplify(node),
    (found, _node, context) => {
      if (!found.value.startsWith("Whether")) context.report({ messageId: "useWhether", node: found.node })
    },
    false,
  ),

  "node-param-description-comma-separated-hyphen": descriptionRule(
    `The string \`comma-separated\` in \`description\` must be hyphenated. ${byExtension}`,
    { hyphenate: "Hyphenate [autofixable]" },
    isParamOrOption,
    (found, _node, context) => {
      if (!found.value.toLowerCase().includes("omma separated")) return
      replaceValue(context, "hyphenate", found, "description", found.value.replace(/omma separated/g, "omma-separated"), isMultiline(found.node))
    },
  ),

  "node-param-description-empty-string": descriptionRule(
    `\`description\` in node parameter or in option in options-type and multi-options-type param must be filled out or removed. ${byExtension}`,
    { fillOutOrRemoveDescription: "Fill out or remove description [autofixable]" },
    (node) => isParamOrOption(node) && !hasLoadOptionsMethod(node),
    (found, _node, context) => {
      if (found.value === "") removeField(context, "fillOutOrRemoveDescription", found.node)
    },
  ),

  "node-param-description-excess-final-period": descriptionRule(
    `\`description\` in node parameter must end without a final period if a single-sentence description. ${byExtension}`,
    { excessFinalPeriod: "Remove final period [autofixable]" },
    isParamOrOption,
    (found, _node, context) => {
      if (/\s{2,}/.test(found.value) || isWeak(found.value)) return
      const egLess = found.value.replace("e.g.", "")
      if (egLess.split(". ").length === 1 && egLess.endsWith(".")) {
        replaceValue(context, "excessFinalPeriod", found, "description", found.value.slice(0, -1))
      }
    },
  ),

  "node-param-description-excess-inner-whitespace": descriptionRule(
    `\`description\` in node parameter must not contain excess inner whitespace. ${byExtension}`,
    { removeInnerWhitespace: "Remove excess inner whitespace [autofixable]" },
    isParamOrOption,
    (found, _node, context) => {
      if (isMultiline(found.node) && found.value.includes("<")) return
      if (/\s{2,}/.test(found.value)) replaceValue(context, "removeInnerWhitespace", found, "description", found.value.replace(/\s{2,}/g, " "))
    },
  ),

  "node-param-description-identical-to-display-name": descriptionRule(
    "`description` in node parameter must not be identical to `displayName`.",
    { removeDescription: "Remove omittable description [autofixable]" },
    isNodeParameter,
    (found, node, context) => {
      const displayName = stringProperty(node, "displayName")
      if (displayName && withoutTrivia(found.value).toLowerCase() === displayName.value.toLowerCase()) {
        removeField(context, "removeDescription", found.node)
      }
    },
  ),

  "node-param-description-line-break-html-tag": descriptionRule(
    `\`description\` in node parameter must not contain an HTML line break. ${byExtension}`,
    { removeTag: "Remove line break [autofixable]" },
    (node) => isParamOrOption(node) && !isReturnValue(node),
    (found, _node, context) => {
      if (found.value.includes("PRIVATE KEY") || found.value.includes("<br><br>") || !lineBreakHtmlTag.test(found.value)) return
      const clean = found.value.replace(new RegExp(lineBreakHtmlTag, "g"), "").replace(/\s{2,}/, " ")
      replaceValue(context, "removeTag", found, "description", clean)
    },
  ),

  "node-param-description-lowercase-first-char": descriptionRule(
    `First char in \`description\` in node parameter must be uppercase. ${byExtension}`,
    { uppercaseFirstChar: "Change first char to uppercase [autofixable]" },
    (node) => isParamOrOption(node) && !isReturnValue(node),
    (found, _node, context) => {
      const first = found.value.charAt(0)
      if (/[a-z]/.test(first)) replaceValue(context, "uppercaseFirstChar", found, "description", first.toUpperCase() + found.value.slice(1))
    },
  ),

  "node-param-description-miscased-id": descriptionRule(
    `\`ID\` in \`description\` in node parameter must be fully uppercased. ${byExtension}`,
    { uppercaseId: "Use 'ID' [autofixable]" },
    isParamOrOption,
    (found, _node, context) => {
      if (!miscasedId.test(found.value)) return
      replaceValue(context, "uppercaseId", found, "description", found.value.replace(/\bid\b/i, "ID").replace(/\bids\b/i, "IDs"))
    },
  ),

  "node-param-description-miscased-json": descriptionRule(
    `\`JSON\` in \`description\` in node parameter must be fully uppercased. ${byExtension}`,
    { uppercaseJson: "Use 'JSON' [autofixable]" },
    isParamOrOption,
    (found, _node, context) => {
      if (miscasedJson.test(found.value)) replaceValue(context, "uppercaseJson", found, "description", found.value.replace(/\bjson\b/gi, "JSON"))
    },
  ),

  "node-param-description-miscased-url": descriptionRule(
    `\`URL\` in \`description\` in node parameter must be fully uppercased. ${byExtension}`,
    { uppercaseUrl: "Use 'URL' [autofixable]" },
    isParamOrOption,
    (found, _node, context) => {
      if (!miscasedUrl.test(found.value)) return
      replaceValue(context, "uppercaseUrl", found, "description", found.value.replace(/\burl\b/gi, "URL").replace(/\burls\b/gi, "URLs"))
    },
  ),

  "node-param-description-missing-final-period": descriptionRule(
    `\`description\` in node parameter must end with a final period if a multiple-sentence description, unless ending with \`</code>\`. ${byExtension}`,
    { missingFinalPeriod: "Add final period [autofixable]" },
    isParamOrOption,
    (found, _node, context) => {
      if (found.value !== found.value.trim() || /\s{2,}/.test(found.value)) return
      const egLess = found.value.replace("e.g.", "")
      const allowed = egLess.endsWith("---") || egLess.endsWith("</code>")
      if (egLess.split(". ").length === 2 && !egLess.endsWith(".") && !allowed) {
        replaceValue(context, "missingFinalPeriod", found, "description", `${found.value}.`)
      }
    },
  ),

  "node-param-description-missing-for-ignore-ssl-issues": missingDescriptionRule(
    "`description` for Ignore SSL node parameter must be present.",
    "addIgnoreSslIssuesDescription",
    ignoreSslIssuesDescription,
    paramType.isIgnoreSslIssues,
    "parameter",
  ),

  "node-param-description-missing-for-return-all": missingDescriptionRule(
    "`description` for Return All node parameter must be present.",
    "addReturnAllDescription",
    returnAllDescription,
    paramType.isReturnAll,
    "parameter",
  ),

  "node-param-description-missing-for-simplify": missingDescriptionRule(
    "`description` for Simplify node parameter must be present.",
    "addSimplifyDescription",
    simplifyParameter.description,
    paramType.isSimplify,
    "parameter",
  ),

  "node-param-description-missing-from-dynamic-multi-options": missingDescriptionRule(
    "`description` in dynamic-multi-options-type node parameter must be present.",
    "addStandardDescription",
    dynamicMultiOptions.description,
    (node) => paramType.isMultiOptions(node) && hasLoadOptionsMethod(node),
    "type",
  ),

  "node-param-description-missing-from-dynamic-options": missingDescriptionRule(
    "`description` in dynamic-options-type node parameter must be present.",
    "addStandardDescription",
    dynamicOptions.description,
    (node) => paramType.isOptions(node) && hasLoadOptionsMethod(node),
    "type",
  ),

  "node-param-description-missing-from-limit": missingDescriptionRule(
    "`description` in Limit node parameter must be present.",
    "addDescription",
    limitParameter.description,
    paramType.isLimit,
    "parameter",
  ),

  "node-param-description-unencoded-angle-brackets": descriptionRule(
    `\`description\` in node parameter must encode angle brackets for them to render. ${byExtension}`,
    { encodeAngleBrackets: "Encode angle brackets with '&lt;' and '&gt;' [autofixable]" },
    isParamOrOption,
    (found, _node, context) => {
      if (!/(<.*>)/.test(found.value) || found.value.includes("PRIVATE KEY") || validHtmlTag.test(found.value)) return
      const encoded = found.value.replace(/</g, "&lt;").replace(/>/g, "&gt;")
      replaceValue(context, "encodeAngleBrackets", found, "description", encoded, isMultiline(found.node))
    },
  ),

  "node-param-description-unneeded-backticks": descriptionRule(
    `\`description\` in node parameter must not use unneeded backticks. ${byExtension}`,
    { useSingleQuotes: "Use quotes instead [autofixable]" },
    isParamOrOption,
    (found, _node, context) => {
      if (!isMultiline(found.node) && found.unneededBackticks) replaceValue(context, "useSingleQuotes", found, "description", found.value)
    },
  ),

  "node-param-description-untrimmed": descriptionRule(
    `\`description\` in node parameter must be trimmed. ${byExtension}`,
    { trimWhitespace: "Trim whitespace [autofixable]" },
    isParamOrOption,
    (found, _node, context) => {
      const trimmed = found.value.trim()
      if (found.value !== trimmed) replaceValue(context, "trimWhitespace", found, "description", trimmed, isMultiline(found.node))
    },
  ),

  "node-param-description-url-missing-protocol": descriptionRule(
    `\`description\` in node parameter must include protocol e.g. \`https://\` when containing a URL. ${byExtension}`,
    { addProtocol: "Prepend 'https://' [autofixable]" },
    isParamOrOption,
    (found, _node, context) => {
      if (!/<a href=/.test(found.value) || /href=["']https:\/\//.test(found.value)) return
      replaceValue(context, "addProtocol", found, "description", found.value.replace(/href=(['"])/g, "href=$1https://"))
    },
  ),

  "node-param-description-weak": descriptionRule(
    `\`description\` in node parameter must be either useful or omitted. ${byExtension}`,
    { removeWeakDescription: "Remove omittable description [autofixable]" },
    isParamOrOption,
    (found, _node, context) => {
      if (isWeak(found.value)) removeField(context, "removeWeakDescription", found.node)
    },
  ),

  "node-param-description-wrong-for-dynamic-multi-options": standardDynamicRule(
    `\`description\` in dynamic-multi-options-type node parameter must be \`${dynamicMultiOptions.description}\``,
    dynamicMultiOptions.description,
    paramType.isMultiOptions,
  ),

  "node-param-description-wrong-for-dynamic-options": standardDynamicRule(
    `\`description\` in dynamic-options-type node parameter must be \`${dynamicOptions.description}\``,
    dynamicOptions.description,
    paramType.isOptions,
  ),

  "node-param-description-wrong-for-ignore-ssl-issues": wrongDescriptionRule(
    `\`description\` for Ignore SSL node parameter must be \`${ignoreSslIssuesDescription}\``,
    "useIgnoreSslDescription",
    ignoreSslIssuesDescription,
    paramType.isIgnoreSslIssues,
  ),

  "node-param-description-wrong-for-limit": wrongDescriptionRule(
    `\`description\` for Limit node parameter must be \`${limitParameter.description}\``,
    "useLimit",
    limitParameter.description,
    paramType.isLimit,
  ),

  "node-param-description-wrong-for-return-all": wrongDescriptionRule(
    `\`description\` for Return All node parameter must be \`${returnAllDescription}\``,
    "useReturnAll",
    returnAllDescription,
    paramType.isReturnAll,
  ),

  "node-param-description-wrong-for-simplify": wrongDescriptionRule(
    `\`description\` for Simplify node parameter must be \`${simplifyParameter.description}\``,
    "useSimplify",
    simplifyParameter.description,
    paramType.isSimplify,
  ),

  "node-param-description-wrong-for-upsert": descriptionRule(
    `\`description\` for Upsert node parameter must be \`${upsertDescription}\`. The resource name e.g. \`'contact'\` is also allowed instead of \`'record'\`.`,
    { useUpsertDescription: `Replace with '${upsertDescription}'.  [autofixable]` },
    (node) => isOption(node) && hasStringValue(node, "upsert"),
    (found, _node, context) => {
      const [start = "", end = ""] = upsertDescription.split("record")
      if (found.value === upsertDescription || (found.value.startsWith(start) && found.value.endsWith(end))) return
      replaceValue(context, "useUpsertDescription", found, "description", upsertDescription)
    },
  ),
}
