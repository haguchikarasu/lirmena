/*
 * 骨格 E2E：ブラウザの既定の文字サイズを大きくした読者（design/architecture.md「文字の大きさ」）。
 *   - 本文も UI も、根の文字サイズについて行く（2 倍にすると 2 倍になる）
 *   - 2 倍でも読めて押せる：字がボタンから出ない・部品が画面の外へ出ない・隣と重ならない・絵が文に重ならない
 * 2 倍は `html { font-size: 200% }` を差し込んで作る（ブラウザの設定で既定を 32px にしたのと、rem の値は同じになる）。
 *   スタイルシートが根に font-size を置いていないことは src/html-contract.test.ts が見る（置かれると、この差し込みが
 *   それを上書きしてしまい、ここでは気づけない）。
 * 見ていないもの：Android の Chrome の「テキストの拡大縮小」など、根とは別の仕組みの拡大。見た目の出来栄え。
 * 端末の判定（data-device）は pointer: coarse で決まるので、ここではスマホの幅でも PC の扱い（幅で変わる並びだけがスマホ）。
 */

import { test, expect } from './_fixtures';
import type { Page } from '@playwright/test';
import { required } from '../src/core/required';

const TOC = '/lirmena/';
const READER = '/lirmena/contents/01-01.html';
const TITLE = '/lirmena/contents/01-00.html';
const CHARACTERS = '/lirmena/characters.html';
const SP = { width: 390, height: 844 };

const scale2 = (page: Page) => page.addStyleTag({ content: 'html { font-size: 200% }' });
const fontPx = (page: Page, sel: string): Promise<number> =>
    page.locator(sel).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

/** 字が箱から出ていない（横・縦とも。1px は端数） */
const fits = (page: Page, sel: string): Promise<{ text: string; w: number; h: number }[]> =>
    page.locator(sel).evaluateAll((els) => els.filter((el) => (el as HTMLElement).offsetParent !== null).map((el) => ({
        text: (el.textContent ?? '').trim(),
        w: el.scrollWidth - el.clientWidth,
        h: el.scrollHeight - el.clientHeight,
    })).filter((r) => r.w > 1 || r.h > 1));

/** 字そのもの（Range の矩形）が箱の左右から出ている量。中央寄せの字は左右に均等に出て scrollWidth に現れないので、こちらで測る */
const textSpill = (page: Page, sel: string): Promise<{ text: string; by: number }[]> =>
    page.locator(sel).evaluateAll((els) => els.map((el) => {
        const box = el.getBoundingClientRect();
        // 字のノードだけを測る（選択肢の中のラジオは箱いっぱいに重ねてあり、中身ごと測ると箱と同じ大きさになる）
        const range = document.createRange();
        range.selectNodeContents([...el.childNodes].find((n) => n.nodeType === 3 && (n.textContent ?? '').trim() !== '') ?? el);
        const t = range.getBoundingClientRect();
        return { text: (el.textContent ?? '').trim(), by: Math.round(Math.max(box.left - t.left, t.right - box.right)) };
    }).filter((r) => r.by > 1));

test('本文と UI の文字は、根の文字サイズについて行く', async ({ page }) => {
    await page.goto(READER);
    await expect(page.locator('#scene-content p').first()).toBeAttached();
    const body = await fontPx(page, '#scene-content p');
    await scale2(page);
    expect(await fontPx(page, '#scene-content p')).toBeCloseTo(body * 2, 1);

    await page.goto(TOC);
    const btn = await fontPx(page, '#idx-btn-settings');
    const ep = await fontPx(page, '.idx-ep-title');
    await scale2(page);
    expect(await fontPx(page, '#idx-btn-settings')).toBeCloseTo(btn * 2, 1);
    expect(await fontPx(page, '.idx-ep-title')).toBeCloseTo(ep * 2, 1);
});

test('2 倍・スマホ幅の目次：上の帯のボタンの字が出ず、ボタンが画面の中にあって重ならない', async ({ page }) => {
    await page.setViewportSize(SP);
    await page.goto(TOC);
    await scale2(page);
    expect(await fits(page, '.idx-top-btn')).toEqual([]);
    const rects = await page.locator('.idx-top-btn').evaluateAll((els) => els.map((el) => {
        const r = el.getBoundingClientRect();
        return { l: r.left, r: r.right, t: r.top, b: r.bottom };
    }));
    expect(rects).toHaveLength(2);
    for (const r of rects) {
        expect(r.l).toBeGreaterThanOrEqual(0);
        expect(r.r).toBeLessThanOrEqual(SP.width);
        expect(r.t).toBeGreaterThanOrEqual(0);
    }
    const a = required(rects[0], '1 つ目の矩形');
    const b = required(rects[1], '2 つ目の矩形');
    const apart = a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t;
    expect(apart).toBe(true);
});

