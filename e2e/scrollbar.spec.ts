/*
 * E2E：スクロールバーの見え方（WCAG 1.4.11。つまみが地に対して 3 : 1 以上）と、人物の顔の帯の「続きがある」手がかり。
 *
 * 対象は、色を指定している 2 か所：本文（#main-container）と人物の顔の帯（.cv-faces）。色の実体は _palette.css の --scrollbar-thumb。
 *
 * 見ているのは CSS の値まで。**描かれたつまみの画素は見ていない**＝headless のブラウザはスクロールバーを描かない。
 * 比は、つまみの色をサイトの地に重ねた色と地とで計算する。本文の下は絵（暗幕つき）なので実際の比は話ごとに違う
 * （絵の上では 4.4 : 1 以上。2026-11-30 に Chromium で 4 話を実測＝tool/visual-baseline/_out/s23-scrollbar/）。
 *
 * ブラウザごとに見られる範囲が違う（2026-11-30 に素の要素で確かめた。サイトの挙動ではなく検査の環境の事情）：
 *   - 色の変数（--scrollbar-thumb）の値と比：3 ブラウザとも見る
 *   - その色が scrollbar-color に届いているか：Chromium と Firefox。Playwright の WebKit（Windows 版 26.5）は
 *     scrollbar-color を読まない（CSS.supports が false）＝見ない
 *   - scrollbar-width が thin か：Chromium と WebKit。Playwright の Firefox は、何も指定していない要素でも計算値が
 *     none になる（スクロールバーを描かない設定のため）＝見ない
 */

import type { Locator } from '@playwright/test';
import { test, expect } from './_fixtures';
import { routeAvifAsPngOnWebKit } from './_webkit-avif';

type Bar = {
    /** 色の変数（--scrollbar-thumb）の値。[r, g, b, a] */
    variable: number[];
    /** scrollbar-color のつまみの色。ブラウザが scrollbar-color を読まないときは null、指定が届いていない（auto）ときは [] */
    applied: number[] | null;
    /** scrollbar-width の計算値 */
    width: string;
};

/** 要素のスクロールバーの指定を返す */
async function barOf(el: Locator): Promise<Bar> {
    return el.evaluate((node) => {
        const nums = (c: string): number[] => {
            const n = ((/rgba?\([^)]*\)/.exec(c))?.[0].match(/[\d.]+/g) ?? []).map(Number);
            const [n0 = 0, n1 = 0, n2 = 0, n3 = 1] = n;
            return n.length ? [n0, n1, n2, n3] : [];
        };
        // 変数の値は書き方がまちまち（#fff・rgba(…, .45)）なので、color に当ててブラウザに rgb()・rgba() へ直させる
        const probe = document.createElement('span');
        probe.style.color = 'var(--scrollbar-thumb)';
        node.appendChild(probe);
        const variable = nums(getComputedStyle(probe).color);
        probe.remove();
        const cs = getComputedStyle(node);
        const applied = CSS.supports('scrollbar-color', 'red blue') ? nums(cs.scrollbarColor) : null;
        return { variable, applied, width: cs.scrollbarWidth };
    });
}

/** 3 ブラウザで見られる範囲をまとめて確かめる：色が届いている・細い・地に対して min 以上 */
function expectBar(bar: Bar, browserName: string, ground: number[], min: number): void {
    expect(bar.variable).toHaveLength(4);
    if (bar.applied !== null) expect(bar.applied).toEqual(bar.variable);
    if (browserName !== 'firefox') expect(bar.width).toBe('thin');
    expect(ratioOnGround(bar.variable, ground)).toBeGreaterThanOrEqual(min);
}

/** つまみを地に重ねた色と、地との比（WCAG の相対輝度の式） */
function ratioOnGround([r = 0, g = 0, b = 0, a = 0]: number[], ground: number[]): number {
    const lum = (c: number[]): number => {
        const f = (v: number): number => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
        const [c0 = 0, c1 = 0, c2 = 0] = c;
        return 0.2126 * f(c0) + 0.7152 * f(c1) + 0.0722 * f(c2);
    };
    const over = [r, g, b].map((v, i) => v * a + (ground[i] ?? 0) * (1 - a));
    const [hi = 0, lo = 0] = [lum(over), lum(ground)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

const GROUND = [8, 8, 8];   // _palette.css の --ground

test('本文：スクロールバーは細く、つまみは地に対して 3 : 1 以上', async ({ page, browserName }) => {
    await page.goto('/lirmena/contents/01-01.html');
    const main = page.locator('#main-container');
    await expect(main).toBeVisible();
    expectBar(await barOf(main), browserName, GROUND, 3);
});

test('本文：コントラストを上げる設定では、つまみが不透明になる', async ({ page, browserName }) => {
    await page.emulateMedia({ contrast: 'more' });
    await page.goto('/lirmena/contents/01-01.html');
    const main = page.locator('#main-container');
    await expect(main).toBeVisible();
    const bar = await barOf(main);
    expect(bar.variable[3]).toBe(1);
    expectBar(bar, browserName, GROUND, 7);
});

test('人物の顔の帯（シート・375px）：横にはみ出していて、スクロールバーを隠していない', async ({ page, browserName }) => {
    await routeAvifAsPngOnWebKit(page, browserName);
    // 375px は、顔 5 つがちょうど収まって「右端で切れた顔」が見えない幅＝スクロールバーが唯一の手がかりになる
    await page.setViewportSize({ width: 375, height: 780 });
    await page.goto('/lirmena/contents/01-01.html');
    await expect(page.locator('#main-container')).toBeVisible();
    await page.locator('#menu-toggle').click();
    await page.getByRole('button', { name: '人物', exact: true }).click();
    const faces = page.locator('#characters-overlay .cv-faces');
    await expect(faces).toBeVisible();
    // 前提：帯が横にはみ出している（人数が減ってはみ出さなくなったら、この検査は何も見ていない）
    expect(await faces.evaluate((f) => f.scrollWidth - f.clientWidth)).toBeGreaterThan(0);
    // 地はシートの面（--surface: #121212）
    expectBar(await barOf(faces), browserName, [18, 18, 18], 3);
});
