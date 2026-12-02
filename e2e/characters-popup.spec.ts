/*
 * 骨格 E2E：資料シートの「人物」タブ（要件 06-8）と目次の右カラムの「世界」（要件 06-7）。
 * 人物の部品は characters.ts 1 か所が描き、資料シート（ui/world-sheet）に置かれて本文ページ（右下メニュー）から開く。
 * 目次の「世界」の 3 つのタイルはシートを開かず資料ページへ移る（目次 → ページ、本文 → シート）。見るのは「開く／人物が出る／
 * 選べる／閉じ方／閉じたあとのフォーカス」と、タイルの行き先・人物のタイルの顔で、寸法・レイアウトは手動スモークに残す。
 * 巻の選択は本番のデータが 1 巻だけで出ないので、src/characters.test.ts が見る。
 *
 * 期待するキャラ数は public/characters.json から読む（本番データの公開範囲は vol1 だけ＝読者は Stage 1）。
 */

import { readFileSync } from 'node:fs';
import { test, expect } from './_fixtures';
import { routeAvifAsPngOnWebKit } from './_webkit-avif';
import { required } from '../src/core/required';

// e2e は ES モジュールとして読まれる＝__dirname が無いので import.meta.url から辿る
type Entry = { volume: number; characters: { name: string }[] };
const CHARACTERS = JSON.parse(
    readFileSync(new URL('../public/characters.json', import.meta.url), 'utf-8'),
) as Entry[];
const VOL1 = required(CHARACTERS.find(c => c.volume === 1), 'characters.json の第 1 巻').characters;

