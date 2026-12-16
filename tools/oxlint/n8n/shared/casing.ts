const smallWords = /\b(?:an?d?|a[st]|because|but|by|en|for|i[fn]|neither|nor|o[fnr]|only|over|per|so|some|tha[tn]|the|to|up|upon|vs?\.?|versus|via|when|with|without|yet)\b/i
const titleTokens = /[^\s:–—-]+|./g
const whitespace = /\s/
const manualCase = /.(?=[A-Z]|\..)/
const alphanumeric = /[A-Za-z0-9À-ÿ]/

export function titleCase(input: string) {
  let result = ""
  for (const match of input.matchAll(titleTokens)) {
    const token = match[0]
    const index = match.index
    const isSmall = smallWords.test(token) && index !== 0 && index + token.length !== input.length
    const isUrl = input.charAt(index + token.length) === ":" && !whitespace.test(input.charAt(index + token.length + 1))
    result += !manualCase.test(token) && !isSmall && !isUrl ? token.replace(alphanumeric, (char) => char.toUpperCase()) : token
  }
  return result
}

const splitPatterns = [/([a-z0-9])([A-Z])/g, /([A-Z])([A-Z][a-z])/g]
const stripPattern = /[^A-Z0-9]+/gi

function words(input: string) {
  const split = splitPatterns.reduce((text, pattern) => text.replace(pattern, "$1\0$2"), input).replace(stripPattern, "\0")
  let start = 0
  let end = split.length
  while (split.charAt(start) === "\0") start++
  while (split.charAt(end - 1) === "\0") end--
  return split.slice(start, end).split("\0")
}

export function sentenceCase(input: string) {
  return words(input)
    .map((word, index) => {
      const lower = word.toLowerCase()
      return index === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower
    })
    .join(" ")
}

function pascalWord(word: string, index: number) {
  const first = word.charAt(0)
  const rest = word.slice(1).toLowerCase()
  if (index > 0 && first >= "0" && first <= "9") return `_${first}${rest}`
  return first.toUpperCase() + rest
}

export function pascalCase(input: string) {
  return words(input).map(pascalWord).join("")
}

export function camelCase(input: string) {
  return words(input)
    .map((word, index) => (index === 0 ? word.toLowerCase() : pascalWord(word, index)))
    .join("")
}
