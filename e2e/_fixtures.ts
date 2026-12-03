/*
 * e2e 共通 fixture。plan Phase 3 の骨格スモークでは初回訪問扱いのチュートリアルポップアップが
 * ほぼ全ページでオーバーレイし、メニュー・末尾ボタンのクリックを阻害する。初回導線そのものを
 * テストするわけではないので、addInitScript で `lirmena.tutorialSeen=1` を先付けて回避する。
 * 初回の読み方ダイアログ（firstrun.ts）も同じ理由で `lirmena.presetAsked=1` を先付ける。
 * 各 spec は `@playwright/test` の代わりにこのファイルから test/expect を import する。
 * **初回導線そのものを見る `firstrun.spec.ts` だけは、先付けの無い `plainTest` を import する。**
 *
 * もう 1 つの役目：**ブラウザごとの「未対応」の検査を飛ばす**（browserGap。自動で全検査に掛かる）。
 * e2e は Chromium・Firefox・WebKit の 3 つで回す。_browser-gaps.ts の表に載っている検査は、載っているブラウザでだけ
 * 「落ちるはず」の印（fail）になる＝検査は走り、落ちれば通過の扱い、**通ると赤になる**（直ったのに表に残っている、に
 * 気づける。以前は fixme で走らせず、直っても気づけなかった）。直したら表から行を消す。`firstrun.spec.ts` にはこの仕組みは掛からない
 * （表に載せる必要が出たら、そのファイルの中で同じ判定を呼ぶ）。
 *
 * 3 つ目の役目：**コンソールのエラーと、捕まえていない例外（pageerror）を全検査で 0 件にする**（consoleGuard。自動で掛かる。
 * `plainTest` にも掛かる。2026-12-03〜。plan 2026-12-02 の 2-3）。検査の中身が通っても、そのあいだにページがエラーを出していれば
 * 検査を落とす（読み込みに失敗した資源＝404 なども、ブラウザがコンソールに出すものは拾う）。拾うのは検査の `context` の中の
 * ページだけで、`browser.newContext()` で自分で作った文脈は見ない。
 * わざとエラーを起こす検査は、spec の中で `test.use({ allowConsoleErrors: /…/ })` に、許すエラーを正規表現で書く
 * （照らすのは「console.error: 文（URL:行）」の形の 1 行。読み込みの失敗は URL で書くとブラウザによる文の違いに左右されない。
 * 許すのはそれに当たるものだけ。理由をコメントに書く。一部の検査だけに掛けるときは無名の `test.describe(() => { … })` で包む）。
 * 依存: ./_browser-gaps（表と検索）
 */

import { test as base, expect, type Page } from '@playwright/test';
import { findBrowserGap } from './_browser-gaps';

type GuardOptions = {
    /**
     * この検査で許すコンソールのエラー・pageerror（正規表現 1 つ。いくつも許すときは | でつなぐ）。既定は無し＝1 件でも落とす。
     * 配列にしないのは、test.use に配列を渡すと Playwright が [値, 設定] の組として読むため
     */
    allowConsoleErrors: RegExp | undefined;
};

/**
 * ブラウザ自身が出す、サイトの不具合ではない知らせ（全検査で数えない）。
 * WebKit：ページを移る最中（再読み込み・戻る）に打ち切られた取得を、同じオリジンでも「access control checks」で失敗したと
 *   pageerror で知らせる（2026-12-03 の全件で resume A14 が 1 回。サイトは title.ts で失敗を捕まえている）。
 *   このサイトは別のオリジンへ fetch しないので、同じオリジン（テストの配信先 127.0.0.1）の物に限って数えない
 * WebKit：「ResizeObserver loop completed with undelivered notifications」（CI の macOS で用語集ページが 1 回。2026-12-03）。
 *   ResizeObserver の通知の中で大きさが変わり、残りの通知を次のフレームへ回した、という知らせで、通知は失われない（仕様の動き）。
 *   用語集ページは上の帯の高さを ResizeObserver で追っている（glossary-page.ts）
 * 照らすのは「pageerror: 文」の形の 1 行（2026-12-03 まで pageerror を接頭辞なしで照らしていて、この表が効いていなかった）
 */
