/*
 * Playwright（e2e）の設定。
 *
 * ねらい：ロジック層は vitest（jsdom）で押さえ、実ブラウザでしか分からない挙動と見た目の条件（導線・キーボードの順・
 * 押せる範囲・コントラスト・短い画面・動きを減らす設定・ブラウザごとの差など）を画面ごとの受け入れ条件として見る。
 * 始まりは骨格の導線のスモークだったが、今は 40 本余りの spec がある（2026-12-03 に説明を実態に合わせた）。
 * ピクセル単位の見た目は tool/visual-baseline、実機でしか出ない挙動と出来栄えは作者の目視が見る。
 *
 * 対象：`vite preview` が返す本番ビルド（base=/lirmena/、port=4174）。dev サーバの HMR は避ける。
 * webServer.command は `build && preview` で、テスト起動時にビルドを最新化する（キャッシュ効くので 2 回目以降は速い）。
 *
 * ブラウザ：Chromium・Firefox（Gecko）・WebKit の 3 つで全件を回す（2026-11-26〜。それまでは chromium のみ）。
 * Chromium でしか効かない修正を見逃さないため（v4.2.3 の裏のスクロール止めが実際にそうだった）。
 * 1 つだけ回すときは `--project=chromium`（`firefox`・`webkit`）。
 * **Firefox と WebKit は、Claude の外のターミナルで入れる**（`npx playwright install firefox webkit`）。Claude の
 * デスクトップアプリの中から入れると、置き場所が振り替えられて Firefox が起動できない（`spawn UNKNOWN`）。
 * `test:e2e` のスクリプトが自動で入れるのは chromium だけ。
 * ブラウザによって今は通らない検査は、e2e/_browser-gaps.ts の表に載せて、そのブラウザでだけ飛ばす（_fixtures.ts）。
 * Playwright の WebKit は Windows 向けに組まれたもので、本物の Safari と完全には一致しない。
 * CI：deploy.yml・pr-check.yml がブラウザごとのジョブでこの設定を使う（Linux で Chromium・Firefox、macOS で WebKit。2026-12-03〜。
 * plans/2026-12-02-check-gates-hardening.md の段階 4）。**どれが落ちても公開を止める**（macOS の WebKit も。runner が遅い回があるので、
 * macOS の CI だけ待ちを延ばす＝下の SLOW_CI）。
 * Linux の WebKit（Safari ではない GTK 版）は回さない（作者が「サポート対象外」と決めた。揺れて Safari の不具合を表さない）。
 * public/ の下だけの push では回さない（deploy.yml の changes）。CI では報告を HTML でも書き、落ちた回だけ成果物として残す。
 * 手元では、実装の途中に関係する検査ファイルだけを回す（playwright.verify.config.ts の test:e2e:verify）。
 *
 * 並列：ワーカー 3 本（2026-11-27〜。それまでは 1 本）。ファイル×ブラウザの単位で並べ、同じファイルの中は順番に回す
 *      （`fullyParallel: false`）。検査は 1 件ごとに新しいブラウザコンテキストで動くので、`localStorage` は検査のあいだで
 *      共有されない＝並べても干渉しない。全件を 1 本と 3 本で回し比べて、結果が同じ（842 通過・40 スキップ・失敗 0）で
 *      22.0 分が 14.6 分になることを確かめた。3 より増やさないのは、ブラウザ 3 種を同時に立てるとメモリを食うため。
 *      タイミングで揺れる検査を切り分けるときは `--workers=1` で回す。
 */

import { defineConfig, devices } from '@playwright/test';

// CI の macOS の runner は、2 回に 1 回ほど 5 倍遅い（2026-12-03 の 6 回目は全件で 32 分、1 件 30 秒の時間切れで 10 件落ちた。
// 速い回は 5〜7 分で全件通る）。macOS の WebKit も公開を止めるので、その回だけ待ちを延ばす（作者の決定「待ちを延ばして止める」。
// plans/2026-12-02-check-gates-hardening.md の段階 4）。手元と Linux は今までどおり
const SLOW_CI = process.env.CI !== undefined && process.platform === 'darwin';

export default defineConfig({
    testDir: './e2e',
    timeout: SLOW_CI ? 120_000 : 30_000,
    expect: { timeout: SLOW_CI ? 20_000 : 5_000 },
    fullyParallel: false,
    workers: 3,
    retries: 0,
    // test.only が残っていたら、その 1 件だけ回して緑にせず、全体を失敗させる（2026-12-03〜）
    forbidOnly: true,
    // CI：list に加えて、落ちた検査を GitHub の画面に注釈で出し（github）、成果物用に HTML の報告を書く
    reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never' }]] : [['list']],
    use: {
        baseURL: 'http://127.0.0.1:4174/lirmena/',
        trace: 'retain-on-failure',
        video: 'off',
        screenshot: 'only-on-failure',
    },
    projects: [
        { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
        // Firefox：閉じたウィンドウを覚えておく機能（セッションの復元）を切る。コンテキストを閉じるときに、この機能の中で
        // Playwright の後片付けがまれに落ちる（"_maybeDontRestoreTabs ... is undefined"。検査そのものは通っている）
        { name: 'firefox', use: { ...devices['Desktop Firefox'], launchOptions: { firefoxUserPrefs: {
            'browser.sessionstore.resume_from_crash': false,
            'browser.sessionstore.max_windows_undo': 0,
            'browser.sessionstore.max_tabs_undo': 0,
        } } } },
        { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    ],
    webServer: {
        // 毎回 build して preview を起動する。reuseExistingServer は false 固定：
        // true にすると port 4174 で残っている古い preview を再利用してしまい、
        // 直近のコード変更が反映されない（＝壊れが赤にならない）。ローカルで数秒余分にビルドしても
        // 「テストで検出できないバグ」より遥かにマシ。
        command: 'npm run build && npm run preview',
        url: 'http://127.0.0.1:4174/lirmena/',
        reuseExistingServer: false,
        timeout: 120_000,
        stdout: 'ignore',
        stderr: 'pipe',
    },
});
