/*
 * 押せる範囲 E2E：小さい部品の当たり判定（疑似要素 ::before で広げた分）が、実際に押せる範囲として働いているか。
 *
 * 見張る対象（どれも見た目は変えず、当たり判定だけ 44px 以上にしてある。PC も指の端末も同じ大きさ）：
 *   1. シートの閉じるボタン `.sheet-close`（_sheet.css。40→44px）：設定（目次）・資料・共有・栞・保留（hold）
 *      資料シートでは左隣の「ページで開く」（`#world-sheet-page`。4px 隣）と当たり判定が重ならない
 *   2. チュートリアルの閉じるボタン `.tutorial-close`（_tutorial.css。30→44px）。広げた範囲を押すと、次へ進まずに閉じる
 *   3. 版種別スイッチの札（目次 `#content-changelog-filter label`＝toc-page.css、タイトル `#title-screen-changelog-filter label`
 *      ＝_title.css）：縦 44px 以上・横は札の幅以上。隣の札と重ならない。タイトルは「目次へ」に被らず、すぐ下の履歴のリストへほとんど入らない
 *
 * 測り方：`document.elementFromPoint` が返す要素で数える（疑似要素は要素自身の当たり判定になるので、返るのは要素自身）。
 * 寸法の数値（getBoundingClientRect）は見た目の大きさで、押せる範囲は表さない＝点で探る。
 * PC（1280×800）とスマホ（390×844 touch）の両方で見る。タイトルは横向き（844×390 touch）でも見る。
 * 対象は `npm run test:e2e:verify`（4186 のビルド）。疑似要素を消すと落ちる。
 *
 * 依存: ./_fixtures（test / expect。初回ポップアップを黙らせる）。newPageWith は別コンテキストの作り方（toc-hero.spec.ts と同じ）。
 */

import { test, expect, useMacTab } from './_fixtures';
import type { Browser, Page, Locator } from '@playwright/test';
import { required } from '../src/core/required';

type Env = { name: string; viewport: { width: number; height: number }; touch: boolean };
const PC: Env = { name: 'PC 1280×800', viewport: { width: 1280, height: 800 }, touch: false };
const PHONE: Env = { name: 'スマホ 390×844', viewport: { width: 390, height: 844 }, touch: true };
const LANDSCAPE: Env = { name: 'スマホ横 844×390', viewport: { width: 844, height: 390 }, touch: true };

// browser.newContext で作った文脈には _fixtures.ts の初期化が掛からないので、同じものを入れる。
// firstVisit=true は初回ガイドを黙らせない（チュートリアルの検査用。読み方ダイアログだけ黙らせる）
async function newPageWith(browser: Browser, env: Env, browserName: string, firstVisit = false): Promise<Page> {
    const ctx = await browser.newContext({
        viewport: env.viewport,
        ...(env.touch ? { hasTouch: true, isMobile: browserName !== 'firefox' } : {}),   // Firefox は isMobile を受けない
    });
    const page = await ctx.newPage();
    useMacTab(page);
    await page.addInitScript((first) => {
        try {
            if (!first) localStorage.setItem('lirmena.tutorialSeen', '1');
            localStorage.setItem('lirmena.presetAsked', '1');
        } catch { /* noop */ }
    }, firstVisit);
    return page;
}

// 開く動きが終わる（矩形が 2 回続けて同じ）まで待つ
async function settled(loc: Locator): Promise<void> {
    let prev = '';
    await expect.poll(async () => {
        const b = await loc.boundingBox();
        const cur = JSON.stringify(b);
        const same = cur === prev && b !== null;
        prev = cur;
        return same;
    }, { intervals: [120, 120, 120, 200, 200, 300], timeout: 5000 }).toBe(true);
}

// ボタンの中心から ±half の四隅と上下左右の辺の中点で、elementFromPoint が対象（か子孫）を返すか。外れた点の記録を返す
async function missedPoints(loc: Locator, half = 21): Promise<string[]> {
    return loc.evaluate((el, h) => {
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const pts: [number, number][] = [
            [cx - h, cy - h], [cx + h, cy - h], [cx - h, cy + h], [cx + h, cy + h],
            [cx, cy - h], [cx, cy + h], [cx - h, cy], [cx + h, cy],
        ];
        const miss: string[] = [];
        for (const [x, y] of pts) {
            const hit = document.elementFromPoint(x, y);
            if (!hit || !(hit === el || el.contains(hit))) {
                miss.push(`(${(x - cx).toFixed(0)},${(y - cy).toFixed(0)})→${hit ? hit.tagName.toLowerCase() + (hit.id ? '#' + hit.id : '') + '.' + ((hit.getAttribute('class') ?? '').split(/\s+/)[0] ?? '') : 'null'}`);
            }
        }
        return miss;
    }, half);
}

