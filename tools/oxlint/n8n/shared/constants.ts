export const minItemsToAlphabetize = 5

export const weakDescriptions = ["Resource to consume", "Resource to operate on", "Operation to perform", "Action to perform", "Method of authentication"]

export const svgIconSources = ["https://vecta.io/symbols", "https://github.com/gilbarbara/logos"]

const expressionsDocsUrl = "https://docs.n8n.io/code/expressions/"

export const dynamicMultiOptions = {
  displayNameSuffix: "Names or IDs",
  description: `Choose from the list, or specify IDs using an <a href="${expressionsDocsUrl}">expression</a>`,
}

export const dynamicOptions = {
  displayNameSuffix: "Name or ID",
  description: `Choose from the list, or specify an ID using an <a href="${expressionsDocsUrl}">expression</a>`,
}

export const nodeClassDescriptionSubtitle = '={{ $parameter["operation"] + ": " + $parameter["resource"] }}'

export const limitParameter = { defaultValue: 50, description: "Max number of results to return" }

export const upsertDescription = "Create a new record, or update the current one if it already exists (upsert)"

export const updateFieldsDisplayName = "Update Fields"

export const simplifyParameter = {
  displayName: "Simplify",
  description: "Whether to return a simplified version of the response instead of the raw data",
}

export const returnAllDescription = "Whether to return all results or only up to a given limit"

export const ignoreSslIssuesDescription = "Whether to connect even if SSL certificate validation is not possible"

export const emailPlaceholder = "name@email.com"

export const nodeSensitiveParamNames = ["secret", "password", "token", "apiKey"]

export const falsePositiveNodeSensitiveParamNames = ["maxTokens", "password_needs_reset"]

export const miscasedId = /\b(i|I)d(s?)\b/
export const miscasedUrl = /\b(u|U)rl(s?)\b/
export const miscasedJson = /\b(j|J)son\b/
export const validHtmlTag = /<\/?(h\d|p|b|em|i|a|ol|ul|li|code|br)>/
export const lineBreakHtmlTag = /<\/? ?br ?\/?>/

export const resourceDescriptionSuffix = "Description.ts"

export const nodeErrorTypes = ["ApplicationError", "NodeOperationError", "NodeApiError", "TriggerCloseError", "UserError", "OperationalError", "UnexpectedError"]

export const credentialsExemptedFromApiSuffix = [
  "Amqp", "Aws", "CrateDb", "Crypto", "FileMaker", "Ftp", "GitPassword", "GmailOAuth2Api", "GoogleAnalyticsOAuth2Api", "HttpBasicAuth",
  "HttpDigestAuth", "HttpHeaderAuth", "HttpQueryAuth", "HubspotAppToken", "Imap", "Kafka", "MicrosoftSql", "MongoDb", "Mqtt", "MySql",
  "NocoDb", "Postgres", "QuestDb", "RabbitMQ", "Redis", "S3", "Sftp", "Smtp", "Snowflake", "SshPassword", "SshPrivateKey", "TimescaleDb",
]

export const nodesExemptedFromCredentialApiSuffix = [
  "Amqp", "Aws", "CrateDb", "EmailReadImap", "EmailSend", "FileMaker", "Ftp", "Git", "Google", "GraphQL", "HttpRequest", "Hubspot",
  "Kafka", "MQTT", "Microsoft", "MongoDb", "MySql", "NocoDB", "Pipedrive", "Postgres", "QuestDb", "RabbitMQ", "Redis", "S3",
  "Snowflake", "Ssh", "TimescaleDb", "Wait", "Webhook",
]

export const communityPackage = {
  officialTag: "n8n-community-node-package",
  license: "MIT",
}
