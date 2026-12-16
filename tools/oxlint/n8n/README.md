# n8n rules for oxlint

`integrations/n8n` (the npm package `n8n-nodes-flowplan`) used to lint with ESLint through `n8n-node lint` (`@n8n/node-cli`). These are the same rules for oxlint, so the repository runs no ESLint.

- `index.ts`: the `n8n` jsPlugin (136 rules), registered in `.oxlintrc.json`. Its overrides for `integrations/n8n/**/*.ts`, `credentials/**` and `nodes/**` switch the rules on the way `n8n-node lint` did.
- `package-lint.ts`: the rules on `package.json` and `nodes/**/*.node.json`, which oxlint does not read. Usage: `node tools/oxlint/n8n/package-lint.ts integrations/n8n`.
- Both run in the root `pnpm lint` and in the package's own `pnpm run lint` (`lint:fix` adds `--fix`).
- Tests: `pnpm test:lint`. `__tests__/fixtures` holds three broken packages (each file ends in `.txt`, so lint, tsc and the boundary check skip it). The test lints a copy with every rule, compares diagnostics and `--fix` output with the `*.expected.txt` and `*.fixed.txt` snapshots, and fails when a rule reports nothing. It also checks that `integrations/n8n` itself passes. After an intended change: `UPDATE_N8N_FIXTURES=1 pnpm test:lint`.

## Rule mapping

| `n8n-node lint` rules | Here |
| --- | --- |
| ESLint `js` recommended, typescript-eslint recommended, import-x recommended, `no-console` (73 rules) | oxlint built-ins (`eslint/`, `typescript/`, `import/`) in the `integrations/n8n/**/*.ts` override |
| `eslint-plugin-n8n-nodes-base`: 14 credential rules, 94 node rules | ported, same name under `n8n/` |
| `@n8n/eslint-plugin-community-nodes`: 28 rules on TypeScript | re-implemented, same name under `n8n/` |
| `eslint-plugin-n8n-nodes-base`: 19 `community-package-json-*` rules | `package-lint.ts`, same name |
| `@n8n/eslint-plugin-community-nodes`: 16 rules on `package.json` and `*.node.json`, and `no-hardcoded-secrets` on `package.json` | `package-lint.ts`, same name |

Not ported:

| Rule | Why |
| --- | --- |
| `node-param-type-options-max-value-present` | `n8n-node lint` switches it off |
| `no-octal` | the oxlint parser rejects legacy octal literals in TypeScript modules |
| `import-x/no-unresolved` | `tsc` reports an unresolved import |
| autofixes of `valid-peer-dependencies` and `package-name-convention` | `package-lint.ts` only reports |
| autofix of `node-param-fixed-collection-type-unsorted-items` | the original fix drops object-valued properties such as `displayOptions` |

The `n8n-node lint` offs stay off: `cred-class-field-documentation-url-miscased`, `cred-class-field-type-options-password-missing`, `node-class-description-inputs-wrong-regular-node`, `node-class-description-outputs-wrong`.

## Differences from the originals

Checked by running both on the n8n nodes-base sources, on the fixtures and on `integrations/n8n`: diagnostics, messages and fix output match except here.

- A credentials file with several classes: every class name counts as a credential (the original reads only the last).
- `credential-test-required`: a credential tested by any node of the package passes (the original keeps the last node that names it).
- `no-credential-reuse`, `valid-credential-references`: run only inside a package whose `package.json` has an `n8n` section.
- Rules on option and collection lists read their literals from the AST; the original rebuilds them from source text with `eval`.
- `indefinite` (a/an) is approximated by the first letter.

## Licences

- The `n8n-nodes-base` rules are a port of `eslint-plugin-n8n-nodes-base` (MIT, `LICENSE.n8n-nodes-base`). The casing helpers in `shared/casing.ts` follow `title-case`, `no-case`, `camel-case` and `pascal-case` (MIT, `LICENSE.change-case`).
- `@n8n/node-cli` and `@n8n/eslint-plugin-community-nodes` are under the Sustainable Use License. Their rules are re-implemented from n8n's documentation and the observed diagnostics, not from their source.
