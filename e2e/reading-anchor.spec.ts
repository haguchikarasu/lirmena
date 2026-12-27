/*
 * 受け入れテスト：本文ページの Tab の決まりと、読書点をキーボード・設定のスライダーで動かす（要件 08・06-4・06-12）。
 *
 * 仕様（作者が決めたもの）：
 *   1. Tab で止まるのは、いま画面に見えている部品だけ。Tab では本文（#main-container）は動かない。
 *      開幕のボタン＝開幕のあいだだけ／読書点＝開幕と鑑賞モード以外／末尾のボタン＝画面に入っているあいだだけ／メニュー＝いつも。
 *      開幕での Tab の順（もどる → 読み進める → メニュー）と Shift+Tab は opening.spec.ts の E12 が見る。
 *   2. 本文を動かすのはスクロールのキーだけ（keyscroll.ts）。
 *   3. 見えなくなった部品にフォーカスを残さない（本文へ移す）。開幕へ戻ったとき読書点にあったフォーカスは「読み進める」へ。
 *   読書点：読み始め側の三角だけが Tab の停止先。縦書きは → で増やし ← で減らす、横書きは ↑ で増やし ↓ で減らす（2%、Shift で 10%）。
 *   設定の「読書点の位置」：左が 0（読み始め側）・右が 100（読み終わり側）＝右へ動かすと保存値（大きいほど読み始め側）が減る。
 *
 * 入り方：目次から入る（直接開くと「読書記録抑止中」の札が最初の Tab の停止先に出る。opening.spec.ts の E13）。
 * WebKit は既定で Tab がリンク（<a>）に止まらない（Safari の既定と同じ。opening.spec.ts の E12 の注記）。末尾のボタンはどれも
 * リンクなので、WebKit では Tab で止まることの代わりに「tabindex が外れている」ことを見て、フォーカスはスクリプトで入れる。
 * 画面に映っているかは矩形で見る（WebKit の IntersectionObserver が縦書きの器の中の横書きの子を「交差 0」と返し、
 * それで判定する toBeInViewport が偽になるため。opening.spec.ts の E12 と同じ）。
 * 時間には頼らない：待ちは expect.poll と、ページの中の rAF で位置が落ち着くまで見る settle だけで書く。
 */

import type { Page } from '@playwright/test';
import { test, expect } from './_fixtures';
import { gotoToc, openFromToc, setupRoutes, setWritingMode } from './_records';
import { required } from '../src/core/required';

const MODES = ['horizontal', 'vertical'] as const;
type Mode = (typeof MODES)[number];

const cap = (page: Page) => page.locator('#reading-anchor .reading-anchor-cap--top');
const saved = (page: Page): Promise<string | null> => page.evaluate(() => localStorage.getItem('lirmena.readingAnchor'));

// 目次から 01-02 を開幕の状態で開く（札が出ない入り方）
async function openReader(page: Page, mode: Mode): Promise<void> {
    await setupRoutes(page);
    await setWritingMode(page, mode);
    await gotoToc(page);
    await openFromToc(page, 1, 2);
    await expect(page.locator('html')).toHaveAttribute('data-writing-mode', mode);
    await expect(page.locator('html')).toHaveClass(/\bat-opening\b/);
    await expect(page.locator('#badge-hold')).toBeHidden();
}