// 札の押せる縦の下限。44px ちょうどの箱を 0.25px 刻みで測ると、Chromium は 44.5〜44.75、WebKit は 44.5〜45.75、Firefox は 43.25〜43.75
// になった（Firefox は小数の位置にある箱の端を内側へ丸める＝実測の記録。2026-11-30）。それで CSS の側の箱を 45〜46px にしてある
// ＝どのブラウザで測っても 44 以上になる
const MIN_H = 44;
// 横の許容。札の幅は小数（71.6 など）で、Firefox は端を 0.25px 内側に丸める
const W_TOL = 0.5;

// 札（label）の押せる範囲：中心の縦・横の線上で、点が札（か中の input）に当たる連続範囲を 1px 刻みで探る
type Span = { x0: number; x1: number; y0: number; y1: number; w: number; h: number };
async function labelSpan(label: Locator): Promise<Span> {
    return label.evaluate((el) => {
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const own = (x: number, y: number): boolean => document.elementFromPoint(x, y)?.closest('label') === el;
        // 1px 刻みだと、小数の位置にある箱の端で 1px 足りなく数える（Firefox で 44px の箱が 43 になった）ので 0.25px 刻み
        const st = 0.25;
        let y0 = cy, y1 = cy, x0 = cx, x1 = cx;
        while (own(cx, y0 - st) && cy - y0 < 80) y0 -= st;
        while (own(cx, y1 + st) && y1 - cy < 80) y1 += st;
        while (own(x0 - st, cy) && cx - x0 < 80) x0 -= st;
        while (own(x1 + st, cy) && x1 - cx < 80) x1 += st;
        return { x0, x1, y0, y1, w: x1 - x0, h: y1 - y0 };
    });
}

// ---------------------------------------------------------------------------------------------
// 1. シートの閉じるボタン
// ---------------------------------------------------------------------------------------------

for (const env of [PC, PHONE]) {
    test.describe(`シートの閉じるボタンの押せる範囲（${env.name}）`, () => {
        test('設定（目次）：中心から ±21px が閉じるボタンに当たる＝44×44 以上', async ({ browser, browserName }) => {
            const page = await newPageWith(browser, env, browserName);
            try {
                await page.goto('/lirmena/');
                await page.locator('#idx-btn-settings').click();
                const dlg = page.locator('#settings-popup');
                await expect(dlg).toBeVisible();
                await settled(dlg);
                expect(await missedPoints(dlg.locator('.sheet-close'))).toEqual([]);

                // 設定の選択肢（高さ 40px の見た目のまま、押せる縦は 44px 以上）。枠（.settings-row__opts）が切り抜くと広げ分が消える
                const opts = dlg.locator('.settings-opt');
                const n = await opts.count();
                expect(n).toBeGreaterThan(0);
                for (let i = 0; i < n; i++) {
                    const s = await labelSpan(opts.nth(i));
                    expect(s.h, `選択肢 ${i} の縦`).toBeGreaterThanOrEqual(MIN_H);
                }
                // 隣の行とは重ならない：どの選択肢も、上端・下端から 1px 内側は自分のまま
                const stolen = await opts.evaluateAll((els) => els.filter((el) => {
                    const r = el.getBoundingClientRect();
                    const cx = r.left + r.width / 2;
                    return [r.top + 1, r.bottom - 1].some((y) => document.elementFromPoint(cx, y)?.closest('label') !== el);
                }).length);
                expect(stolen).toBe(0);
            } finally { await page.context().close(); }
        });

        // 本文ページ（01-01）のメニューから開くシート
        const readerSheets: { name: string; item: string; sheet: string }[] = [
            { name: '資料', item: '人物', sheet: '#world-sheet' },
            { name: '共有', item: '共有', sheet: '#share-popup' },
            { name: '栞', item: '栞を追加', sheet: '#bookmark-popup' },
        ];
        for (const s of readerSheets) {
            test(`${s.name}（本文）：中心から ±21px が閉じるボタンに当たる`, async ({ browser, browserName }) => {
                const page = await newPageWith(browser, env, browserName);
                try {
                    await page.goto('/lirmena/contents/01-01.html');
                    await expect(page.locator('#main-container')).toBeVisible();
                    await page.locator('#menu-toggle').click();
                    await page.getByRole('button', { name: s.item, exact: true }).click();
                    const dlg = page.locator(s.sheet);
                    await expect(dlg).toBeVisible();
                    await settled(dlg);
                    expect(await missedPoints(dlg.locator('.sheet-close'))).toEqual([]);

                    if (s.name === '資料') {
                        // 左隣の「ページで開く」とは重ならない：その右端から 1px 内側は「ページで開く」のまま
                        const hit = await page.locator('#world-sheet-page').evaluate((el) => {
                            const r = el.getBoundingClientRect();
                            const h = document.elementFromPoint(r.right - 1, r.top + r.height / 2);
                            return !!h && (h === el || el.contains(h));
                        });
                        expect(hit).toBe(true);
                    }
                } finally { await page.context().close(); }
            });
        }

        test('保留（hold）：中心から ±21px が閉じるボタンに当たる', async ({ browser, browserName }) => {
            const page = await newPageWith(browser, env, browserName);
            try {
                // 外部から途中の節を直接開く＝記録を止める札（#badge-hold）が出る（record-hold.spec.ts の D1）
                await page.goto('/lirmena/');
                await page.evaluate(() => { localStorage.setItem('schemaVersion', '5'); });
                await page.goto('/lirmena/contents/01-02.html');
                await expect(page.locator('#badge-hold')).toBeVisible();
                await page.locator('#badge-hold').click();
                const dlg = page.locator('#hold-popup');
                await expect(dlg).toBeVisible();
                await settled(dlg);
                expect(await missedPoints(dlg.locator('.sheet-close'))).toEqual([]);
            } finally { await page.context().close(); }
        });
    });
}

