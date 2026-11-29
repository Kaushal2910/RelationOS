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
    // TODO(PR-0.2): the existing app screens/components predate this flat config.
    // Keep them non-blocking here so PR 0.1 can gate new files, then promote these
    // back to "error" once PR 0.2 cleans the screens (no screen edits in this PR).
    files: ['app/**/*.{ts,tsx}', 'components/**/*.{ts,tsx}'],
    rules: {
      'react/no-unescaped-entities': 'warn',
      'react-hooks/exhaustive-deps': 'warn',
      '@typescript-eslint/no-unused-vars': 'warn',
      // React Compiler-era rules from eslint-plugin-react-hooks v7 that flag
      // pre-existing Animated/ref patterns and hooks-inside-render callbacks
      // in screens. Out of scope for PR 0.1; fix and promote in PR 0.2.
      'react-hooks/refs': 'warn',
      'react-hooks/rules-of-hooks': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
    },
  },
]);