const BROWSER_NOISE: Partial<Record<string, RegExp>> = {
    webkit: /^pageerror: (.*\/\/?127\.0\.0\.1:\d+\/\S* due to access control checks\.?|ResizeObserver loop completed with undelivered notifications\.?)$/,
};

/** 先付けの無い土台（firstrun.spec.ts 用）。コンソールのエラーの見張りだけが掛かる */
export const plainTest = base.extend<GuardOptions & { consoleGuard: undefined }>({
    allowConsoleErrors: [undefined, { option: true }],
    consoleGuard: [async ({ context, allowConsoleErrors, browserName }, use) => {
        const found: string[] = [];
        const noise = BROWSER_NOISE[browserName];
        const allowed = (text: string): boolean => (allowConsoleErrors?.test(text) ?? false) || (noise?.test(text) ?? false);
        context.on('console', (msg) => {
            if (msg.type() !== 'error') return;
            // 読み込みの失敗は、文に URL が入らず場所（location）にだけ入るので、両方をつないだ文で照らす
            const loc = msg.location();
            const line = `console.error: ${msg.text()}${loc.url ? `（${loc.url}:${loc.lineNumber}）` : ''}`;
            if (!allowed(line)) found.push(line);
        });
        context.on('weberror', (err) => {
            const line = `pageerror: ${err.error().message}`;
            if (!allowed(line)) found.push(line);
        });
        await use(undefined);
        expect(found, 'ページがコンソールにエラーを出した（わざとなら test.use({ allowConsoleErrors }) に書く）').toEqual([]);
    }, { auto: true }],
    // macOS の WebKit では Tab を Option+Tab に読み替える（CI の macOS のジョブ。2026-12-03〜）。
    // macOS の Safari は初期の設定（「Tab キーで各項目を強調表示」が切れている）だと、Tab で止まるのは文字の入力欄などだけで、
    // ボタン・リンク・チェックボックスには止まらない。キーボードで操作する人は Option+Tab を使う（設定を入れれば Tab でも同じ順に止まる）。
    // 検査が見たいのは「止まる順」なので、macOS ではその押し方に替える。page.keyboard.press の 'Tab'・'Shift+Tab' だけを替える
    // （browser.newContext で自分で作った画面には掛からないので、そこでは useMacTab を呼ぶ）
    page: async ({ page }, use) => {
        useMacTab(page);
        await use(page);
    },
});

/**
 * macOS の WebKit のとき、page.keyboard.press の 'Tab'・'Shift+Tab' を Option 付きに読み替える（上の page の fixture の説明）。
 * それ以外のブラウザ・OS では何もしない。browser.newContext で自分で作った画面にも呼ぶ（fixture が掛からないため）。
 * @param page 対象の画面
 */
export function useMacTab(page: Page): void {
    if (process.platform !== 'darwin' || page.context().browser()?.browserType().name() !== 'webkit') return;
    const keyboard = page.keyboard;
    const press = keyboard.press.bind(keyboard);
    keyboard.press = (key, options) => press(key === 'Tab' ? 'Alt+Tab' : key === 'Shift+Tab' ? 'Alt+Shift+Tab' : key, options);
}

export const test = plainTest.extend<{ browserGap: undefined }>({
    page: async ({ page }, use) => {
        await page.addInitScript(() => {
            try {
                localStorage.setItem('lirmena.tutorialSeen', '1');
                localStorage.setItem('lirmena.presetAsked', '1');
            } catch { /* noop */ }
        });
        await use(page);
    },
    // 表に載っている検査を、該当のブラウザでだけ「落ちるはず」にする。auto＝各検査が名指ししなくても掛かる
    browserGap: [async ({ browserName }, use, testInfo) => {
        const gap = findBrowserGap(testInfo.file, testInfo.title, browserName);
        testInfo.fail(gap !== undefined, gap ? `${browserName} では未対応：${gap.reason}` : undefined);
        await use(undefined);
    }, { auto: true }],
});

export { expect };
