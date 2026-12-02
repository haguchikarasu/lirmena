// 汎用コード品質の機械化（CLAUDE.md の AI 駆動開発ルールのうち TS lint で拾える分）。
// 運用：警告も 1 件で落とす（`npm run lint` は --max-warnings 0。CI の `npm run check` で公開を止める。2026-12-03〜。
//       それまでは continue-on-error で公開を止めなかった。plan 2026-12-02 の 2-4）。
// 対象：src/*.ts（テストと生成物は除外）。tsconfig の exclude と合わせるため *.test.ts は lint 対象外。
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      'dist/',
      'node_modules/',
      'contents/',
      'templates/',
      'public/',
      'src/**/*.test.ts',
      'src/vite-env.d.ts',
      'vite.config.ts',
      'vitest.config.ts',
      'eslint.config.js',
      '.dependency-cruiser.cjs',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-empty': ['warn', { allowEmptyCatch: true }],
      // 日本語プロジェクトなので全角スペース（U+3000）は表示テキスト・コメントで意図的に使う。
      // ソースコード本体で不意に紛れ込むのだけを検出したいので、strings/templates/comments はスキップする。
      'no-irregular-whitespace': ['error', { skipStrings: true, skipTemplates: true, skipComments: true }],
    },
  },
);