// ---------------------------------------------------------------------------------------------
// 2. チュートリアルの閉じるボタン
// ---------------------------------------------------------------------------------------------

for (const env of [PC, PHONE]) {
    test.describe(`チュートリアルの閉じるボタンの押せる範囲（${env.name}）`, () => {
        test('中心から ±21px が当たり、見える丸の外（中心から 20px）を押すと次へ進まず閉じる', async ({ browser, browserName }) => {
            const page = await newPageWith(browser, env, browserName, true);
            try {
                await page.goto('/lirmena/contents/01-01.html');
                const dlg = page.locator('#tutorial-popup');
                await expect(dlg).toBeVisible();
                await settled(dlg);
                const close = dlg.locator('.tutorial-close');
                expect(await missedPoints(close)).toEqual([]);

                // 1 枚目にいることを確かめてから、丸の外を押す（次へ進むなら dots の位置が変わる／閉じなければ見えたまま）
                const dotIndex = () => dlg.locator('.tutorial-dots .dot').evaluateAll((ds) => ds.findIndex((d) => d.classList.contains('is-on')));
                expect(await dotIndex()).toBe(0);
                const b = required(await close.boundingBox(), 'close の箱');
                await page.mouse.click(b.x + b.width / 2 + 20, b.y + b.height / 2);
                await expect(dlg).toBeHidden();
            } finally { await page.context().close(); }
        });
    });
}

// ---------------------------------------------------------------------------------------------
// 3. 版種別スイッチ
// ---------------------------------------------------------------------------------------------