test.describe('目次の「世界」', () => {
    test('3 つのタイルが見え、どのタイルにもタイル専用の絵が届いている', async ({ page, browserName }) => {
        // WebKit（Windows 版）は AVIF を読めないので、絵の中身を PNG に差し替える（_webkit-avif.ts）。
        // WebKit では代用の絵なので、見ているのは要求が出て絵として読めたことまで
        await routeAvifAsPngOnWebKit(page, browserName);
        await page.goto('/lirmena/');
        for (const id of ['idx-world-chara', 'idx-world-map', 'idx-world-glossary']) {
            await expect(page.locator(`#${id}`)).toBeVisible();
        }
        // 3 つともタイル専用の絵が届いている（404 なら幅が 0 のまま）
        await page.locator('#idx-world').scrollIntoViewIfNeeded();
        for (const [id, src] of [['idx-world-chara', 'img/tile-chara.avif'], ['idx-world-map', 'img/tile-map.avif'], ['idx-world-glossary', 'img/tile-glossary.avif']] as const) {
            const art = page.locator(`#${id} > img`);
            await expect(art).toHaveAttribute('src', src);
            await expect.poll(() => art.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
        }
    });

    // 目次 → ページ、本文 → シート（要件 06-7）
    for (const [id, name] of [['idx-world-chara', 'characters'], ['idx-world-map', 'map'], ['idx-world-glossary', 'glossary']] as const) {
        test(`#${id} は ${name}.html へ同じタブで移り、?dev を引き継ぎ、‹ で目次へもどる`, async ({ page }) => {
            await page.goto('/lirmena/?dev');
            const link = page.locator(`#${id}`);
            await expect(link).toHaveAttribute('href', `${name}.html?dev`);
            await expect(link).not.toHaveAttribute('target');
            await link.click();
            await expect(page).toHaveURL(new RegExp(`/lirmena/${name}\\.html\\?dev$`));
            await expect(page.locator(`#wp-tab-${name}`)).toHaveAttribute('aria-current', 'page');
            await page.locator('#wp-back').click();
            await expect(page).toHaveURL(/\/lirmena\/\?dev$/);
        });
    }

    test('目次には資料シートを置かない', async ({ page }) => {
        await page.goto('/lirmena/');
        await expect(page.locator('#world-sheet')).toHaveCount(0);
    });
});

test('本文ページ：右下メニューのキャラクター紹介が開き、人物を選べて、各方法で閉じる', async ({ page, browserName }) => {
    // WebKit（Windows 版）は AVIF を読めないので、絵の中身を PNG に差し替える（_webkit-avif.ts）。
    // WebKit では代用の絵なので、見ているのは要求が出て絵として読めたことまで
    await routeAvifAsPngOnWebKit(page, browserName);
    await page.goto('/lirmena/contents/01-01.html');
    await expect(page.locator('#main-container')).toBeVisible();

    const sheet = page.locator('#world-sheet');
    const panel = page.locator('#characters-overlay');
    const open = async (): Promise<void> => {
        await page.locator('#menu-toggle').click();
        await page.getByRole('button', { name: '人物', exact: true }).click();
        await expect(panel).toBeVisible();
    };

    await open();
    const faces = panel.locator('.cv-face');
    await expect(faces).toHaveCount(VOL1.length);
    // 最初は 1 人目。顔を押すとその人の紹介に替わる
    await expect(faces.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await faces.nth(1).click();
    await expect(faces.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.locator('.cv-name')).toContainText(required(VOL1[1], '第 1 巻の 2 人目').name.replace(/[|《》]/g, '').slice(0, 2));
    // 全身の絵が実際に届いている（404 なら幅が 0 のまま）
    await expect.poll(() => panel.locator('.cv-portrait').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    // 閉じたらメニューボタンへフォーカスが戻る（押したメニュー項目はもう閉じたパネルの中）
    await expect(page.locator('#menu-toggle')).toBeFocused();

    await open();
    await sheet.getByRole('button', { name: '閉じる' }).click();
    await expect(sheet).toBeHidden();

    await open();
    await page.mouse.click(5, 5);
    await expect(sheet).toBeHidden();
});

// 顔の帯のホイール送り（characters.ts の _wireWheel）。滑らかな送りの途中で次の回転が来たら行き先に足し、
// 止まったら（scrollend）行き先を捨てて、次はいまの位置から送る。scrollend は jsdom に無いので実ブラウザで見る。
test('本文ページ：顔の帯はホイールで横へ送れて、続けて回すと足され、止まったあとはいまの位置から送る', async ({ page }) => {
    await page.goto('/lirmena/contents/01-01.html');
    await expect(page.locator('#main-container')).toBeVisible();
    await page.locator('#menu-toggle').click();
    await page.getByRole('button', { name: '人物', exact: true }).click();
    const faces = page.locator('#characters-overlay .cv-faces');
    await expect(faces).toBeVisible();
    // シートの幅では帯が横にはみ出す（はみ出さないなら送りは働かないので、前提として確かめる）
    expect(await faces.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(300);
    const left = () => faces.evaluate((el) => Math.round(el.scrollLeft));

    await faces.hover();
    // 続けて 2 回：滑っている途中の位置からではなく、行き先に足す
    await page.mouse.wheel(0, 100);
    await page.mouse.wheel(0, 100);
    await expect.poll(left).toBe(200);
    // 止まってからもう 1 回
    await page.mouse.wheel(0, 100);
    await expect.poll(left).toBe(300);
    // 別の方法で動かしたあと（ここでは先頭へ戻す）は、古い行き先ではなく、いまの位置から送る
    await faces.evaluate((el) => new Promise<void>((done) => {
        el.addEventListener('scrollend', () => { done(); }, { once: true });
        el.scrollTo({ left: 0, behavior: 'instant' });
    }));
    await page.mouse.wheel(0, 100);
    await expect.poll(left).toBe(100);
});

test('本文ページ：資料シートのタブで人物・地図・用語を行き来できる', async ({ page }) => {
    await page.goto('/lirmena/contents/01-01.html');
    await expect(page.locator('#main-container')).toBeVisible();
    await page.locator('#menu-toggle').click();
    await page.getByRole('button', { name: '人物', exact: true }).click();

    await page.getByRole('tab', { name: '地図' }).click();
    await expect(page.locator('#map-overlay')).toBeVisible();
    await expect(page.locator('#characters-overlay')).toBeHidden();

    await page.getByRole('tab', { name: '用語' }).click();
    await expect(page.locator('#glossary-overlay')).toBeVisible();
    await expect(page.locator('#map-overlay')).toBeHidden();

    await page.getByRole('tab', { name: '人物' }).click();
    await expect(page.locator('#characters-overlay')).toBeVisible();
});
