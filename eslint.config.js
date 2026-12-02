// コード品質の機械化（CLAUDE.md の AI 駆動開発ルールのうち lint で拾える分）。
// 運用：警告も 1 件で落とす（`npm run lint` は --max-warnings 0。CI の `npm run check` で公開を止める）。
// 規則：typescript-eslint の strictTypeChecked＋stylisticTypeChecked（型の情報を使う規則）。外す・緩めるのは下に理由を書いた物だけ。
//       妥当性の調べと作者の決定は plans/2026-12-02-check-gates-hardening.md の決定 21・22（段階 3-2）。
// 対象：本体（src）・単体テスト（*.test.ts・src/test-support）・e2e・各 config。
//       本体は tsconfig.json、テストと config は tsconfig.test.json（Node の型を足した側）で型を見る。
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      'dist/',
      'dist-verify/',
      'node_modules/',
      'contents/',
      'templates/',
      'public/',
      'coverage/',
      'test-results/',
      'playwright-report/',
      'src/vite-env.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: { project: ['./tsconfig.json'], tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      // 日本語プロジェクトなので全角スペース（U+3000）は表示テキスト・コメントで意図的に使う。
      // ソースコード本体で不意に紛れ込むのだけを検出したいので、strings/templates/comments はスキップする。
      'no-irregular-whitespace': ['error', { skipStrings: true, skipTemplates: true, skipComments: true }],
      // 数値を `${n}px` のように埋めるのは許す（String(n) に書き換えても安全は増えない。決定 22）。
      // undefined・null・オブジェクト・真偽値などを埋めるのは引き続き弾く
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      // オブジェクトの型は type にそろえる（このコードの大半が type。interface は同じ名前を 2 回書くと黙って合体する）
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      // no-unnecessary-condition と no-unnecessary-boolean-literal-compare は既定（error）のまま効かせる（段階 3-2b）。
      // この 2 つは「型が正しい」ことを前提に要らない確認を弾くので、先に型のうそを直してある：
      //   - tsconfig.json の noUncheckedIndexedAccess（arr[i] を「無いかもしれない」とする）
      //   - story-integrity は story.json を unknown で受け、形の検査 (v) を通してから StoryData として扱う
      //     （published が真偽値であることを (v) が確かめるので、`published === true` は `published` でよい）
      //   - 単体テストの jsdom に matchMedia の代用（src/test-support/match-media-stub.ts）
      // 外から来る値（JSON.parse・localStorage・DOM の属性）は unknown か string で受けて確かめる。as で型を付けて読むと、
      // この規則が「要らない確認」として検査を消させる（3-2a の自動修正が `=== true` を消しかけた。plan 2026-12-02 の決定 22）
    },
  },
  {
    files: ['src/**/*.test.ts', 'src/test-support/**/*.ts', 'e2e/**/*.ts', '*.config.ts'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { project: ['./tsconfig.test.json'], tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    // JS のファイル（e2e/_full.mjs・この設定・depcruise の設定）は型の情報を持たないので、型を使う規則を外す
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: { globals: { ...globals.node }, parserOptions: { project: false, projectService: false } },
  },
);
