const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: [
      'node_modules/**',
      '.expo/**',
      'dist/**',
      'web-build/**',
      'android/**',
      'ios/**',
      'supabase/.temp/**',
    ],
  },
  {
    // Deno Edge Functions: `npm:` / `jsr:` specifiers and the `Deno` global are
    // resolved by the Deno runtime, which node resolution cannot follow.
    files: ['supabase/functions/**/*.ts'],
    rules: {
      'import/no-unresolved': 'off',
    },
  },
  {
    // Node tooling: root config files and the Windows-friendly dev scripts.
    files: ['*.config.js', 'scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        __dirname: 'readonly',
        module: 'readonly',
        require: 'readonly',
      },
    },
    rules: {
      'no-console': 'off',
    },
  },
  {
    // tools/venue-loader is a standalone package (its own package.json and lockfile),
    // so pg, sharp and @aws-sdk/client-s3 are not part of the root npm install and
    // cannot be resolved from here.
    files: ['tools/**/*.mjs'],
    rules: {
      'import/no-unresolved': ['error', { ignore: ['^pg$', '^sharp$', '^@aws-sdk/'] }],
    },
  },
]);
