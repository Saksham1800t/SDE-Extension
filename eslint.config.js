import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

const browserGlobalsBanned = ['document', 'window', 'chrome', 'navigator', 'location', 'localStorage', 'sessionStorage', 'fetch', 'self', 'globalThis'];

// RULES.md rule 4: only PayloadReviewModal may create a ReviewedPayload.
const mintPattern = {
  group: ['**/reviewed-payload'],
  importNames: ['mintReviewedPayload'],
  message: 'Only PayloadReviewModal may mint a ReviewedPayload (RULES.md rule 4).',
};

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'playwright-report', 'test-results'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: { '@typescript-eslint/no-explicit-any': 'error', 'no-eval': 'error', 'no-implied-eval': 'error', 'no-new-func': 'error' },
  },
  { files: ['src/**/*.{ts,tsx}'], ...reactHooks.configs.flat.recommended },
  { files: ['src/**/*.{ts,tsx}'], rules: { 'no-restricted-imports': ['error', { patterns: [mintPattern] }] } },
  {
    // RULES.md rule 3: analyzers are pure (no Chrome APIs, no DOM).
    files: ['src/analyzers/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...browserGlobalsBanned.map((name) => ({ name, message: 'Analyzers must be pure: no DOM or Chrome APIs.' }))],
      'no-restricted-imports': ['error', { patterns: [
        mintPattern,
        { group: ['**/content/**', '**/background/**', '**/devtools/**'], message: 'Analyzers may not import runtime code.' },
        { group: ['react', 'react-dom', 'react-dom/*'], message: 'Analyzers may not import UI code.' },
      ] }],
    },
  },
  {
    // The one place allowed to mint a ReviewedPayload: the screen where a person reviews the exact bytes.
    files: ['src/devtools/panel/components/PayloadReviewModal.tsx'],
    rules: { 'no-restricted-imports': 'off' },
  },
);
