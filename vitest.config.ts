import { defineConfig } from 'vitest/config'

// ユニットテスト用設定（本番ビルドの vite.config.ts とは分離）。
// 対象は localStorage / DOM に依存するロジック層のため environment は jsdom。
// テストは Vite（Oxc）でトランスパイルされるのみで型チェックはしない（型は tsc / IFコメントが担保）。
// カバレッジは UI/エントリ層（main/nav/menu/map/title/index/glossary-page/opening/tutorial/transition/loader/bg）を除外し
// ロジック層のみを可視化する。閾値ゲートは baseline 測定後に判断（初回は可視化のみ・非ブロッキング）。
// reader は fan-out とオートセーブの間引きを reader.test.ts が検査するので除外しない。
// renderer は字下げ判定（shouldIndent / buildNodes）というロジックを持ち renderer.test.ts が検査するので除外しない。
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
    // jsdom に無い window.matchMedia の代用を全テストに置く（本体は matchMedia がある前提で書く。中身は代用のファイルの冒頭）
    setupFiles: ['src/test-support/match-media-stub.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        'src/test-support/**',   // テスト専用の代用（<dialog> の showModal など）
        'src/vite-env.d.ts',
        'src/types.ts',
        'src/main.ts',
        'src/nav.ts',
        'src/menu.ts',
        'src/map.ts',   // 純関数を持たない DOM 専用（characters.ts が除外されていないのは resolveCharacters を持つから）
        'src/glossary-page.ts',   // 用語集ページのエントリ（DOM だけ。glossary.ts は parseGlossary などの純関数を持つので除外しない）
        'src/title.ts',
        'src/index.ts',
        'src/opening.ts',
        'src/tutorial.ts',
        'src/transition.ts',
        'src/loader.ts',
        'src/bg.ts',
        'src/bg-stub.ts',   // 制作用のスタブ背景＝機械テストを置かない（本番機能だけが対象）
      ],
    },
  },
})
