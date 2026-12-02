/*
 * test-support/match-media-stub.ts
 * 責務: 単体テスト（jsdom）用の window.matchMedia の代用。jsdom は matchMedia を持たない。
 *       対応環境のブラウザは全部 matchMedia を持つので、本体は「無いとき」の分岐を持たない
 *       （以前は本体が `window.matchMedia?.(…)` で jsdom のために守っていた。plan 2026-12-02 の決定 22・段階 3-2b）。
 * export: なし（読み込んだ時点で window に置く）
 * 依存: なし。vitest.config.ts の setupFiles から全テストの前に読み込む。本体のコードからは import しない（テスト専用）。
 *
 * 代用が返すもの：どの問い合わせにも matches: false（＝PC・動きを減らさない・広い画面ではない）。change は起きない。
 *   問い合わせの結果を変えて試したいテストは、自分で window.matchMedia を上書きする（例：ui/sheet.test.ts）。
 * window が無い環境（@vitest-environment node の core のテスト）では何もしない。
 */

// matchMedia の代用 1 回分。EventTarget を土台にするので addEventListener などは本物の動き（何も届かない）
function _stubMatchMedia(query: string): MediaQueryList {
    return Object.assign(new EventTarget(), {
        matches: false,
        media: query,
        onchange: null,
        addListener: () => { /* 非推奨の API。代用では change が起きないので何もしない */ },
        removeListener: () => { /* 同上 */ },
    });
}

// jsdom の window は matchMedia を持たないが、型（lib.dom）の上では必ずある。ここでは「無いかもしれない」として読む
const host = globalThis as { window?: Partial<Pick<Window, 'matchMedia'>> };
if (host.window && host.window.matchMedia === undefined) host.window.matchMedia = _stubMatchMedia;
