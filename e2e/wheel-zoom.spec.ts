/*
 * 骨格 E2E：本文の上で Ctrl＋ホイール（ブラウザの拡大縮小）をサイトが止めない（要件 06-6。src/main.ts の _initMainContainer）。
 *   縦書きでは、ホイールの縦の入力をサイトが受けて横スクロールに変える（既定の動作を止める）。
 *   Ctrl（Mac の Firefox は Cmd も）つきのときは止めずにブラウザへ任せ、本文も動かさない。
 * ブラウザの拡大縮小そのものは検査用のブラウザでは起きないので、見るのは「既定の動作を止めたか」と「本文が動いたか」。
 * イベントはページの中で作って送る（修飾キーつきの本物のホイールは、ブラウザによって拡大縮小に化けてページに届き方が変わる）。
 */

import type { Page } from '@playwright/test';
import { test, expect } from './_fixtures';
import { position, setupRoutes, setWritingMode, waitReader } from './_records';

type Mod = { ctrlKey?: boolean; metaKey?: boolean };

/** 本文の段落の上でホイールを 1 回送り、既定の動作が止められたか（defaultPrevented）を返す */
const wheel = (page: Page, mod: Mod): Promise<boolean> => page.evaluate((m) => {
    const p = document.querySelector('#scene-content .scene');
    if (!p) throw new Error('#scene-content .scene が無い');
    const e = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 200, ...m });
    p.dispatchEvent(e);
    return e.defaultPrevented;
}, mod);

/** 数フレーム待つ（滑らかなスクロールが始まっていれば位置が動く長さ） */
const frames = (page: Page, n: number): Promise<void> => page.evaluate((count) => new Promise<void>((res) => {
    let i = 0;
    const tick = (): void => { if (++i >= count) res(); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
}), n);

async function open(page: Page, mode: 'vertical' | 'horizontal'): Promise<void> {
    await setupRoutes(page);
    await setWritingMode(page, mode);
    await page.goto('/lirmena/contents/01-02.html');
    await waitReader(page);
    await expect(page.locator('html')).toHaveAttribute('data-writing-mode', mode);
}

for (const [name, mod] of [['Ctrl', { ctrlKey: true }], ['Cmd', { metaKey: true }]] as const) {
    test(`縦書き：${name}＋ホイールは止めず、本文も動かさない`, async ({ page }) => {
        await open(page, 'vertical');
        const before = (await position(page)).progress;
        expect(await wheel(page, mod), '既定の動作を止めない').toBe(false);
        await frames(page, 20);
        expect((await position(page)).progress, '本文は動かない').toBe(before);
    });
}

test('縦書き：修飾キーなしのホイールは今までどおりサイトが受けて、本文が進む', async ({ page }) => {
    await open(page, 'vertical');
    const before = (await position(page)).progress;
    expect(await wheel(page, {}), '既定の動作を止める').toBe(true);
    await expect.poll(async () => (await position(page)).progress).toBeGreaterThan(before);
});

test('横書き：Ctrl＋ホイールを止めない（ホイールはどれもブラウザに任せている）', async ({ page }) => {
    await open(page, 'horizontal');
    expect(await wheel(page, { ctrlKey: true })).toBe(false);
    expect(await wheel(page, {})).toBe(false);
});
