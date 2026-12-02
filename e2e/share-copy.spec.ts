/*
 * 骨格 E2E：共有シートの「リンクをコピー」の知らせ（ui/share。markup は templates/parts/share.html）。
 *   - 成功：シートが閉じ、フォーカスが開いたボタンへ戻り、ページの下に「リンクをコピーしました」が見える。時間が来ると消える
 *   - 失敗：シートは開いたまま、中に「コピーできませんでした」が見える。ページの下には出ない
 *   - 成功の知らせは下の物の操作を邪魔しない（押せない）。スマホ幅の本文で右下のメニューのボタンと重ならない
 * クリップボードは差し替える（navigator.clipboard.writeText を、渡された文字を覚えて成功／失敗する関数に置く）＝
 *   ブラウザごとに違う権限の扱いを避け、知らせの出方だけを見る。本物のクリップボードに入るかは手動スモーク。
 * 読み上げソフトが実際に読むかは見られない（role="status" と、文字が入る順番まで）。
 */

import { test, expect } from './_fixtures';
import type { Page } from '@playwright/test';
import { required } from '../src/core/required';

const stubClipboard = (page: Page, ok: boolean): Promise<unknown> => page.addInitScript((succeed) => {
    const w = window as unknown as { __copied: string[] };
    w.__copied = [];
    Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: (t: string) => { w.__copied.push(t); return succeed ? Promise.resolve() : Promise.reject(new Error('denied')); } },
    });
}, ok);

const PAGES = [
    {
        name: '目次',
        url: '/lirmena/',
        opener: '#idx-btn-share',
        open: async (page: Page) => { await page.locator('#idx-btn-share').click(); },
    },
    {
        name: '本文',
        url: '/lirmena/contents/01-01.html',
        opener: '#menu-toggle',
        open: async (page: Page) => {
            await expect(page.locator('#main-container')).toBeVisible();
            await page.locator('#menu-toggle').click();
            await page.getByRole('button', { name: '共有', exact: true }).click();
        },
    },
];

for (const p of PAGES) {
    test(`${p.name}・成功：シートが閉じ、ページの下に知らせが出て、時間が来ると消える`, async ({ page }) => {
        await stubClipboard(page, true);
        await page.goto(p.url);
        await p.open(page);
        const sheet = page.locator('#share-popup');
        const toast = page.locator('#share-toast');
        await expect(sheet).toBeVisible();
        await expect(toast).toHaveText('');
        await expect(toast).toHaveCSS('opacity', '0');
        // 知らせに文字が入った時点のフォーカス先を覚えておく（フォーカスが戻った後に入ること）
        await toast.evaluate((el) => {
            const w = window as unknown as { __focusAtSay: string[] };
            w.__focusAtSay = [];
            new MutationObserver(() => { if (el.textContent) w.__focusAtSay.push(document.activeElement?.id ?? ''); })
                .observe(el, { childList: true });
        });

        await sheet.getByRole('button', { name: 'リンクをコピー' }).click();
        await expect(sheet).toBeHidden();
        await expect(toast).toHaveText('リンクをコピーしました');
        expect(await page.evaluate(() => (window as unknown as { __focusAtSay: string[] }).__focusAtSay))
            .toEqual([p.opener.slice(1)]);
        await expect(toast).toHaveCSS('opacity', '1');
        await expect(toast).toBeInViewport({ ratio: 1 });
        await expect(toast).toHaveAttribute('role', 'status');
        await expect(page.locator(p.opener)).toBeFocused();
        // クエリと # を落とした自ページの URL が渡っている
        const copied = await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
        expect(copied).toEqual([await page.evaluate(() => location.origin + location.pathname)]);

        // 押せない＝知らせの真ん中をクリックしても、知らせ自身には当たらない
        const hit = await toast.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el;
        });
        expect(hit).toBe(false);

        await expect(toast).toHaveText('', { timeout: 5000 });
        await expect(toast).toHaveCSS('opacity', '0');
    });

    test(`${p.name}・失敗：シートは開いたまま、中に知らせが出る`, async ({ page }) => {
        await stubClipboard(page, false);
        await page.goto(p.url);
        await p.open(page);
        const sheet = page.locator('#share-popup');
        const status = page.locator('#share-status');
        await expect(sheet).toBeVisible();
        const before = required(await sheet.boundingBox(), '開いた直後の sheet の箱');

        await sheet.getByRole('button', { name: 'リンクをコピー' }).click();
        await expect(status).toHaveText('コピーできませんでした');
        await expect(status).toBeInViewport({ ratio: 1 });
        await expect(status).toHaveAttribute('role', 'status');
        await expect(sheet).toBeVisible();
        await expect(page.locator('#share-toast')).toHaveText('');
        // 知らせが出てもシートの高さは変わらない（1 行分を空けてある）
        expect(required(await sheet.boundingBox(), 'sheet の箱').height).toBeCloseTo(before.height, 0);

        // 閉じると消える（次に開いたときに古い失敗が残らない）
        await page.keyboard.press('Escape');
        await expect(sheet).toBeHidden();
        await expect(status).toHaveText('');
    });
}

for (const width of [375, 320]) test.describe(`スマホ幅 ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } });

    test('本文：成功の知らせは画面に収まり、右下のメニューのボタンと重ならない', async ({ page }) => {
        await stubClipboard(page, true);
        await page.goto('/lirmena/contents/01-01.html');
        await required(PAGES[1], 'PAGES[1]').open(page);
        await page.locator('#share-popup').getByRole('button', { name: 'リンクをコピー' }).click();
        const toast = page.locator('#share-toast');
        await expect(toast).toHaveText('リンクをコピーしました');
        await expect(toast).toBeInViewport({ ratio: 1 });
        const t = required(await toast.boundingBox(), 'toast の箱');
        const m = required(await page.locator('#menu-toggle').boundingBox(), 'page.locator(#menu-toggle) の箱');
        const overlap = t.x < m.x + m.width && m.x < t.x + t.width && t.y < m.y + m.height && m.y < t.y + t.height;
        expect(overlap, `知らせ ${JSON.stringify(t)} とメニュー ${JSON.stringify(m)}`).toBe(false);
    });
});
