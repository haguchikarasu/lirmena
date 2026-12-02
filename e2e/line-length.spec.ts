/*
 * 骨格 E2E：本文の 1 行の長さ（要件 06-6。CSS は _base.css の --line-max-chars と _layout.css の #main-container）。
 *   決まりは書字方向・端末を問わず 1 つ：
 *   (1) 書字方向の最大の長さは、画面の大きさと規定の余白で決まる
 *   (2) その長さに字を詰めると上限（縦書き 42 文字・横書き 40 文字）を超えるときは、ちょうど上限の文字数まで縮める
 * 見るのは 2 つ：
 *   - 行に使える長さ（段落の箱の書字方向の長さ）が「上限の文字数 × 1 文字の送り（文字サイズ × 1.1）」ちょうど（＋スクロールバーの
 *     見込み 10px まで）。ブラウザや字体によらない
 *   - 実際の 1 行の文字数（ルビなどの無い長い段落を字ごとの矩形で数えた、行ごとの字数の最大値）。字体の字幅が 1em のときだけ見る
 *     （Windows 版の Playwright WebKit は日本語の字体が代わりの字体になり、字幅が 1em より狭い＝同じ長さに多く入る。
 *     本物の Safari の字体は 1em）
 * 端末の判定（data-device）は pointer: coarse で決まるので、ここではどの幅でも PC の扱い（文字サイズのプリセットが PC のもの）。
 */

import { test, expect } from './_fixtures';
import type { Page } from '@playwright/test';

const READER = '/lirmena/contents/01-01.html';

/** 行に使える長さが、ちょうど limit 文字分（スクロールバーの見込みの 10px まで）。字幅が 1em の字体なら、実際の 1 行も limit 文字 */
function expectCapped(m: { chars: number; room: number; advance: number; fullWidth: boolean }, limit: number): void {
    expect(m.room).toBeGreaterThanOrEqual(limit * m.advance - 0.5);
    expect(m.room).toBeLessThan(limit * m.advance + 10.5);
    if (m.fullWidth) expect(m.chars).toBe(limit);
}

async function open(page: Page, writingMode: 'vertical' | 'horizontal', fontSize: 'small' | 'medium' | 'large'): Promise<void> {
    await page.addInitScript(([wm, fs]) => {
        try { localStorage.setItem('lirmena.writingMode', wm); localStorage.setItem('lirmena.fontSize', fs); } catch { /* noop */ }
    }, [writingMode, fontSize] as const);
    await page.goto(READER);
    await expect(page.locator('#scene-content p').first()).toBeAttached();
    await expect(page.locator('html')).toHaveAttribute('data-writing-mode', writingMode);
}

type Measure = { chars: number; band: number; viewport: number; room: number; advance: number; fullWidth: boolean };
/** 1 行の文字数（行ごとの字数の最大値）、本文帯の書字方向の長さ、行に使える長さ、1 文字の送り（文字サイズ × 1.1） */
const measure = (page: Page): Promise<Measure> => page.evaluate(() => {
    const vertical = document.documentElement.getAttribute('data-writing-mode') === 'vertical';
    const p = [...document.querySelectorAll('#scene-content p')]
        .find((el) => el.children.length === 0 && (el.textContent ?? '').length > 150);
    if (!p?.firstChild) throw new Error('数えられる段落が無い');
    const tn = p.firstChild;
    const range = document.createRange();
    const lines = new Map<number, number>();
    let total = 0;
    const n = Math.min((tn.textContent ?? '').length, 150);
    for (let i = 0; i < n; i++) {
        range.setStart(tn, i); range.setEnd(tn, i + 1);
        const rc = range.getBoundingClientRect();
        const key = Math.round(vertical ? rc.left : rc.top);
        lines.set(key, (lines.get(key) ?? 0) + 1);
        total += vertical ? rc.height : rc.width;
    }
    const fontPx = parseFloat(getComputedStyle(p).fontSize);
    const advance = fontPx * 1.1;
    const pr = p.getBoundingClientRect();
    const main = document.querySelector('#main-container');
    if (!main) throw new Error('#main-container が無い');
    const r = main.getBoundingClientRect();
    return {
        chars: Math.max(...lines.values()), band: vertical ? r.height : r.width, viewport: vertical ? innerHeight : innerWidth,
        room: vertical ? pr.height : pr.width, advance,
        // 字の矩形は字間を含む＝字幅が 1em なら、平均は 1 文字の送り（文字サイズ × 1.1）とほぼ同じ
        fullWidth: Math.abs(total / n / advance - 1) < 0.03,
    };
});

for (const size of ['small', 'medium', 'large'] as const) {
    test(`横書き・広い窓：文字サイズ「${size}」でも 1 行は 40 文字（行の長さが文字サイズに合わせて変わる）`, async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await open(page, 'horizontal', size);
        const m = await measure(page);
        expectCapped(m, 40);
        expect(m.band).toBeLessThan(m.viewport);
    });
}

test('横書き・狭い窓：行の長さは窓の幅いっぱいで、40 文字に届かない', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, 'horizontal', 'medium');
    const m = await measure(page);
    expect(m.band).toBe(m.viewport);
    expect(m.room).toBeLessThan(40 * m.advance);
});

test('縦書き・背の高い窓：1 行は 42 文字で止まり、上下の余白が増える', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1100 });
    await open(page, 'vertical', 'small');
    const m = await measure(page);
    expectCapped(m, 42);
    // 画面で決まる長さ（PC は窓の高さの 90%）より短い
    expect(m.band).toBeLessThan(m.viewport * 0.9 - 1);
});

test('縦書き・低い窓：行の長さは画面で決まる長さ（窓の高さの 90%）いっぱいで、42 文字に届かない', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await open(page, 'vertical', 'medium');
    const m = await measure(page);
    expect(m.band).toBeCloseTo(m.viewport * 0.9, 0);
    expect(m.room).toBeLessThan(42 * m.advance);
});

for (const [wm, limit] of [['vertical', 42], ['horizontal', 40]] as const) {
    test(`ブラウザの文字サイズを小さくしても、${wm === 'vertical' ? '縦書き' : '横書き'}の 1 行は ${limit} 文字を超えない`, async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await open(page, wm, 'small');
        await page.addStyleTag({ content: 'html { font-size: 87.5% }' });   // 既定 14px に当たる
        expectCapped(await measure(page), limit);
    });
}