// 位置が落ち着く（10 フレーム続けて変わらない）まで待って、その位置を返す（keyboard-scroll.spec.ts と同じ）
async function settle(page: Page): Promise<number> {
    return page.evaluate(() => new Promise<number>((resolve) => {
        const c = document.querySelector<HTMLElement>('#main-container');
        if (!c) throw new Error('#main-container が無い');
        const v = document.documentElement.getAttribute('data-writing-mode') === 'vertical';
        const read = (): number => (v ? Math.abs(c.scrollLeft) : c.scrollTop);
        let last = read();
        let still = 0;
        let frames = 0;
        const tick = (): void => {
            const now = read();
            still = Math.abs(now - last) < 0.5 ? still + 1 : 0;
            last = now;
            frames++;
            if (still >= 10 || frames >= 240) resolve(now);
            else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }));
}

// 開幕から ↓ を何回か押して本文を出す（スクロールのキーだけで開幕を抜ける）。
// 開幕のボタンはフェード（0.45 秒）が終わってから visibility: hidden になり Tab の停止先から外れるので、それを待つ
// （人の手では ↓ を何回か押す間に過ぎる時間。フェードの途中で Tab が止まったときは opening.ts が本文へ移す）
async function leaveByArrow(page: Page): Promise<number> {
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    await expect(page.locator('html')).not.toHaveClass(/\bat-opening\b/);
    await expect(page.locator('#opening-affordance')).toHaveCSS('visibility', 'hidden');
    return settle(page);
}

// 末尾の「次へ」の全体が画面に入っているか（矩形で見る）
async function nextInView(page: Page): Promise<boolean> {
    const b = await page.locator('#btn-next').boundingBox();
    const vp = required(page.viewportSize(), 'ビューポートの大きさ');
    if (!b || b.width === 0 || b.height === 0) return false;
    return b.x >= -1 && b.y >= -1 && b.x + b.width <= vp.width + 1 && b.y + b.height <= vp.height + 1;
}

// 読書点マーカーの進行軸上の位置（縦書き＝left、横書き＝top。px）
// 見えない知らせ（#reading-anchor-status）に書かれた文を、ページの中で順に記録し始める。
// 知らせは書いてから 1 秒で消える（tutorial.ts の ANNOUNCE_MS）。検査から欄を読みに行くと、遅い runner では往復の間に
// 消えていることがある（2026-12-03 の CI の macOS で R2 が落ちた）。書かれたことを、読みに行く速さに関係なく確かめるため
async function recordAnnouncements(page: Page): Promise<void> {
    await page.evaluate(() => {
        const el = document.getElementById('reading-anchor-status');
        if (!el) throw new Error('#reading-anchor-status が無い');
        const seen: string[] = [];
        (window as unknown as { __announced: string[] }).__announced = seen;
        new MutationObserver(() => {
            const t = el.textContent;
            if (t) seen.push(t);
        }).observe(el, { childList: true, characterData: true, subtree: true });
    });
}

// recordAnnouncements のあとに書かれた知らせ（空になったのは数えない）
async function announced(page: Page): Promise<string[]> {
    return page.evaluate(() => (window as unknown as { __announced: string[] }).__announced);
}

// 設定のスライダーで動かしたときに出る「結ぶ線」の出入りを、ページの中で順に記録し始める。
// 線は最後の変化から 1.2 秒で消える（tutorial.ts の ADJUST_LINE_MS）。検査から見に行くと、遅い runner では往復の間に
// 消えていることがある（2026-12-27 の CI の macOS で S1 が落ちた）。理由と形は上の recordAnnouncements と同じ。
// 記録する語：出た＝.is-adjusting が付いた／見えた＝付いているあいだに線の opacity が 1 になった／消えた＝.is-adjusting が外れた
async function recordAdjustLine(page: Page): Promise<void> {
    await page.evaluate(() => {
        const el = document.getElementById('reading-anchor');
        const line = el?.querySelector('.reading-anchor-line');
        if (!el || !line) throw new Error('#reading-anchor か、その中の線が無い');
        const seen: string[] = [];
        (window as unknown as { __adjustLine: string[] }).__adjustLine = seen;
        let on = el.classList.contains('is-adjusting');
        const watchOpacity = (): void => {
            if (!on) return;
            if (getComputedStyle(line).opacity === '1') seen.push('見えた');
            else requestAnimationFrame(watchOpacity);
        };
        new MutationObserver(() => {
            const now = el.classList.contains('is-adjusting');
            if (now === on) return;
            on = now;
            seen.push(now ? '出た' : '消えた');
            if (now) requestAnimationFrame(watchOpacity);
        }).observe(el, { attributes: true, attributeFilter: ['class'] });
    });
}

// recordAdjustLine のあとの線の出入り
async function adjustLine(page: Page): Promise<string[]> {
    return page.evaluate(() => (window as unknown as { __adjustLine: string[] }).__adjustLine);
}

async function markerAt(page: Page): Promise<number> {
    return page.evaluate(() => {
        const rEl = document.getElementById('reading-anchor');
        if (!rEl) throw new Error('reading-anchor が無い');
        const r = rEl.getBoundingClientRect();
        return document.documentElement.getAttribute('data-writing-mode') === 'vertical' ? r.left : r.top;
    });
}

for (const mode of MODES) {
    test.describe(`本文の Tab と読書点（${mode}）`, () => {
        test(`R1 ↓ で本文を出したあとの Tab は 読書点 → メニュー。読書点に止まっても本文は動かない（${mode}）`, async ({ page }) => {
            await openReader(page, mode);
            const before = await leaveByArrow(page);
            expect(await nextInView(page), '末尾の「次へ」はまだ画面の外').toBe(false);

            await page.keyboard.press('Tab');
            await expect(cap(page), '本文の次は読書点').toBeFocused();
            await expect(cap(page)).toHaveAccessibleName('読書点を移動（矢印キーで動かせます）');
            expect(Math.abs((await settle(page)) - before), 'Tab で本文は動かない').toBeLessThanOrEqual(1);
            // キーボードのフォーカスがあるあいだは、結ぶ線が見える
            await expect(page.locator('#reading-anchor .reading-anchor-line')).toHaveCSS('opacity', '1');

            await page.keyboard.press('Tab');
            await expect(page.locator('#menu-toggle'), '画面の外の末尾のボタンには止まらず、メニューへ').toBeFocused();
            expect(Math.abs((await settle(page)) - before), 'Tab で本文は動かない').toBeLessThanOrEqual(1);
        });

        test(`R2 読書点で矢印キーを押すと、画面の向きのとおりに動いて保存される。本文は動かない（${mode}）`, async ({ page }) => {
            await openReader(page, mode);
            const before = await leaveByArrow(page);
            await page.keyboard.press('Tab');
            await expect(cap(page)).toBeFocused();
            const at0 = await markerAt(page);
            await recordAnnouncements(page);

            // 値を増やすキー（縦書き＝→、横書き＝↑）＝読み始め側（縦書き＝右、横書き＝上）へ
            const plus = mode === 'vertical' ? 'ArrowRight' : 'ArrowUp';
            const minus = mode === 'vertical' ? 'ArrowLeft' : 'ArrowDown';
            await page.keyboard.press(plus);
            await expect.poll(() => saved(page)).toBe('47');
            const at1 = await markerAt(page);
            if (mode === 'vertical') expect(at1, '縦書きは右へ動く').toBeGreaterThan(at0);
            else expect(at1, '横書きは上へ動く').toBeLessThan(at0);
            await expect.poll(() => announced(page), { message: '向きの知らせ' }).toEqual(['読書点を読み始め側へ動かしました']);

            await page.keyboard.press(`Shift+${minus}`);
            await expect.poll(() => saved(page)).toBe('37');
            await expect.poll(() => announced(page), { message: '向きの知らせ' }).toEqual(['読書点を読み始め側へ動かしました', '読書点を読み終わり側へ動かしました']);
            expect(Math.abs((await settle(page)) - before), '読書点のキーで本文は動かない').toBeLessThanOrEqual(1);
            await expect(cap(page), 'フォーカスは読書点のまま').toBeFocused();

            // もう一方の軸のキーは読書点では受けず、本文を動かす（keyscroll）：縦書きの ↓・横書きの ↓ は読み進める
            if (mode === 'vertical') {
                await page.keyboard.press('ArrowDown');
                await expect.poll(() => settle(page), { message: '縦書きの ↓ は本文を進める' }).toBeGreaterThan(before + 1);
                expect(await saved(page), '値は変わらない').toBe('37');
            }
        });

        test(`R3 End で末尾へ行くと末尾のボタンに Tab で止まり、PageUp で画面の外へ出るとフォーカスは本文へ移る（${mode}）`, async ({ page, browserName }) => {
            await openReader(page, mode);
            await expect(page.locator('#btn-next'), '開幕では末尾のボタンは Tab で止まらない').toHaveAttribute('tabindex', '-1');

            await page.keyboard.press('End');
            await expect.poll(() => nextInView(page), { message: 'End で「次へ」が画面に入る' }).toBe(true);
            await expect(page.locator('#btn-next'), '画面に入ると Tab で止まる').not.toHaveAttribute('tabindex');
            await expect(page.locator('#opening-affordance'), '開幕のボタンはフェードのあと隠れる').toHaveCSS('visibility', 'hidden');
            const atEnd = await settle(page);

            if (browserName === 'webkit') {
                // WebKit は Tab がリンクに止まらない設定なので、フォーカスはスクリプトで入れる
                await page.locator('#btn-next').focus();
            } else {
                await page.keyboard.press('Tab');
                await expect(cap(page)).toBeFocused();
                await page.keyboard.press('Tab');
            }
            await expect(page.locator('#btn-next')).toBeFocused();
            expect(Math.abs((await settle(page)) - atEnd), 'Tab で本文は動かない').toBeLessThanOrEqual(1);

            // PageUp で離れる（1 回で出なければもう 1 回）
            for (let i = 0; i < 3 && await nextInView(page); i++) {
                await page.keyboard.press('PageUp');
                await settle(page);
            }
            expect(await nextInView(page)).toBe(false);
            await expect(page.locator('#scene-content'), '見えなくなった「次へ」からフォーカスは本文へ移る').toBeFocused();
            await expect(page.locator('#btn-next')).toHaveAttribute('tabindex', '-1');
            await page.keyboard.press('Tab');
            await expect(cap(page), '本文の次の Tab は読書点').toBeFocused();
        });

        test(`R4 読書点にフォーカスがあるまま Home で開幕へ戻ると、フォーカスは「読み進める」へ移る（${mode}）`, async ({ page }) => {
            await openReader(page, mode);
            await leaveByArrow(page);
            await page.keyboard.press('Tab');
            await expect(cap(page)).toBeFocused();
            await page.keyboard.press('Home');
            await expect(page.locator('html')).toHaveClass(/\bat-opening\b/);
            await expect(page.locator('#opening-start')).toBeFocused();
            // 開幕のあいだ読書点は見えず、Tab で止まらない
            await expect(cap(page)).toBeHidden();
        });
    });
}

test.describe('設定の「読書点の位置」', () => {
    const range = (page: Page) => page.locator('#settings-popup').getByRole('slider', { name: '読書点の位置', exact: true });

    async function openSettingsFromReader(page: Page): Promise<void> {
        await page.locator('#menu-toggle').click();
        await page.getByRole('button', { name: '設定', exact: true }).click();
        await expect(page.locator('#settings-popup')).toBeVisible();
    }

    test('S1 本文：右へ動かすと保存値が減り、裏のマーカーがその場で動いて結ぶ線が出る。左端の字は「読み始め側」', async ({ page }) => {
        await openReader(page, 'vertical');
        await page.locator('#opening-start').click();
        await expect(page.locator('html')).not.toHaveClass(/\bat-opening\b/);
        await settle(page);
        const at0 = await markerAt(page);
        await openSettingsFromReader(page);

        await expect(range(page), '保存値 45 ＝ スライダー 55').toHaveValue('55');
        const ends = page.locator('#settings-popup .settings-range__ends span');
        await expect(ends).toHaveText(['読み始め側', '読み終わり側']);
        const lefts = await ends.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().left));
        const l = required(lefts[0], '「読み始め側」の左端');
        const r = required(lefts[1], '「読み終わり側」の左端');
        expect(l, '「読み始め側」が左').toBeLessThan(r);

        await range(page).focus();
        await recordAdjustLine(page);
        await page.keyboard.press('ArrowRight');
        await expect(range(page)).toHaveValue('56');
        await expect.poll(() => saved(page), { message: '右へ動かすと保存値が減る' }).toBe('44');
        // 縦書きの保存値が減る＝読み終わり側（左）へ動く
        await expect.poll(() => markerAt(page), { message: '裏のマーカーがその場で左へ動く' }).toBeLessThan(at0);
        // 結ぶ線が出て、止めてから 1.2 秒ほどで消える
        await expect.poll(() => adjustLine(page), { message: '結ぶ線の出入り', timeout: 5000 }).toEqual(['出た', '見えた', '消えた']);
    });

    test('S2 本文：読書点をキーで動かしたあとに開くと、スライダーは今の値に揃っている', async ({ page }) => {
        await openReader(page, 'horizontal');
        await leaveByArrow(page);
        await page.keyboard.press('Tab');
        await expect(cap(page)).toBeFocused();
        await page.keyboard.press('Shift+ArrowUp');
        await expect.poll(() => saved(page)).toBe('55');
        await openSettingsFromReader(page);
        await expect(range(page)).toHaveValue('45');
    });

    test('S3 目次：右へ動かすと保存値が減る（目次は保存だけ）', async ({ page }) => {
        await setupRoutes(page);
        await gotoToc(page);
        await page.locator('#idx-btn-settings').click();
        await expect(page.locator('#settings-popup')).toBeVisible();
        await expect(range(page)).toHaveValue('55');
        await range(page).focus();
        await page.keyboard.press('ArrowRight');
        await expect.poll(() => saved(page)).toBe('44');
    });
});
