// @ts-check
import antfu from '@antfu/eslint-config'

export default antfu(
  {
    type: 'lib',
    typescript: true,
    formatters: false,
    stylistic: {
      indent: 2,
      quotes: 'single',
      semi: false,
    },
    ignores: [
      '**/dist',
      '**/node_modules',
      '**/.turbo',
      'pnpm-lock.yaml',
      '.internal/**',
      '**/skills/**/*.md',
      '**/*.tsbuildinfo',
      '**/src-tauri/gen/**',
      '**/src-tauri/target/**',
      '**/src-tauri/binaries/**',
      '**/src-tauri/resources/**',
      '**/packages/server/bundle/**',
    ],
  },
  {
    // Zod idiom: `const X = z.object(...)` + `type X = z.infer<typeof X>`
    // shares a name. TS allows it (separate value/type namespaces); the lint
    // rule is too aggressive for schema-heavy code.
    rules: {
      'ts/no-redeclare': 'off',
    },
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx', '**/*.spec.ts', '**/*.spec.tsx'],
    rules: {
      // Test descriptions often start with a class / type name (e.g. "Citation
      // is a discriminated union") which the lowercase-title rule rejects.
      'test/prefer-lowercase-title': 'off',
    },
  },
  // Core's layers, as packages/core/README.md states them, so an import against the direction fails lint rather than review.
  {
    files: ['packages/core/src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['**/application/**', '**/infrastructure/**'], message: 'domain depends on nothing but schema. Define a port in domain and implement it outside.' },
          { group: ['@braidhq/*', '!@braidhq/schema'], message: 'domain depends on nothing but schema.' },
          // A bare builtin such as 'fs' is rewritten to 'node:fs' by unicorn/prefer-node-protocol, so this catches it too.
          { group: ['node:*'], message: 'domain is pure, with no I/O. Reach the outside through a port.' },
        ],
      }],
    },
  },
  {
    files: ['packages/core/src/application/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{ group: ['**/infrastructure/**', '@braidhq/core/in-memory'], message: 'application depends on domain ports. The composition root picks the adapter.' }],
      }],
    },
  },
  {
    files: ['packages/core/src/index.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{ group: ['**/infrastructure/in-memory/**'], message: 'In-memory adapters are exported from @braidhq/core/in-memory, so the main entry stays ports and services.' }],
      }],
    },
  },
  {
    // React components / view helpers — explicit return types are noise.
    files: ['packages/studio/**/*.{ts,tsx}'],
    rules: {
      'ts/explicit-function-return-type': 'off',
    },
  },
)