for (const env of [PC, PHONE]) {
    test.describe(`版種別スイッチの押せる範囲：目次（${env.name}）`, () => {
        test('札ごとに縦 44px 以上・横は札の幅以上。隣の札の中心は隣の札のまま。上の広げた範囲を押すと切り替わる', async ({ browser, browserName }) => {
            const page = await newPageWith(browser, env, browserName);
            try {
                await page.goto('/lirmena/');
                await expect(page.locator('#content-changelog-list a').first()).toBeAttached();
                const labels = page.locator('#content-changelog-filter label');
                await expect(labels).toHaveCount(3);
                for (let i = 0; i < 3; i++) {
                    const w = required(await labels.nth(i).boundingBox(), 'labels.nth(i) の箱').width;
                    const s = await labelSpan(labels.nth(i));
                    expect(s.h, `札 ${i} の縦`).toBeGreaterThanOrEqual(MIN_H);
                    expect(s.w, `札 ${i} の横`).toBeGreaterThanOrEqual(w - W_TOL);
                }
                // 隣の札の中心は隣の札のまま
                const neighbours = await labels.evaluateAll((els) => els.map((_el, i) => {
                    const o = els[i + 1];
                    if (!o) return true;
                    const r = o.getBoundingClientRect();
                    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('label') === o;
                }));
                expect(neighbours).toEqual([true, true, true]);

                // 札の上端から 5px 上（見える札の外・広げた範囲）を押すとチェックが切り替わる
                const input = labels.nth(0).locator('input');
                const before = await input.isChecked();
                const box = required(await labels.nth(0).boundingBox(), 'labels.nth(0) の箱');
                await page.mouse.click(box.x + box.width / 2, box.y - 5);
                expect(await input.isChecked()).toBe(!before);
            } finally { await page.context().close(); }
        });
    });
}

for (const env of [PC, PHONE, LANDSCAPE]) {
    test.describe(`版種別スイッチの押せる範囲：タイトルページ（${env.name}）`, () => {
        test('札の押せる範囲が縦 44px 以上・横は札の幅以上、「目次へ」に被らず、履歴のリストへほとんど入らない', async ({ browser, browserName }) => {
            const page = await newPageWith(browser, env, browserName);
            try {
                // 版種別スイッチが出ている ep を選ぶ（履歴の無い ep では出ない）
                let found = false;
                for (const ep of ['01-00', '02-00', '03-00', '04-00', '05-00']) {
                    await page.goto(`/lirmena/contents/${ep}.html`);
                    const head = page.locator('#title-screen-changelog-head');
                    await page.waitForTimeout(1200);
                    if (await head.isVisible()) { found = true; break; }
                }
                expect(found, '版種別スイッチが出ている ep が見つからない').toBe(true);

                const labels = page.locator('#title-screen-changelog-filter label');
                await expect(labels).toHaveCount(3);

                for (let i = 0; i < 3; i++) {
                    const w = required(await labels.nth(i).boundingBox(), 'labels.nth(i) の箱').width;
                    const s = await labelSpan(labels.nth(i));
                    expect(s.h, `札 ${i} の縦`).toBeGreaterThanOrEqual(MIN_H);
                    expect(s.w, `札 ${i} の横`).toBeGreaterThanOrEqual(w - W_TOL);
                    // 「目次へ」の矩形と、押せる範囲（縦横の線上で測った矩形）が重ならない（scrollIntoView の後に矩形を取り直す）
                    const idx = required(await page.locator('#btn-title-index').boundingBox(), 'page.locator(#btn-title-index) の箱');
                    const overlapX = s.x0 < idx.x + idx.width && s.x1 > idx.x;
                    const overlapY = s.y0 < idx.y + idx.height && s.y1 > idx.y;
                    expect(overlapX && overlapY, `札 ${i} の範囲が「目次へ」に被る`).toBe(false);
                    // すぐ下の履歴のリストへは、ほとんど入らない（2px まで）。札の真下にあるのは履歴の文で、版番号のリンクは
                    // 横にずれているので奪われる物は無いが、リストの上に被せるとそこから始めたスクロールがリストに届かない
                    const listTop = await page.locator('#title-screen-changelog-list').evaluate((el) => el.getBoundingClientRect().top);
                    expect(s.y1 - listTop, `札 ${i} の範囲が履歴のリストへ入る深さ`).toBeLessThanOrEqual(2);
                }

                // 隣の札の中心は隣の札のまま
                const neighbours = await labels.evaluateAll((els) => els.map((_el, i) => {
                    const o = els[i + 1];
                    if (!o) return true;
                    const r = o.getBoundingClientRect();
                    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('label') === o;
                }));
                expect(neighbours).toEqual([true, true, true]);

                // 札の上端から 10px 上（見える札の外・広げた範囲）を押すとチェックが切り替わる
                const input = labels.nth(0).locator('input');
                const before = await input.isChecked();
                const box = required(await labels.nth(0).boundingBox(), 'labels.nth(0) の箱');
                await page.mouse.click(box.x + box.width / 2, box.y - 10);
                expect(await input.isChecked()).toBe(!before);
            } finally { await page.context().close(); }
        });
    });
}
