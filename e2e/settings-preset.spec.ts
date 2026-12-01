/*
 * 骨格 E2E：表示設定のプリセット（要件 06-4）。
 * 定義は core/settings-model の PRESETS 1 か所で、カードは ui/settings-panel が組む（以前は目次の index.ts に
 * 複製があり、この spec が同期を見張っていた）。今の役目は**両ページの結線**の確認：
 * 1) カードの表示文字列 2) 押した後の localStorage の値マップ（目次は host の保存を index.ts が持つ）
 * 3) CSS の読み忘れ（_sheet.css は本文が index.css、目次が index.ts から読む＝design/modules/settings.md）。
 *
 * _fixtures を使う理由：Task 3 以降は本文ページで初回ダイアログが自動表示され、同じ「ウェブ小説風」
 * 「書籍風」のボタンを持つオーバーレイがメニューのクリックを阻害する。fixture が presetAsked を
 * 先付けして黙らせる（初回導線そのものは firstrun.spec.ts が fixture を使わずに見る）。
 */

import type { Page } from '@playwright/test';
import { test, expect } from './_fixtures';

const EXPECTED_PRESETS = [
    {
        name: 'ウェブ小説風',
        desc: '横書き・空行あり・ゴシック体',
        values: {
            'lirmena.writingMode': 'horizontal',
            'lirmena.lineGap': 'on',
            'lirmena.fontFamily': 'sans',
            'lirmena.fontSize': 'medium',
            'lirmena.fontWeight': 'normal',
        },
    },
    {
        name: '書籍風',
        desc: '縦書き・空行なし・明朝体',
        values: {
            'lirmena.writingMode': 'vertical',
            'lirmena.lineGap': 'off',
            'lirmena.fontFamily': 'serif',
            'lirmena.fontSize': 'medium',
            'lirmena.fontWeight': 'normal',
        },
    },
] as const;

const KEYS = Object.keys(EXPECTED_PRESETS[0].values);

async function openReaderSettings(page: Page): Promise<void> {
    await page.goto('/lirmena/contents/01-01.html');
    await expect(page.locator('#main-container')).toBeVisible();
    await page.locator('#menu-toggle').click();
    await page.getByRole('button', { name: '設定' }).click();
    await expect(page.locator('#settings-popup')).toBeVisible();
}

async function openTocSettings(page: Page): Promise<void> {
    await page.goto('/lirmena/');
    await page.locator('#idx-btn-settings').click();
    await expect(page.locator('#settings-popup')).toBeVisible();
}

const PAGES = [
    { label: '本文ページ', open: openReaderSettings },
    { label: '目次ページ', open: openTocSettings },
] as const;

for (const { label, open } of PAGES) {
    test(`${label}のプリセットが要件どおりの名前と内訳で並ぶ`, async ({ page }) => {
        await open(page);
        const panel = page.locator('#settings-popup');
        expect(await panel.locator('.settings-preset__name').allTextContents())
            .toEqual(EXPECTED_PRESETS.map((p) => p.name));
        expect(await panel.locator('.settings-preset__desc').allTextContents())
            .toEqual(EXPECTED_PRESETS.map((p) => p.desc));
    });

    // 見た目は _sheet.css 1 枚（本文は index.css、目次は index.ts が読む）。どちらかで読み忘れると
    // section の既定 display（block）になるのでここで落ちる。
    test(`${label}のプリセットカードにスタイルが当たっている`, async ({ page }) => {
        await open(page);
        const display = await page.locator('#settings-popup .settings-preset')
            .evaluate((el) => getComputedStyle(el).display);
        expect(display).toBe('grid');
    });

    for (const preset of EXPECTED_PRESETS) {
        test(`${label}で「${preset.name}」を押すと5項目が同じ値で保存される`, async ({ page }) => {
            await open(page);
            await page.locator('#settings-popup').getByRole('button', { name: preset.name }).click();
            const stored = await page.evaluate(
                (keys) => Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)])),
                KEYS,
            );
            expect(stored).toEqual(preset.values);
        });
    }

    // 目次側の buildRow のクリックは自分の行しか更新しないので、複数キーを一括で変えたあとに
    // refreshRows() を呼び忘れると5行が古い選択のまま残る。本文側は _refreshOpts() が同じ役目。
    test(`${label}で書籍風を押すと表示設定5行の選択も追従する`, async ({ page }) => {
        await open(page);
        await page.locator('#settings-popup').getByRole('button', { name: '書籍風' }).click();
        // ラジオの行（fieldset）だけ。「読書点の位置」はスライダーの行でプリセットに含まれない
        const active = await page.locator('#settings-popup fieldset.settings-row').evaluateAll(
            (rows) => rows.map((r) => r.querySelector('input:checked')?.parentElement?.textContent ?? null),
        );
        expect(active).toEqual(['縦書き', 'なし', '明朝', '中', '通常']);
    });

    test(`${label}で選んだカードだけが押下状態になる`, async ({ page }) => {
        await open(page);
        await page.locator('#settings-popup').getByRole('button', { name: '書籍風' }).click();
        const pressed = await page.locator('#settings-popup .settings-preset__btn')
            .evaluateAll((btns) => btns.map((b) => b.getAttribute('aria-pressed')));
        expect(pressed).toEqual(['false', 'true']);
    });

    // 既定値はどちらのプリセットとも一致しない（＝リセット後はカスタム扱い）。
    test(`${label}で設定を初期値に戻すとどちらのカードも選ばれていない`, async ({ page }) => {
        await open(page);
        await page.locator('#settings-popup').getByRole('button', { name: '書籍風' }).click();
        await page.locator('#settings-popup .settings-action', { hasText: '設定を初期値に戻す' }).click();
        await page.locator('#confirm-dialog').getByRole('button', { name: '戻す' }).click();
        await expect(page.locator('#settings-popup .settings-preset__btn.active')).toHaveCount(0);
    });
}

// 目次ページは CSS 変数へ反映しない（横書き・明朝固定）ので、実際の見え方は本文ページでのみ検査する。
test('本文ページで書籍風を押すと縦書きになり、段落が空行から字下げに変わる', async ({ page }) => {
    await openReaderSettings(page);
    await page.locator('#settings-popup').getByRole('button', { name: '書籍風' }).click();

    await expect(page.locator('html')).toHaveAttribute('data-writing-mode', 'vertical');

    // 字下げが効くのは renderer が .indent を付けた段落だけ（行頭が始め括弧類・全角スペースなら付かない・要件 05-4）。
    // 実値は calc(1em + var(--body-letter-spacing)) が px に解決されたものなので、リテラル比較はしない。
    const para = page.locator('#scene-content p.indent').first();
    await expect(para).toBeAttached();
    const style = await para.evaluate((el) => {
        const s = getComputedStyle(el);
        return { indent: s.textIndent, margin: s.marginBlockEnd };
    });
    expect(style.indent).not.toBe('0px');
    expect(style.margin).toBe('0px');
});