for (const vp of [SP, { width: 1280, height: 800 }]) {
    test(`2 倍・幅 ${vp.width}px の設定：選択肢の字が出ず、行の名前が選択肢に重ならない`, async ({ page }) => {
        await page.setViewportSize(vp);
        await page.goto(TOC);
        await scale2(page);
        await page.locator('#idx-btn-settings').click();
        await expect(page.locator('#settings-popup')).toBeVisible();
        expect(await textSpill(page, '#settings-popup .settings-opt')).toEqual([]);
        // 選択肢の字は 1 行（名前の列を取ったままだと幅が足りず、「ゴシッ／ク」のように途中で折れる）
        const wrapped = await page.locator('#settings-popup .settings-opt').evaluateAll((els) => els.filter((el) => {
            const range = document.createRange();
            range.selectNodeContents([...el.childNodes].find((n) => n.nodeType === 3 && (n.textContent ?? '').trim() !== '') ?? el);
            return range.getBoundingClientRect().height > parseFloat(getComputedStyle(el).fontSize) * 2;
        }).map((el) => (el.textContent ?? '').trim()));
        expect(wrapped).toEqual([]);
        // ラジオの行（fieldset）だけを見る（.settings-row__opts を持つのはラジオの行。スライダーの行は持たない）
        const rows = await page.locator('#settings-popup fieldset.settings-row').evaluateAll((els) => els.map((row) => {
            const labelEl = row.querySelector('.settings-row__label');
            if (!labelEl) throw new Error('.settings-row__label が無い');
            const label = labelEl.getBoundingClientRect();
            const optsEl = row.querySelector('.settings-row__opts');
            if (!optsEl) throw new Error('.settings-row__opts が無い');
            const opts = optsEl.getBoundingClientRect();
            const bodyEl = row.closest('.sheet-body');
            if (!bodyEl) throw new Error('.sheet-body が無い');
            const body = bodyEl.getBoundingClientRect();
            return {
                // 名前は選択肢の上か、左にある
                clear: label.bottom <= opts.top + 0.5 || label.right <= opts.left + 0.5,
                inside: opts.left >= body.left && opts.right <= body.right + 0.5,
            };
        }));
        expect(rows.length).toBeGreaterThanOrEqual(5);
        for (const r of rows) expect(r).toEqual({ clear: true, inside: true });
    });
}

test('2 倍・スマホ幅の本文：右下のメニューが画面の中に収まり、項目の字が出ない', async ({ page }) => {
    await page.setViewportSize(SP);
    await page.goto(READER);
    await expect(page.locator('#main-container')).toBeVisible();
    await scale2(page);
    await page.locator('#menu-toggle').click();
    const panel = page.locator('#menu-panel');
    await expect(panel).toBeVisible();
    const box = await panel.evaluate((el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top }; });
    expect(box.l).toBeGreaterThanOrEqual(0);
    expect(box.r).toBeLessThanOrEqual(SP.width);
    expect(box.t).toBeGreaterThanOrEqual(0);
    expect((await fits(page, '#menu-panel button')).filter((r) => r.w > 1)).toEqual([]);
});

test('2 倍・スマホ幅の人物：顔の下の名前が隣の名前に重ならない', async ({ page }) => {
    await page.setViewportSize(SP);
    await page.goto(CHARACTERS);
    await expect(page.locator('.cv-face').first()).toBeVisible();
    await scale2(page);
    const names = await page.locator('.cv-face-name').evaluateAll((els) => els.map((el) => {
        const r = el.getBoundingClientRect();
        // 名前の字そのものの幅（箱は nowrap で字より狭いことがある）
        const range = document.createRange();
        range.selectNodeContents(el);
        const t = range.getBoundingClientRect();
        return { text: el.textContent ?? '', l: Math.min(r.left, t.left), r: Math.max(r.right, t.right) };
    }));
    expect(names.length).toBeGreaterThan(2);
    const overlaps = names.slice(1).map((n, i) => {
        const prev = required(names[i], '直前の名前');
        return { pair: `${prev.text}｜${n.text}`, by: Math.round(prev.r - n.l) };
    }).filter((o) => o.by > 0);
    expect(overlaps).toEqual([]);
});

