/*
 * 骨格 E2E：本文の 1 行の長さ（要件 06-6。CSS は _base.css の --line-max-chars と _layout.css の #main-container）。
 *   決まりは書字方向・端末を問わず 1 つ：
 *   (1) 書字方向の最大の長さは、画面の大きさと規定の余白で決まる
 *   (2) その長さに字を詰めると上限（縦書き 42 文字・横書き 40 文字）を超えるときは、ちょうど上限の文字数まで縮める
 * 見るのは 2 つ：
 *   - 行に使える長さ（段落の箱の書字方向の長さ）が「上限の文字数 × 1 文字の送り（文字サイズ × 1.1）」ちょうど（＋スクロールバーの
 *     見込み 10px まで）。ブラウザや字体によらない
 *   - 実際の 1 行の文字数（ルビなどの無い長い段落を字ごとの矩形で数えた、行ごとの字数の最大値）。
 *     実際に描かれた字の送り（字幅＋字間。いちばん字の多い行の字を、折り返さない仮の箱に組み直して測る。行の字の間隔は
 *     両端揃えで広がるので、行の中では測れない。段落の頭の字で測ると、行の字と幅が違って外れた＝CI の Linux の Firefox）で、
 *     次の 2 つを見る：
 *     - 描かれた字の送りが 1 文字の送りの ±1% に収まる（字幅が 1em）とき：上限の文字数ちょうど（仕様のとおり）
 *     - ±3% に収まるとき：行に使える長さに、描かれた字の送りで入るだけの文字数（floor((長さ＋字間) ÷ 送り)。行末の字の
 *       後ろの字間は行に収まらなくてよいので、長さに字間 1 つぶんを足す）。
 *       CI の Linux の Chromium は、15.4px の字を 15px に丸めて描くらしく（送りが 2.4% 短い）、small では 41 文字になる。
 *       CI の Linux の Firefox は送りが 1.6% 長いが、行末の字間のぶんで 40 文字に収まる。
 *       これは割り切った（2026-12-03。作者「重いなら Linux は諦めていい。その場合も Linux の仕様から予想される値を期待値に」）。
 *       厳密に 40 文字にするには、描かれた字幅を JavaScript で測って箱の幅を決める作りが要る
 *     - それより外れる（Windows 版の Playwright WebKit は日本語の字体が代わりの字体になり、字幅が 15% ほど狭い。本物の Safari の
 *       字体は 1em）ときは、字数を見ない（字によって幅が違い、頭の 20 字の送りから行の字数を予想できない）
 * 端末の判定（data-device）は pointer: coarse で決まるので、ここではどの幅でも PC の扱い（文字サイズのプリセットが PC のもの）。
 */

import { test, expect } from './_fixtures';
import type { Page } from '@playwright/test';

const READER = '/lirmena/contents/01-01.html';

/**
 * 行に使える長さが、ちょうど limit 文字分（スクロールバーの見込みの 10px まで）。実際の 1 行の字数は、描かれた字の送りから
 * 予想される値（字幅が 1em なら limit 文字）。冒頭の説明を参照
 */
function expectCapped(m: Measure, limit: number): void {
    expect(m.room).toBeGreaterThanOrEqual(limit * m.advance - 0.5);
    expect(m.room).toBeLessThan(limit * m.advance + 10.5);
    const ratio = m.natural / m.advance;
    const info = `描かれた字の送り ${m.natural.toFixed(3)}px・1 文字の送り ${m.advance.toFixed(3)}px（比 ${ratio.toFixed(4)}）・行に使える長さ ${m.room.toFixed(1)}px`;
    if (Math.abs(ratio - 1) < 0.03) expect(m.chars, `描かれた字の送りで入るだけの字数（${info}・字間 ${m.spacing.toFixed(2)}px）`).toBe(Math.floor((m.room + m.spacing + 0.5) / m.natural));
    if (Math.abs(ratio - 1) < 0.01) expect(m.chars, `字幅が 1em なら上限の字数（${info}）`).toBe(limit);
}

async function open(page: Page, writingMode: 'vertical' | 'horizontal', fontSize: 'small' | 'medium' | 'large'): Promise<void> {
    await page.addInitScript(([wm, fs]) => {
        try { localStorage.setItem('lirmena.writingMode', wm); localStorage.setItem('lirmena.fontSize', fs); } catch { /* noop */ }
    }, [writingMode, fontSize] as const);
    await page.goto(READER);
    await expect(page.locator('#scene-content p').first()).toBeAttached();
    await expect(page.locator('html')).toHaveAttribute('data-writing-mode', writingMode);
}

type Measure = { chars: number; band: number; viewport: number; room: number; advance: number; natural: number; spacing: number };
/** 1 行の文字数（行ごとの字数の最大値）、本文帯の書字方向の長さ、行に使える長さ、1 文字の送り（文字サイズ × 1.1） */
const measure = (page: Page): Promise<Measure> => page.evaluate(() => {
    const vertical = document.documentElement.getAttribute('data-writing-mode') === 'vertical';
    const p = [...document.querySelectorAll('#scene-content p')]
        .find((el) => el.children.length === 0 && (el.textContent ?? '').length > 150);
    if (!p?.firstChild) throw new Error('数えられる段落が無い');
    const tn = p.firstChild;
    const range = document.createRange();
    const lines = new Map<number, string>();
    const n = Math.min((tn.textContent ?? '').length, 150);
    for (let i = 0; i < n; i++) {
        range.setStart(tn, i); range.setEnd(tn, i + 1);
        const rc = range.getBoundingClientRect();
        const key = Math.round(vertical ? rc.left : rc.top);
        lines.set(key, (lines.get(key) ?? '') + (tn.textContent ?? '').charAt(i));
    }
    const fontPx = parseFloat(getComputedStyle(p).fontSize);
    const advance = fontPx * 1.1;
    const spacing = parseFloat(getComputedStyle(p).letterSpacing) || 0;
    // いちばん字の多い行（同じ字数なら先の行）
    const longest = [...lines.values()].reduce((a, b) => (b.length > a.length ? b : a), '');
    // 字の送りの実測：その行の字を、折り返さない仮の箱に組み直して長さを測る（字間を含む。測ったら外す）
    const probe = document.createElement('span');
    probe.style.whiteSpace = 'nowrap';
    probe.textContent = longest;
    p.appendChild(probe);
    const pb = probe.getBoundingClientRect();
    const natural = (vertical ? pb.height : pb.width) / longest.length;
    probe.remove();
    const pr = p.getBoundingClientRect();
    const main = document.querySelector('#main-container');
    if (!main) throw new Error('#main-container が無い');
    const r = main.getBoundingClientRect();
    return {
        chars: longest.length, band: vertical ? r.height : r.width, viewport: vertical ? innerHeight : innerWidth,
        room: vertical ? pr.height : pr.width, advance, natural, spacing,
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