test('2 倍・スマホ幅のタイトル画面：題名にボタンが重ならず、更新履歴が 1 行以上見える', async ({ page }) => {
    await page.setViewportSize(SP);
    await page.goto(TITLE);
    await expect(page.locator('#title-screen')).toBeVisible();
    await expect(page.locator('#title-screen-changelog-list .changelog-entry').first()).toBeAttached();
    await scale2(page);
    const m = await page.evaluate(() => {
        const rect = (sel: string) => {
            const target = document.querySelector(sel);
            if (!target) throw new Error(sel + ' が無い');
            return target.getBoundingClientRect();
        };
        // 題名の字そのものの下端（箱ではなく行）
        const range = document.createRange();
        const epTitle = document.querySelector('#title-screen-ep-title');
        if (!epTitle) throw new Error('#title-screen-ep-title が無い');
        range.selectNodeContents(epTitle);
        const list = document.querySelector('#title-screen-changelog-list');
        if (!list) throw new Error('#title-screen-changelog-list が無い');
        return {
            titleBottom: range.getBoundingClientRect().bottom,
            enterTop: rect('#btn-title-enter').top,
            indexBottom: rect('#btn-title-index').bottom,
            changelogTop: rect('#title-screen-changelog').top,
            listHeight: list.clientHeight,
            line: parseFloat(getComputedStyle(list).lineHeight),
        };
    });
    expect(m.enterTop).toBeGreaterThanOrEqual(m.titleBottom);
    expect(m.indexBottom).toBeLessThanOrEqual(m.changelogTop);
    expect(m.listHeight).toBeGreaterThanOrEqual(m.line);
});

test('2 倍のチュートリアル：どのステップでも、立ち絵が説明文に重ならない', async ({ page }) => {
    await page.goto(READER);
    await expect(page.locator('#main-container')).toBeVisible();
    await scale2(page);
    await page.locator('#menu-toggle').click();
    await page.getByRole('button', { name: 'チュートリアル', exact: true }).click();
    const card = page.locator('#tutorial-popup');
    await expect(card).toBeVisible();
    const next = card.locator('.tutorial-next');
    for (let i = 0; i < 10; i++) {
        const over = await card.evaluate((el) => {
            const textEl = el.querySelector('.tutorial-text');
            if (!textEl) throw new Error('.tutorial-text が無い');
            const text = textEl.getBoundingClientRect();
            return [...el.querySelectorAll('.tutorial-guide')].map((g) => Math.round(text.bottom - g.getBoundingClientRect().top));
        });
        expect(over.length).toBe(2);
        for (const o of over) expect(o, `ステップ ${i + 1}`).toBeLessThanOrEqual(0);
        if ((await next.textContent()) === 'はじめる') break;
        await next.click();
    }
});

test('2 倍・スマホ幅の本文：コピーの成功の知らせが、右下のメニューのボタンに重ならない', async ({ page }) => {
    // クリップボードは差し替える（share-copy.spec.ts と同じ理由）
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.resolve() } });
    });
    await page.setViewportSize(SP);
    await page.goto(READER);
    await expect(page.locator('#main-container')).toBeVisible();
    await scale2(page);
    await page.locator('#menu-toggle').click();
    await page.getByRole('button', { name: '共有', exact: true }).click();
    await page.locator('#share-popup').getByRole('button', { name: 'リンクをコピー' }).click();
    const toast = page.locator('#share-toast');
    await expect(toast).toHaveText('リンクをコピーしました');
    const m = await page.evaluate(() => {
        const tEl = document.querySelector('#share-toast');
        if (!tEl) throw new Error('#share-toast が無い');
        const t = tEl.getBoundingClientRect();
        const bEl = document.querySelector('#menu-toggle');
        if (!bEl) throw new Error('#menu-toggle が無い');
        const b = bEl.getBoundingClientRect();
        return { apart: t.right <= b.left || t.bottom <= b.top || t.top >= b.bottom, left: t.left, right: t.right, top: t.top };
    });
    expect(m.apart).toBe(true);
    expect(m.left).toBeGreaterThanOrEqual(0);
    expect(m.right).toBeLessThanOrEqual(SP.width);
    expect(m.top).toBeGreaterThanOrEqual(0);
});

test('2 倍・幅 320px の資料ページ：タブの列が画面の中に収まり、最後のタブまで送れる', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(CHARACTERS);
    await expect(page.locator('.wp-tab').first()).toBeVisible();
    await scale2(page);
    const tabs = page.locator('#wp-tabs');
    const box = await tabs.evaluate((el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right }; });
    expect(box.l).toBeGreaterThanOrEqual(0);
    expect(box.r).toBeLessThanOrEqual(320);
    const last = page.locator('.wp-tab').last();
    // 列を端まで送ると、最後のタブが列の中に全部入る（半分見えているタブは、フォーカスしただけではブラウザが送らない）
    await tabs.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    expect(await last.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(box.r + 0.5);
    expect(await last.evaluate((el) => el.getBoundingClientRect().left)).toBeGreaterThanOrEqual(box.l - 0.5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
